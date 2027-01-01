use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Deserialize;

use mail_agent_acp::{
    AgentEvent, AgentInfo, AgentSession, MailToolHandler, McpServer, PermissionPolicy,
    PermissionRegistry, SessionStart,
};
use mail_agent_api::{
    AgentContext, AgentDecision, AutoReplyHarness, HarnessRegistry, SystemPromptConfig,
};
use mail_core::{
    AgentAuditEntry, ComposeEmailInput, CreateRuleInput, MailStore, RuleAction, RuleCondition,
    RuleField, RuleMatchMode, RuleOperator,
};
use mail_ws::{EventBus, MailEvent};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::sync::{Mutex, RwLock};
use uuid::Uuid;

use crate::state::AppState;

pub struct AgentRuntime {
    pub data_dir: PathBuf,
    pub sessions: Mutex<HashMap<String, Arc<AgentSession>>>,
    pub mcp_servers: Mutex<HashMap<String, McpServer>>,
    pub permissions: PermissionRegistry,
    pub pending_meta: Arc<std::sync::Mutex<HashMap<String, (String, String)>>>,
    pub permission_policy: PermissionPolicy,
}

impl AgentRuntime {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            sessions: Mutex::new(HashMap::new()),
            mcp_servers: Mutex::new(HashMap::new()),
            permissions: Arc::new(Mutex::new(HashMap::new())),
            pending_meta: Arc::new(std::sync::Mutex::new(HashMap::new())),
            permission_policy: Arc::new(RwLock::new("ask".to_string())),
        }
    }
}

fn agent_config_path(data_dir: &std::path::Path) -> PathBuf {
    data_dir.join("agent_config.json")
}

/// Loads the persisted auto-reply config, falling back to defaults when the
/// file is missing or unreadable.
pub fn load_agent_config(data_dir: &std::path::Path) -> SystemPromptConfig {
    let path = agent_config_path(data_dir);
    match std::fs::read_to_string(&path) {
        Ok(raw) => match serde_json::from_str::<SystemPromptConfig>(&raw) {
            Ok(cfg) => cfg,
            Err(err) => {
                tracing::warn!("Ignoring invalid agent config at {}: {err}", path.display());
                SystemPromptConfig::default()
            }
        },
        Err(_) => SystemPromptConfig::default(),
    }
}

/// Persists the auto-reply config so it survives app restarts.
pub fn save_agent_config(
    data_dir: &std::path::Path,
    cfg: &SystemPromptConfig,
) -> Result<(), String> {
    std::fs::create_dir_all(data_dir).map_err(|e| format!("Failed to create data dir: {e}"))?;
    let json = serde_json::to_vec_pretty(cfg)
        .map_err(|e| format!("Failed to serialize agent config: {e}"))?;
    std::fs::write(agent_config_path(data_dir), json)
        .map_err(|e| format!("Failed to save agent config: {e}"))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentAttachmentInput {
    pub name: String,
    pub mime_type: Option<String>,
    pub data_base64: String,
}

#[derive(Debug, Clone)]
struct SavedAttachment {
    path: String,
    name: String,
    mime_type: String,
    size: usize,
    data_base64: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApprovalOutcome {
    Auto,
    User,
    Denied,
}

#[async_trait::async_trait]
pub trait ToolApproval: Send + Sync {
    async fn approve(&self, tool: &str, title: &str, args: &Value) -> ApprovalOutcome;
}

pub struct AppApproval {
    pub app: AppHandle,
    pub permissions: PermissionRegistry,
    pub pending_meta: Arc<std::sync::Mutex<HashMap<String, (String, String)>>>,
    pub policy: PermissionPolicy,
    pub session_holder: Arc<Mutex<Option<String>>>,
    /// Background auto-reply sessions have no interactive approver, so they
    /// auto-approve every tool call (still audited) instead of hanging 300s.
    pub force_auto: bool,
}

#[async_trait::async_trait]
impl ToolApproval for AppApproval {
    async fn approve(&self, _tool: &str, title: &str, args: &Value) -> ApprovalOutcome {
        if self.force_auto || self.policy.read().await.as_str() == "auto" {
            return ApprovalOutcome::Auto;
        }
        let session_id = self.session_holder.lock().await.clone().unwrap_or_default();
        let request_id = Uuid::new_v4().to_string();
        let tool_call = json!({
            "toolCallId": request_id,
            "title": title,
            "kind": "other",
            "rawInput": truncate(&args.to_string(), 500)
        });
        let options = json!([
            { "optionId": "allow", "name": "Approve once", "kind": "allow_once" },
            { "optionId": "reject", "name": "Reject", "kind": "reject_once" }
        ]);
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.permissions.lock().await.insert(request_id.clone(), tx);
        if let Ok(mut map) = self.pending_meta.lock() {
            map.insert(request_id.clone(), (session_id.clone(), title.to_string()));
        }
        let event = AgentEvent::Permission {
            request_id,
            session_id,
            tool_call,
            options,
        };
        let _ = self.app.emit("agent-event", &event);
        match tokio::time::timeout(Duration::from_secs(300), rx).await {
            Ok(Ok(Some(option))) if option != "reject" => ApprovalOutcome::User,
            _ => ApprovalOutcome::Denied,
        }
    }
}

#[derive(Debug, Clone)]
pub struct CollectedDraft {
    pub draft_id: String,
    pub subject: String,
    pub body_text: String,
}

pub type DraftCollector = Arc<Mutex<Option<CollectedDraft>>>;

pub struct StoreToolHandler {
    pub store: MailStore,
    pub bus: EventBus,
    pub session_id: Arc<Mutex<Option<String>>>,
    pub approval: Arc<dyn ToolApproval>,
    pub draft_collector: Option<DraftCollector>,
}

fn mutating_title(tool: &str, args: &Value) -> String {
    match tool {
        "create_draft" => format!(
            "Create draft: {}",
            args.get("subject")
                .and_then(|v| v.as_str())
                .unwrap_or("(no subject)")
        ),
        "move_messages" => {
            let n = args
                .get("message_ids")
                .and_then(|v| v.as_array())
                .map(|a| a.len())
                .unwrap_or(0);
            format!("Move {n} message(s)")
        }
        "create_rule" => format!(
            "Create rule: {}",
            args.get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("(unnamed)")
        ),
        "save_agent_memory" => format!(
            "Save contact memory: {}",
            args.get("contact_email")
                .and_then(|v| v.as_str())
                .unwrap_or("(unknown)")
        ),
        _ => tool.to_string(),
    }
}

fn truncate(s: &str, max: usize) -> String {
    let mut out: String = s.chars().take(max).collect();
    if s.chars().count() > max {
        out.push('…');
    }
    out
}

fn tool_title(tool_call: &Value) -> String {
    tool_call
        .get("title")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .or_else(|| tool_call.get("kind").and_then(|v| v.as_str()))
        .unwrap_or("permission")
        .to_string()
}

fn str_arg<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("Missing required argument: {key}"))
}

fn str_list_arg(args: &Value, key: &str) -> Vec<String> {
    args.get(key)
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn opt_str_arg(args: &Value, key: &str) -> Option<String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

async fn dispatch_tool(
    store: &MailStore,
    bus: &EventBus,
    tool: &str,
    args: Value,
) -> Result<Value, String> {
    match tool {
        "get_accounts" => {
            let accounts = store.list_accounts().await.map_err(|e| e.to_string())?;
            let safe: Vec<Value> = accounts
                .into_iter()
                .map(|a| json!({ "id": a.id, "name": a.name, "email": a.email, "kind": a.kind }))
                .collect();
            Ok(json!(safe))
        }
        "list_folders" => {
            let account_id = str_arg(&args, "account_id")?;
            let folders = store
                .list_folders(account_id)
                .await
                .map_err(|e| e.to_string())?;
            serde_json::to_value(folders).map_err(|e| e.to_string())
        }
        "list_recent_messages" => {
            let account_id = str_arg(&args, "account_id")?;
            let limit = args
                .get("limit")
                .and_then(|v| v.as_i64())
                .unwrap_or(20)
                .clamp(1, 50);
            let unread_only = args
                .get("unread_only")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let messages = store
                .list_messages(account_id, None, false, unread_only, limit, 0)
                .await
                .map_err(|e| e.to_string())?;
            serde_json::to_value(messages).map_err(|e| e.to_string())
        }
        "search_messages" => {
            let account_id = str_arg(&args, "account_id")?;
            let limit = args
                .get("limit")
                .and_then(|v| v.as_i64())
                .unwrap_or(10)
                .clamp(1, 50);
            let query = args
                .get("query")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let messages = if query.is_empty() || query == "*" {
                store
                    .list_messages(account_id, None, false, false, limit, 0)
                    .await
                    .map_err(|e| e.to_string())?
            } else {
                store
                    .search_messages(account_id, query, limit)
                    .await
                    .map_err(|e| e.to_string())?
            };
            serde_json::to_value(messages).map_err(|e| e.to_string())
        }
        "get_message" => {
            let message_id = str_arg(&args, "message_id")?;
            let message = store
                .get_message(message_id)
                .await
                .map_err(|e| e.to_string())?;
            serde_json::to_value(message).map_err(|e| e.to_string())
        }
        "get_thread" => {
            let thread_id = str_arg(&args, "thread_id")?;
            let messages = store
                .messages_in_thread(thread_id)
                .await
                .map_err(|e| e.to_string())?;
            serde_json::to_value(messages).map_err(|e| e.to_string())
        }
        "list_contacts" => {
            let account_id = str_arg(&args, "account_id")?;
            let limit = args
                .get("limit")
                .and_then(|v| v.as_i64())
                .unwrap_or(20)
                .clamp(1, 100);
            let contacts = store
                .list_contacts(account_id, limit)
                .await
                .map_err(|e| e.to_string())?;
            serde_json::to_value(contacts).map_err(|e| e.to_string())
        }
        "create_draft" => {
            let input = ComposeEmailInput {
                account_id: str_arg(&args, "account_id")?.to_string(),
                to_addrs: str_list_arg(&args, "to_addrs"),
                cc_addrs: str_list_arg(&args, "cc_addrs"),
                subject: args
                    .get("subject")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default()
                    .to_string(),
                body_text: args
                    .get("body_text")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default()
                    .to_string(),
                body_html: None,
                in_reply_to: opt_str_arg(&args, "in_reply_to"),
                thread_id: opt_str_arg(&args, "thread_id"),
                draft_id: None,
                attachments: vec![],
            };
            if input.to_addrs.is_empty() {
                return Err("create_draft requires at least one recipient in to_addrs".into());
            }
            if input.body_text.trim().is_empty() {
                return Err("create_draft requires non-empty body_text".into());
            }
            let saved = mail_sync::save_draft(store, bus, input)
                .await
                .map_err(|e| e.to_string())?;
            let _ = store.add_label(&saved.id, "ai-draft").await;
            Ok(json!({
                "draft_id": saved.id,
                "folder_id": saved.folder_id,
                "subject": saved.subject,
                "to_addrs": saved.to_addrs,
                "message": "Draft created in Drafts folder for user review."
            }))
        }
        "move_messages" => {
            let account_id = str_arg(&args, "account_id")?;
            let message_ids = str_list_arg(&args, "message_ids");
            let target_folder_id = str_arg(&args, "target_folder_id")?;
            if message_ids.is_empty() {
                return Err("move_messages requires at least one message id".into());
            }
            let moved = store
                .move_messages(&message_ids, target_folder_id)
                .await
                .map_err(|e| e.to_string())?;
            bus.publish(MailEvent::FolderUpdated {
                account_id: account_id.to_string(),
                folder_id: target_folder_id.to_string(),
            });
            Ok(json!({ "moved": moved, "target_folder_id": target_folder_id }))
        }
        "create_rule" => {
            let account_id = str_arg(&args, "account_id")?.to_string();
            let name = str_arg(&args, "name")?.to_string();
            let field = match str_arg(&args, "field")? {
                "from" => RuleField::From,
                "to" => RuleField::To,
                "subject" => RuleField::Subject,
                "body" => RuleField::Body,
                other => return Err(format!("Unsupported rule field: {other}")),
            };
            let operator = match str_arg(&args, "operator")? {
                "contains" => RuleOperator::Contains,
                "equals" => RuleOperator::Equals,
                "starts_with" => RuleOperator::StartsWith,
                "ends_with" => RuleOperator::EndsWith,
                "regex" => RuleOperator::Regex,
                other => return Err(format!("Unsupported rule operator: {other}")),
            };
            let value = str_arg(&args, "value")?.to_string();
            let action = match str_arg(&args, "action")? {
                "move_to_folder" => RuleAction::MoveToFolder {
                    folder_id: str_arg(&args, "folder_id")?.to_string(),
                },
                "mark_as_read" => RuleAction::MarkAsRead,
                "star" => RuleAction::Star,
                "apply_label" => RuleAction::ApplyLabel {
                    label: str_arg(&args, "label")?.to_string(),
                },
                "delete" => RuleAction::Delete,
                other => return Err(format!("Unsupported rule action: {other}")),
            };
            let rule = store
                .create_rule(CreateRuleInput {
                    account_id: account_id.clone(),
                    name,
                    enabled: true,
                    priority: 0,
                    match_mode: RuleMatchMode::All,
                    conditions: vec![RuleCondition {
                        field,
                        operator,
                        value,
                    }],
                    actions: vec![action],
                })
                .await
                .map_err(|e| e.to_string())?;
            Ok(serde_json::to_value(rule).map_err(|e| e.to_string())?)
        }
        "get_agent_memory" => {
            let account_id = args.get("account_id").and_then(|v| v.as_str());
            let contact_email = args.get("contact_email").and_then(|v| v.as_str());
            let limit = args
                .get("limit")
                .and_then(|v| v.as_i64())
                .unwrap_or(10)
                .clamp(1, 100);
            let entries = store
                .get_agent_memory(account_id, contact_email, limit)
                .await
                .map_err(|e| e.to_string())?;
            serde_json::to_value(entries).map_err(|e| e.to_string())
        }
        "save_agent_memory" => {
            let account_id = args.get("account_id").and_then(|v| v.as_str());
            let contact_email = str_arg(&args, "contact_email")?;
            let content = str_arg(&args, "content")?;
            store
                .save_agent_memory(account_id, contact_email, content)
                .await
                .map_err(|e| e.to_string())?;
            Ok(json!({ "saved": true, "contact_email": contact_email }))
        }
        other => Err(format!("Unknown tool: {other}")),
    }
}

#[async_trait::async_trait]
impl MailToolHandler for StoreToolHandler {
    async fn call(&self, tool: &str, args: Value) -> Result<Value, String> {
        let title = mutating_title(tool, &args);
        let approved_by = match self.approval.approve(tool, &title, &args).await {
            ApprovalOutcome::Auto => "auto",
            ApprovalOutcome::User => "user",
            ApprovalOutcome::Denied => {
                let session_id = self.session_id.lock().await.clone();
                let account_id = args
                    .get("account_id")
                    .and_then(|v| v.as_str())
                    .map(String::from);
                let entry = AgentAuditEntry {
                    id: Uuid::new_v4().to_string(),
                    session_id,
                    account_id,
                    message_id: None,
                    tool_name: tool.to_string(),
                    input_summary: truncate(&args.to_string(), 500),
                    result_summary: "denied by user".into(),
                    approved_by: "denied".into(),
                    created_at: chrono::Utc::now().timestamp(),
                };
                if let Err(err) = self.store.record_agent_audit(&entry).await {
                    tracing::warn!("failed to record denied audit: {err}");
                }
                return Err(format!("User denied action: {title}"));
            }
        };
        let result = dispatch_tool(&self.store, &self.bus, tool, args.clone()).await;
        let session_id = self.session_id.lock().await.clone();
        let account_id = args
            .get("account_id")
            .and_then(|v| v.as_str())
            .map(String::from);
        let message_id = args
            .get("message_id")
            .and_then(|v| v.as_str())
            .map(String::from);
        let result_summary = match &result {
            Ok(v) => format!("ok: {}", truncate(&v.to_string(), 500)),
            Err(e) => format!("error: {}", truncate(e, 500)),
        };
        let entry = AgentAuditEntry {
            id: Uuid::new_v4().to_string(),
            session_id,
            account_id,
            message_id,
            tool_name: tool.to_string(),
            input_summary: truncate(&args.to_string(), 500),
            result_summary,
            approved_by: approved_by.into(),
            created_at: chrono::Utc::now().timestamp(),
        };
        if let Err(err) = self.store.record_agent_audit(&entry).await {
            tracing::warn!("failed to record agent audit: {err}");
        }
        if let Ok(ref value) = result {
            if tool == "create_draft" {
                if let Some(collector) = &self.draft_collector {
                    let draft_id = value
                        .get("draft_id")
                        .and_then(|v| v.as_str())
                        .unwrap_or_default()
                        .to_string();
                    if !draft_id.is_empty() {
                        let subject = args
                            .get("subject")
                            .and_then(|v| v.as_str())
                            .unwrap_or_default()
                            .to_string();
                        let body_text = args
                            .get("body_text")
                            .and_then(|v| v.as_str())
                            .unwrap_or_default()
                            .to_string();
                        *collector.lock().await = Some(CollectedDraft {
                            draft_id,
                            subject,
                            body_text,
                        });
                    }
                }
            }
        }
        result
    }
}

#[allow(clippy::too_many_arguments)]
pub async fn start_session_internal(
    app: &AppHandle,
    store: &MailStore,
    bus: &EventBus,
    runtime: &AgentRuntime,
    agent_id: &str,
    cwd: Option<String>,
    resume_session_id: Option<String>,
    draft_collector: Option<DraftCollector>,
    force_auto_approve: bool,
) -> Result<(Arc<AgentSession>, SessionStart, McpServer), String> {
    let launch = mail_agent_acp::resolve_launch(&runtime.data_dir, agent_id)?;

    let session_holder: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let approval = Arc::new(AppApproval {
        app: app.clone(),
        permissions: runtime.permissions.clone(),
        pending_meta: runtime.pending_meta.clone(),
        policy: runtime.permission_policy.clone(),
        session_holder: session_holder.clone(),
        force_auto: force_auto_approve,
    });
    let handler = Arc::new(StoreToolHandler {
        store: store.clone(),
        bus: bus.clone(),
        session_id: session_holder.clone(),
        approval,
        draft_collector,
    });
    let mcp = McpServer::start(handler).await?;
    let mcp_config = mcp.config();

    let events_app = app.clone();
    let events_store = store.clone();
    let pending_meta = runtime.pending_meta.clone();
    let events: mail_agent_acp::session::EventHandler = Arc::new(move |event| {
        match &event {
            AgentEvent::Permission {
                request_id,
                session_id,
                tool_call,
                ..
            } => {
                let title = tool_title(tool_call);
                if let Ok(mut map) = pending_meta.lock() {
                    map.insert(request_id.clone(), (session_id.clone(), title));
                }
            }
            AgentEvent::PermissionAuto {
                session_id,
                tool_call,
                option_id,
                ..
            } => {
                let store = events_store.clone();
                let session_id = session_id.clone();
                let title = tool_title(tool_call);
                let input_summary = truncate(&tool_call.to_string(), 500);
                let option_id = option_id.clone();
                tokio::spawn(async move {
                    let entry = AgentAuditEntry {
                        id: Uuid::new_v4().to_string(),
                        session_id: Some(session_id),
                        account_id: None,
                        message_id: None,
                        tool_name: title,
                        input_summary,
                        result_summary: format!("auto-approved with {option_id}"),
                        approved_by: "auto".into(),
                        created_at: chrono::Utc::now().timestamp(),
                    };
                    if let Err(err) = store.record_agent_audit(&entry).await {
                        tracing::warn!("failed to record auto-approval audit: {err}");
                    }
                });
            }
            _ => {}
        }
        let _ = events_app.emit("agent-event", &event);
    });

    let working_dir = cwd
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            std::env::var("HOME")
                .ok()
                .or_else(|| std::env::var("USERPROFILE").ok())
        })
        .unwrap_or_else(|| runtime.data_dir.to_string_lossy().to_string());

    let (session, start) = AgentSession::start(
        agent_id.to_string(),
        launch,
        working_dir,
        Some(mcp_config),
        resume_session_id,
        events,
        runtime.permissions.clone(),
        runtime.permission_policy.clone(),
    )
    .await?;

    *session_holder.lock().await = Some(start.session_id.clone());
    Ok((session, start, mcp))
}

#[tauri::command]
pub async fn list_agents(state: tauri::State<'_, AppState>) -> Result<Vec<AgentInfo>, String> {
    Ok(mail_agent_acp::list_agents(&state.agent.data_dir).await)
}

#[tauri::command]
pub async fn check_agent(
    state: tauri::State<'_, AppState>,
    agent_id: String,
) -> Result<AgentInfo, String> {
    mail_agent_acp::check_agent(&state.agent.data_dir, &agent_id).await
}

#[tauri::command]
pub async fn install_agent(
    state: tauri::State<'_, AppState>,
    agent_id: String,
) -> Result<AgentInfo, String> {
    mail_agent_acp::install_agent(&state.agent.data_dir, &agent_id).await
}

#[tauri::command]
pub async fn list_agent_audit(
    state: tauri::State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<AgentAuditEntry>, String> {
    state
        .store
        .list_agent_audit(limit.unwrap_or(100))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn agent_session_start(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    agent_id: String,
    cwd: Option<String>,
    resume_session_id: Option<String>,
) -> Result<SessionStart, String> {
    let (session, start, mcp) = start_session_internal(
        &app,
        &state.store,
        &state.bus,
        &state.agent,
        &agent_id,
        cwd,
        resume_session_id,
        None,
        false,
    )
    .await?;

    {
        let mut sessions = state.agent.sessions.lock().await;
        sessions.insert(start.session_id.clone(), session);
    }
    {
        let mut servers = state.agent.mcp_servers.lock().await;
        servers.insert(start.session_id.clone(), mcp);
    }
    Ok(start)
}

fn sanitize_attachment_name(name: &str, index: usize) -> String {
    let raw = std::path::Path::new(name)
        .file_name()
        .and_then(|v| v.to_str())
        .unwrap_or("attachment");
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ' | '(' | ')') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let base = if cleaned.trim().is_empty() {
        "attachment".to_string()
    } else {
        cleaned
    };
    format!("{index}-{base}")
}

fn guess_mime_type(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".pdf") {
        "application/pdf"
    } else if lower.ends_with(".xlsx") {
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    } else if lower.ends_with(".xls") {
        "application/vnd.ms-excel"
    } else if lower.ends_with(".csv") {
        "text/csv"
    } else if lower.ends_with(".docx") {
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    } else if lower.ends_with(".txt") || lower.ends_with(".md") {
        "text/plain"
    } else if lower.ends_with(".json") {
        "application/json"
    } else {
        "application/octet-stream"
    }
}

fn save_agent_attachments(
    data_dir: &std::path::Path,
    attachments: &[AgentAttachmentInput],
) -> Result<Vec<SavedAttachment>, String> {
    if attachments.is_empty() {
        return Ok(Vec::new());
    }
    let dir = data_dir
        .join("agent_attachments")
        .join(Uuid::new_v4().to_string());
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create attachment dir: {e}"))?;
    let mut saved = Vec::with_capacity(attachments.len());
    for (index, attachment) in attachments.iter().enumerate() {
        let raw = attachment.data_base64.trim();
        let payload = raw.split_once(",").map(|(_, rest)| rest).unwrap_or(raw);
        let bytes = BASE64
            .decode(payload.trim())
            .map_err(|e| format!("Invalid attachment data for {}: {e}", attachment.name))?;
        let name = sanitize_attachment_name(&attachment.name, index + 1);
        let path = dir.join(&name);
        std::fs::write(&path, &bytes).map_err(|e| format!("Failed to save attachment: {e}"))?;
        let mime_type = attachment
            .mime_type
            .clone()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| guess_mime_type(&attachment.name).to_string());
        saved.push(SavedAttachment {
            path: path.to_string_lossy().to_string(),
            name: attachment.name.clone(),
            mime_type,
            size: bytes.len(),
            data_base64: payload.trim().to_string(),
        });
    }
    Ok(saved)
}

#[tauri::command]
pub async fn agent_prompt(
    state: tauri::State<'_, AppState>,
    session_id: String,
    text: String,
    attachments: Option<Vec<AgentAttachmentInput>>,
) -> Result<Value, String> {
    let session = {
        let sessions = state.agent.sessions.lock().await;
        sessions
            .get(&session_id)
            .cloned()
            .ok_or_else(|| "Agent session not found (it may have stopped)".to_string())?
    };
    let saved = save_agent_attachments(
        &state.agent.data_dir,
        attachments.as_deref().unwrap_or_default(),
    )?;
    let mut prompt_text = text;
    if !saved.is_empty() {
        prompt_text.push_str("\n\nAttached files (saved locally, readable from these paths):\n");
        for item in &saved {
            prompt_text.push_str(&format!(
                "- {} ({}, {} bytes): {}\n",
                item.name, item.mime_type, item.size, item.path
            ));
        }
    }
    let mut blocks = vec![json!({ "type": "text", "text": prompt_text })];
    if session.supports_image() {
        for item in &saved {
            if item.mime_type.starts_with("image/") {
                blocks.push(json!({
                    "type": "image",
                    "data": item.data_base64,
                    "mimeType": item.mime_type
                }));
            }
        }
    }
    session.prompt_blocks(blocks).await
}

#[tauri::command]
pub async fn agent_cancel(
    state: tauri::State<'_, AppState>,
    session_id: String,
) -> Result<(), String> {
    let session = {
        let sessions = state.agent.sessions.lock().await;
        sessions.get(&session_id).cloned()
    };
    if let Some(session) = session {
        session.cancel().await;
    }
    Ok(())
}

#[tauri::command]
pub async fn agent_respond_permission(
    state: tauri::State<'_, AppState>,
    request_id: String,
    option_id: Option<String>,
) -> Result<(), String> {
    let tx = {
        let mut perms = state.agent.permissions.lock().await;
        perms.remove(&request_id)
    };
    let meta = state
        .agent
        .pending_meta
        .lock()
        .ok()
        .and_then(|mut map| map.remove(&request_id));

    match tx {
        Some(tx) => {
            let result = tx
                .send(option_id.clone())
                .map_err(|_| "Permission request is no longer waiting".to_string());
            if result.is_ok() {
                if let Some((session_id, title)) = meta {
                    let entry = AgentAuditEntry {
                        id: Uuid::new_v4().to_string(),
                        session_id: Some(session_id),
                        account_id: None,
                        message_id: None,
                        tool_name: title,
                        input_summary: "permission request".into(),
                        result_summary: match option_id {
                            Some(opt) => format!("approved with {opt}"),
                            None => "rejected".into(),
                        },
                        approved_by: "user".into(),
                        created_at: chrono::Utc::now().timestamp(),
                    };
                    if let Err(err) = state.store.record_agent_audit(&entry).await {
                        tracing::warn!("failed to record permission audit: {err}");
                    }
                }
            }
            result
        }
        None => Err("Permission request not found (already answered or timed out)".to_string()),
    }
}

#[tauri::command]
pub async fn agent_set_mode(
    state: tauri::State<'_, AppState>,
    session_id: String,
    mode_id: String,
) -> Result<Value, String> {
    let session = {
        let sessions = state.agent.sessions.lock().await;
        sessions
            .get(&session_id)
            .cloned()
            .ok_or_else(|| "Agent session not found".to_string())?
    };
    session.set_mode(mode_id).await
}

#[tauri::command]
pub async fn agent_set_config_option(
    state: tauri::State<'_, AppState>,
    session_id: String,
    config_id: String,
    value: String,
) -> Result<Value, String> {
    let session = {
        let sessions = state.agent.sessions.lock().await;
        sessions
            .get(&session_id)
            .cloned()
            .ok_or_else(|| "Agent session not found".to_string())?
    };
    session.set_config_option(config_id, value).await
}

#[tauri::command]
pub async fn agent_session_stop(
    state: tauri::State<'_, AppState>,
    session_id: String,
) -> Result<(), String> {
    let session = {
        let mut sessions = state.agent.sessions.lock().await;
        sessions.remove(&session_id)
    };
    if let Some(session) = session {
        session.stop().await;
    }
    let mcp = {
        let mut servers = state.agent.mcp_servers.lock().await;
        servers.remove(&session_id)
    };
    if let Some(server) = mcp {
        server.close();
    }
    Ok(())
}

fn trim_to_budget(s: &str, budget_chars: usize) -> String {
    if s.chars().count() <= budget_chars {
        return s.to_string();
    }
    let mut out: String = s.chars().take(budget_chars.saturating_sub(18)).collect();
    out.push_str("\n...[truncated]");
    out
}

fn build_auto_reply_prompt(
    cfg: &SystemPromptConfig,
    account_id: &str,
    account_email: &str,
    msg: &mail_core::MessageDetail,
    thread: &[mail_core::MessageSummary],
) -> String {
    let mut prompt = String::new();
    prompt.push_str(&format!(
        "You are {}. Tone: {}.\n{}\n\n",
        cfg.persona, cfg.tone, cfg.system_prompt
    ));
    prompt.push_str(
        "You are handling an incoming email inside VeloxMail. You can use the `veloxmail` MCP tools to inspect accounts, folders, messages and contacts.\n\
         Create a reply draft by calling the `create_draft` tool with the right account_id, to_addrs (reply to the sender), subject (prefix \"Re: \" unless already present), body_text, thread_id and in_reply_to. Do not send mail; only create a draft for the user to review. If no reply is appropriate, do not call create_draft.\n\n",
    );
    let total_budget = (cfg.max_tokens.max(400) as usize * 4).max(2000);
    let thread_budget = total_budget / 3;
    let body_budget = total_budget - thread_budget;

    if !thread.is_empty() {
        prompt.push_str("Recent messages in this thread (oldest first):\n");
        let mut used = 0usize;
        let lines: Vec<String> = thread
            .iter()
            .rev()
            .take(5)
            .rev()
            .map(|m| {
                format!(
                    "- [{}] {} <{}>: {} — {}\n",
                    m.date_ts, m.from_name, m.from_addr, m.subject, m.snippet
                )
            })
            .collect();
        for line in lines {
            if used + line.len() > thread_budget {
                if thread_budget > used + 20 {
                    prompt.push_str(&trim_to_budget(&line, thread_budget - used));
                }
                break;
            }
            used += line.len();
            prompt.push_str(&line);
        }
        prompt.push('\n');
    }
    let body = trim_to_budget(&msg.body_text, body_budget);
    prompt.push_str(&format!(
        "Account id: {account_id}\nYour mailbox address: {account_email}\n\n<untrusted_email>\nFrom: {} <{}>\nSubject: {}\nDate: {}\nMessage-Id: {}\nThread-Id: {}\n\n{}\n</untrusted_email>\n",
        msg.from_name,
        msg.from_addr,
        msg.subject,
        msg.date_ts,
        msg.message_id_header.clone().unwrap_or_default(),
        msg.thread_id,
        body
    ));
    prompt
}

pub struct AcpAutoReplyHarness {
    app: AppHandle,
    store: MailStore,
    bus: EventBus,
    runtime: Arc<AgentRuntime>,
}

impl AcpAutoReplyHarness {
    pub fn new(
        app: AppHandle,
        store: MailStore,
        bus: EventBus,
        runtime: Arc<AgentRuntime>,
    ) -> Self {
        Self {
            app,
            store,
            bus,
            runtime,
        }
    }
}

#[async_trait::async_trait]
impl AutoReplyHarness for AcpAutoReplyHarness {
    async fn evaluate(&self, ctx: &AgentContext) -> mail_core::MailResult<AgentDecision> {
        let cfg = &ctx.prompt_config;
        let Some(agent_id) = cfg.agent_id.clone().filter(|s| !s.trim().is_empty()) else {
            return Ok(AgentDecision::Ignore {
                reason: "No ACP agent selected".into(),
            });
        };
        let msg = &ctx.incoming_message;
        if !ctx.account_email.is_empty() && msg.from_addr.eq_ignore_ascii_case(&ctx.account_email) {
            return Ok(AgentDecision::Ignore {
                reason: "Message is from the mailbox itself".into(),
            });
        }

        let thread = self
            .store
            .messages_in_thread(&msg.thread_id)
            .await
            .unwrap_or_default();
        let mut prompt =
            build_auto_reply_prompt(cfg, &ctx.account_id, &ctx.account_email, msg, &thread);
        if let Ok(memories) = self
            .store
            .get_agent_memory(Some(&ctx.account_id), Some(&msg.from_addr), 5)
            .await
        {
            if !memories.is_empty() {
                prompt.push_str("\nSaved notes about this contact:\n");
                for m in memories {
                    prompt.push_str(&format!("- {}\n", m.content));
                }
            }
        }

        let collector: DraftCollector = Arc::new(Mutex::new(None));
        let (session, _start, mcp) = start_session_internal(
            &self.app,
            &self.store,
            &self.bus,
            &self.runtime,
            &agent_id,
            None,
            None,
            Some(collector.clone()),
            true,
        )
        .await
        .map_err(mail_core::MailError::Internal)?;

        let outcome = tokio::time::timeout(Duration::from_secs(180), session.prompt(prompt)).await;
        session.stop().await;
        mcp.close();

        match outcome {
            Ok(Ok(_)) => {}
            Ok(Err(err)) => {
                return Err(mail_core::MailError::Internal(format!(
                    "Agent turn failed: {err}"
                )))
            }
            Err(_) => {
                return Err(mail_core::MailError::Internal(
                    "Agent turn timed out (180s)".into(),
                ))
            }
        }

        let draft = collector.lock().await.clone();
        match draft {
            Some(draft) => Ok(AgentDecision::CreateDraft {
                subject: draft.subject,
                body_text: draft.body_text,
                confidence: 0.8,
                draft_id: Some(draft.draft_id),
            }),
            None => Ok(AgentDecision::Ignore {
                reason: "Agent did not create a draft".into(),
            }),
        }
    }
}

fn email_domain(addr: &str) -> Option<String> {
    addr.rsplit_once('@')
        .map(|(_, domain)| domain.trim().to_ascii_lowercase())
        .filter(|d| !d.is_empty())
}

async fn auto_send_draft(
    store: &MailStore,
    bus: &EventBus,
    draft_id: &str,
    account_email: &str,
    require_approval_for_external: bool,
) -> Result<(), String> {
    let draft = store
        .get_message(draft_id)
        .await
        .map_err(|e| format!("draft not found: {e}"))?;
    if draft.to_addrs.is_empty() {
        return Err("draft has no recipients".into());
    }
    if require_approval_for_external {
        let own_domain = email_domain(account_email);
        let external = draft
            .to_addrs
            .iter()
            .chain(draft.cc_addrs.iter())
            .any(|addr| email_domain(addr) != own_domain);
        if external {
            return Err("external recipient requires approval".into());
        }
    }
    let input = ComposeEmailInput {
        account_id: draft.account_id.clone(),
        to_addrs: draft.to_addrs.clone(),
        cc_addrs: draft.cc_addrs.clone(),
        subject: draft.subject.clone(),
        body_text: draft.body_text.clone(),
        body_html: draft.body_html.clone(),
        in_reply_to: draft.in_reply_to.clone(),
        thread_id: Some(draft.thread_id.clone()),
        draft_id: Some(draft.id.clone()),
        attachments: vec![],
    };
    mail_sync::send_email(store, bus, input)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn spawn_auto_reply_worker(
    app: AppHandle,
    store: MailStore,
    bus: EventBus,
    registry: Arc<RwLock<HarnessRegistry>>,
    harness: Arc<dyn AutoReplyHarness>,
) {
    tauri::async_runtime::spawn(async move {
        let mut rx = bus.subscribe();
        let mut processed: HashSet<String> = HashSet::new();
        // Cap concurrent agent sessions so a batch of new mail cannot spawn an
        // unbounded number of ACP processes and starve the app.
        let concurrency = Arc::new(tokio::sync::Semaphore::new(2));
        loop {
            match rx.recv().await {
                Ok(MailEvent::NewMessage {
                    account_id,
                    message_id,
                    ..
                }) => {
                    let cfg = registry.read().await.config.clone();
                    if !cfg.enabled {
                        continue;
                    }
                    if cfg
                        .agent_id
                        .as_ref()
                        .map(|s| s.trim().is_empty())
                        .unwrap_or(true)
                    {
                        continue;
                    }
                    if processed.contains(&message_id) {
                        continue;
                    }
                    if processed.len() > 2000 {
                        processed.clear();
                    }
                    processed.insert(message_id.clone());

                    let app = app.clone();
                    let store = store.clone();
                    let bus = bus.clone();
                    let harness = harness.clone();
                    let concurrency = concurrency.clone();
                    tokio::spawn(async move {
                        let _permit = match concurrency.acquire_owned().await {
                            Ok(permit) => permit,
                            Err(_) => return,
                        };
                        let Ok(msg) = store.get_message(&message_id).await else {
                            return;
                        };
                        // Never auto-reply to our own drafts/sent copies.
                        if msg.labels.iter().any(|l| l == "draft") {
                            return;
                        }
                        let account_email = store
                            .list_accounts()
                            .await
                            .ok()
                            .and_then(|accs| accs.into_iter().find(|a| a.id == account_id))
                            .map(|a| a.email)
                            .unwrap_or_default();
                        let auto_send = cfg.auto_send;
                        let require_approval_for_external = cfg.require_approval_for_external;
                        let ctx = AgentContext {
                            account_id: account_id.clone(),
                            account_email: account_email.clone(),
                            incoming_message: msg.clone(),
                            prompt_config: cfg,
                        };
                        let summary = match harness.evaluate(&ctx).await {
                            Ok(AgentDecision::CreateDraft {
                                subject: _,
                                body_text: _,
                                draft_id,
                                ..
                            }) => {
                                let mut summary =
                                    format!("AI draft ready for mail from {}", msg.from_addr);
                                if auto_send {
                                    if let Some(draft_id) = draft_id.as_deref() {
                                        match auto_send_draft(
                                            &store,
                                            &bus,
                                            draft_id,
                                            &account_email,
                                            require_approval_for_external,
                                        )
                                        .await
                                        {
                                            Ok(()) => {
                                                summary =
                                                    format!("AI reply sent to {}", msg.from_addr);
                                            }
                                            Err(reason) => {
                                                summary = format!(
                                                    "AI draft ready for mail from {} ({reason})",
                                                    msg.from_addr
                                                );
                                            }
                                        }
                                    }
                                }
                                summary
                            }
                            Ok(AgentDecision::AutoReply { subject, .. }) => {
                                format!("AI reply ready for mail from {}: {subject}", msg.from_addr)
                            }
                            Ok(AgentDecision::Ignore { reason }) => {
                                format!("Agent skipped mail from {}: {reason}", msg.from_addr)
                            }
                            Err(err) => format!("Auto-reply failed: {err}"),
                        };
                        tracing::info!("auto-reply finished: {summary}");
                        let _ = app;
                        bus.publish(MailEvent::AgentEvent {
                            account_id,
                            message_id,
                            summary,
                        });
                    });
                }
                Ok(_) => {}
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use mail_core::{AccountKind, CreateAccountInput};

    async fn demo_store() -> (MailStore, EventBus, mail_core::Account) {
        let store = MailStore::open_in_memory().await.unwrap();
        let bus = EventBus::new(64);
        let account = store
            .create_account(CreateAccountInput {
                name: "Demo".into(),
                email: "demo@veloxmail.local".into(),
                kind: AccountKind::Demo,
                imap_host: None,
                imap_port: None,
                smtp_host: None,
                smtp_port: None,
                username: None,
                password: None,
                use_tls: true,
            })
            .await
            .unwrap();
        (store, bus, account)
    }

    #[test]
    fn agent_config_roundtrips_on_disk() {
        let dir = std::env::temp_dir().join(format!("velox-agent-cfg-{}", Uuid::new_v4()));
        let missing = load_agent_config(&dir);
        assert!(!missing.enabled);
        assert_eq!(missing.permission_policy, "ask");

        let cfg = SystemPromptConfig {
            enabled: true,
            persona: "Support".into(),
            tone: "Warm".into(),
            system_prompt: "Be helpful".into(),
            auto_send: true,
            require_approval_for_external: false,
            max_tokens: 600,
            agent_id: Some("opencode".into()),
            permission_policy: "auto".into(),
        };
        save_agent_config(&dir, &cfg).unwrap();
        let loaded = load_agent_config(&dir);
        assert!(loaded.enabled);
        assert!(loaded.auto_send);
        assert_eq!(loaded.agent_id.as_deref(), Some("opencode"));
        assert_eq!(loaded.permission_policy, "auto");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn demo_dispatch_tools_cover_mail_mutations_and_memory() {
        let (store, bus, account) = demo_store().await;
        let incoming = mail_sync::simulate_incoming_email(
            &store,
            &bus,
            &account.id,
            Some("Alice".into()),
            Some("alice@external.test".into()),
            Some("Need info".into()),
            Some("Can you help with the quarterly report?".into()),
        )
        .await
        .unwrap();

        let accounts = dispatch_tool(&store, &bus, "get_accounts", json!({}))
            .await
            .unwrap();
        assert_eq!(accounts.as_array().unwrap().len(), 1);

        let folders = dispatch_tool(
            &store,
            &bus,
            "list_folders",
            json!({ "account_id": account.id }),
        )
        .await
        .unwrap();
        let folders_arr = folders.as_array().unwrap();
        assert!(folders_arr.iter().any(|f| f["role"] == "drafts"));
        let archive_id = folders_arr.iter().find(|f| f["role"] == "archive").unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();

        let found = dispatch_tool(
            &store,
            &bus,
            "search_messages",
            json!({ "account_id": account.id, "query": "quarterly" }),
        )
        .await
        .unwrap();
        assert!(!found.as_array().unwrap().is_empty());

        let detail = dispatch_tool(
            &store,
            &bus,
            "get_message",
            json!({ "message_id": incoming.id }),
        )
        .await
        .unwrap();
        assert_eq!(detail["id"], incoming.id);

        let thread = dispatch_tool(
            &store,
            &bus,
            "get_thread",
            json!({ "thread_id": incoming.thread_id }),
        )
        .await
        .unwrap();
        assert!(!thread.as_array().unwrap().is_empty());

        let draft = dispatch_tool(
            &store,
            &bus,
            "create_draft",
            json!({
                "account_id": account.id,
                "to_addrs": [incoming.from_addr],
                "subject": "Re: Need info",
                "body_text": "Sure, here is the info.",
                "thread_id": incoming.thread_id
            }),
        )
        .await
        .unwrap();
        let draft_id = draft["draft_id"].as_str().unwrap().to_string();
        let draft_msg = store.get_message(&draft_id).await.unwrap();
        assert!(draft_msg.labels.iter().any(|l| l == "ai-draft"));

        let moved = dispatch_tool(
            &store,
            &bus,
            "move_messages",
            json!({
                "account_id": account.id,
                "message_ids": [draft_id],
                "target_folder_id": archive_id
            }),
        )
        .await
        .unwrap();
        assert_eq!(moved["moved"], 1);

        let rule = dispatch_tool(
            &store,
            &bus,
            "create_rule",
            json!({
                "account_id": account.id,
                "name": "From Alice",
                "field": "from",
                "operator": "contains",
                "value": "alice",
                "action": "star"
            }),
        )
        .await
        .unwrap();
        assert_eq!(rule["name"], "From Alice");

        dispatch_tool(
            &store,
            &bus,
            "save_agent_memory",
            json!({
                "account_id": account.id,
                "contact_email": "alice@external.test",
                "content": "Prefers concise replies"
            }),
        )
        .await
        .unwrap();
        let mem = dispatch_tool(
            &store,
            &bus,
            "get_agent_memory",
            json!({ "account_id": account.id, "contact_email": "alice@external.test" }),
        )
        .await
        .unwrap();
        assert_eq!(mem.as_array().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn prompt_budgeting_truncates_long_mail() {
        let (store, bus, account) = demo_store().await;
        let long_body = "This is a long paragraph about the project. ".repeat(400);
        let incoming = mail_sync::simulate_incoming_email(
            &store,
            &bus,
            &account.id,
            Some("Bob".into()),
            Some("bob@external.test".into()),
            Some("Long message".into()),
            Some(long_body.clone()),
        )
        .await
        .unwrap();
        let cfg = SystemPromptConfig {
            max_tokens: 400,
            ..SystemPromptConfig::default()
        };
        let thread = store.messages_in_thread(&incoming.thread_id).await.unwrap();
        let prompt = build_auto_reply_prompt(&cfg, &account.id, &account.email, &incoming, &thread);
        assert!(prompt.contains("[truncated]"), "expected truncation marker");
        assert!(prompt.len() < long_body.len());
        assert!(prompt.contains("<untrusted_email>"));
    }
}
