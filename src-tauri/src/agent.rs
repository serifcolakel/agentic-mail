use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use mail_agent_acp::{AgentSession, MailToolHandler, McpServer, PermissionRegistry};
use mail_core::MailStore;
use mail_ws::EventBus;
use tokio::sync::Mutex;

use crate::state::AppState;

pub struct AgentRuntime {
    pub data_dir: PathBuf,
    pub sessions: Mutex<HashMap<String, Arc<AgentSession>>>,
    pub mcp_servers: Mutex<HashMap<String, McpServer>>,
    pub permissions: PermissionRegistry,
}

impl AgentRuntime {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            sessions: Mutex::new(HashMap::new()),
            mcp_servers: Mutex::new(HashMap::new()),
            permissions: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

pub struct StoreToolHandler {
    pub store: MailStore,
    pub bus: EventBus,
}

fn str_arg<'a>(args: &'a serde_json::Value, key: &str) -> Result<&'a str, String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("Missing required argument: {key}"))
}

fn str_list_arg(args: &serde_json::Value, key: &str) -> Vec<String> {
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

fn opt_str_arg(args: &serde_json::Value, key: &str) -> Option<String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

#[async_trait::async_trait]
impl MailToolHandler for StoreToolHandler {
    async fn call(&self, tool: &str, args: serde_json::Value) -> Result<serde_json::Value, String> {
        match tool {
            "get_accounts" => {
                let accounts = self
                    .store
                    .list_accounts()
                    .await
                    .map_err(|e| e.to_string())?;
                let safe: Vec<serde_json::Value> = accounts
                    .into_iter()
                    .map(|a| {
                        serde_json::json!({
                            "id": a.id,
                            "name": a.name,
                            "email": a.email,
                            "kind": a.kind,
                        })
                    })
                    .collect();
                Ok(serde_json::json!(safe))
            }
            "list_folders" => {
                let account_id = str_arg(&args, "account_id")?;
                let folders = self
                    .store
                    .list_folders(account_id)
                    .await
                    .map_err(|e| e.to_string())?;
                serde_json::to_value(folders).map_err(|e| e.to_string())
            }
            "search_messages" => {
                let account_id = str_arg(&args, "account_id")?;
                let query = str_arg(&args, "query")?;
                let limit = args
                    .get("limit")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(10)
                    .clamp(1, 50);
                let messages = self
                    .store
                    .search_messages(account_id, query, limit)
                    .await
                    .map_err(|e| e.to_string())?;
                serde_json::to_value(messages).map_err(|e| e.to_string())
            }
            "get_message" => {
                let message_id = str_arg(&args, "message_id")?;
                let message = self
                    .store
                    .get_message(message_id)
                    .await
                    .map_err(|e| e.to_string())?;
                serde_json::to_value(message).map_err(|e| e.to_string())
            }
            "get_thread" => {
                let thread_id = str_arg(&args, "thread_id")?;
                let messages = self
                    .store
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
                let contacts = self
                    .store
                    .list_contacts(account_id, limit)
                    .await
                    .map_err(|e| e.to_string())?;
                serde_json::to_value(contacts).map_err(|e| e.to_string())
            }
            "create_draft" => {
                let input = mail_core::ComposeEmailInput {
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
                let saved = mail_sync::save_draft(&self.store, &self.bus, input)
                    .await
                    .map_err(|e| e.to_string())?;
                Ok(serde_json::json!({
                    "draft_id": saved.id,
                    "folder_id": saved.folder_id,
                    "subject": saved.subject,
                    "to_addrs": saved.to_addrs,
                    "message": "Draft created in Drafts folder for user review."
                }))
            }
            other => Err(format!("Unknown tool: {other}")),
        }
    }
}

#[tauri::command]
pub async fn list_agents(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<mail_agent_acp::AgentInfo>, String> {
    Ok(mail_agent_acp::list_agents(&state.agent.data_dir).await)
}

#[tauri::command]
pub async fn check_agent(
    state: tauri::State<'_, AppState>,
    agent_id: String,
) -> Result<mail_agent_acp::AgentInfo, String> {
    mail_agent_acp::check_agent(&state.agent.data_dir, &agent_id).await
}

#[tauri::command]
pub async fn install_agent(
    state: tauri::State<'_, AppState>,
    agent_id: String,
) -> Result<mail_agent_acp::AgentInfo, String> {
    mail_agent_acp::install_agent(&state.agent.data_dir, &agent_id).await
}

#[tauri::command]
pub async fn agent_session_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    agent_id: String,
    cwd: Option<String>,
) -> Result<mail_agent_acp::SessionStart, String> {
    use tauri::Emitter;

    let launch = mail_agent_acp::resolve_launch(&state.agent.data_dir, &agent_id)?;

    let handler = Arc::new(StoreToolHandler {
        store: state.store.clone(),
        bus: state.bus.clone(),
    });
    let mcp = McpServer::start(handler).await?;
    let mcp_config = mcp.config();

    let events_app = app.clone();
    let events: mail_agent_acp::session::EventHandler = Arc::new(move |event| {
        let _ = events_app.emit("agent-event", &event);
    });

    let working_dir = cwd
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            std::env::var("HOME")
                .ok()
                .or_else(|| std::env::var("USERPROFILE").ok())
        })
        .unwrap_or_else(|| state.agent.data_dir.to_string_lossy().to_string());

    let (session, start) = AgentSession::start(
        agent_id,
        launch,
        working_dir,
        Some(mcp_config),
        events,
        state.agent.permissions.clone(),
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

#[tauri::command]
pub async fn agent_prompt(
    state: tauri::State<'_, AppState>,
    session_id: String,
    text: String,
) -> Result<serde_json::Value, String> {
    let session = {
        let sessions = state.agent.sessions.lock().await;
        sessions
            .get(&session_id)
            .cloned()
            .ok_or_else(|| "Agent session not found (it may have stopped)".to_string())?
    };
    session.prompt(text).await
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
    match tx {
        Some(tx) => tx
            .send(option_id)
            .map_err(|_| "Permission request is no longer waiting".to_string()),
        None => Err("Permission request not found (already answered or timed out)".to_string()),
    }
}

#[tauri::command]
pub async fn agent_set_mode(
    state: tauri::State<'_, AppState>,
    session_id: String,
    mode_id: String,
) -> Result<serde_json::Value, String> {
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
) -> Result<serde_json::Value, String> {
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
