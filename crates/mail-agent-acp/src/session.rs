use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, oneshot, Mutex};
use tokio::time::timeout;
use uuid::Uuid;

use crate::agents::{kill_process_tree, LaunchSpec};

pub const PROTOCOL_VERSION: u32 = 1;
const START_TIMEOUT: Duration = Duration::from_secs(60);

pub type PermissionRegistry = Arc<Mutex<HashMap<String, oneshot::Sender<Option<String>>>>>;
pub type PermissionPolicy = Arc<tokio::sync::RwLock<String>>;
pub type EventHandler = Arc<dyn Fn(AgentEvent) + Send + Sync>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AgentEvent {
    Update {
        session_id: String,
        update: Value,
    },
    Permission {
        request_id: String,
        session_id: String,
        tool_call: Value,
        options: Value,
    },
    PermissionAuto {
        request_id: String,
        session_id: String,
        tool_call: Value,
        option_id: String,
    },
    PromptDone {
        session_id: String,
        stop_reason: Option<String>,
    },
    Exited {
        session_id: String,
        message: String,
    },
    Error {
        message: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionStart {
    pub session_id: String,
    pub resumed: bool,
    pub modes: Option<Value>,
    pub config_options: Option<Value>,
    pub agent_capabilities: Option<Value>,
    pub session_meta: Option<Value>,
    pub mcp_enabled: bool,
}

#[derive(Debug, Clone)]
pub struct RpcError {
    pub code: i64,
    pub message: String,
    pub data: Option<Value>,
}

impl std::fmt::Display for RpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let detail = self
            .data
            .as_ref()
            .and_then(|d| {
                d.get("details")
                    .or_else(|| d.get("error"))
                    .or_else(|| d.get("message"))
                    .and_then(|v| v.as_str())
            })
            .filter(|s| !s.trim().is_empty());
        match detail {
            Some(detail) => write!(f, "{}", detail.trim()),
            None => write!(f, "{}", self.message),
        }
    }
}

type RpcResult<T> = Result<T, RpcError>;

fn rpc_error_from(value: &Value) -> RpcError {
    RpcError {
        code: value.get("code").and_then(|v| v.as_i64()).unwrap_or(-1),
        message: value
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("Unknown ACP error")
            .to_string(),
        data: value.get("data").cloned(),
    }
}

pub struct AgentSession {
    agent_id: String,
    session_id: Mutex<Option<String>>,
    child: Mutex<Option<Child>>,
    pid: Mutex<Option<u32>>,
    stdin_tx: mpsc::UnboundedSender<String>,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<RpcResult<Value>>>>>,
    next_id: std::sync::atomic::AtomicU64,
    events: EventHandler,
    exited: Arc<AtomicBool>,
    stderr_tail: Arc<Mutex<String>>,
    prompt_capabilities: std::sync::Mutex<Value>,
}

impl AgentSession {
    #[allow(clippy::too_many_arguments)]
    pub async fn start(
        agent_id: String,
        launch: LaunchSpec,
        cwd: String,
        mcp_server: Option<Value>,
        resume_session_id: Option<String>,
        events: EventHandler,
        permissions: PermissionRegistry,
        policy: PermissionPolicy,
    ) -> Result<(Arc<Self>, SessionStart), String> {
        let mut cmd = if cfg!(windows)
            && (launch.program.to_ascii_lowercase().ends_with(".cmd")
                || launch.program.to_ascii_lowercase().ends_with(".bat"))
        {
            let mut c = Command::new("cmd");
            c.arg("/C").arg(&launch.program).args(&launch.args);
            c
        } else {
            let mut c = Command::new(&launch.program);
            c.args(&launch.args);
            c
        };
        for (k, v) in &launch.env {
            cmd.env(k, v);
        }
        cmd.current_dir(&cwd);
        cmd.stdin(Stdio::piped());
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());
        cmd.kill_on_drop(true);
        #[cfg(unix)]
        {
            cmd.process_group(0);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to start {agent_id}: {e}"))?;
        let pid = child.id();

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Agent process has no stdin".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Agent process has no stdout".to_string())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "Agent process has no stderr".to_string())?;

        let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<String>();
        tokio::spawn(async move {
            let mut stdin = stdin;
            while let Some(line) = stdin_rx.recv().await {
                if stdin.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
                if stdin.write_all(b"\n").await.is_err() {
                    break;
                }
                if stdin.flush().await.is_err() {
                    break;
                }
            }
            let _ = stdin.shutdown().await;
        });

        let pending: Arc<Mutex<HashMap<u64, oneshot::Sender<RpcResult<Value>>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let stderr_tail = Arc::new(Mutex::new(String::new()));
        let exited = Arc::new(AtomicBool::new(false));

        {
            let stderr_tail = stderr_tail.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let mut buf = stderr_tail.lock().await;
                    buf.push_str(&line);
                    buf.push('\n');
                    if buf.len() > 6000 {
                        let cut = buf.len() - 4000;
                        let safe = buf
                            .char_indices()
                            .find(|(i, _)| *i >= cut)
                            .map(|(i, _)| i)
                            .unwrap_or(0);
                        buf.drain(..safe);
                    }
                }
            });
        }

        let session_id_slot: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));

        {
            let pending = pending.clone();
            let events = events.clone();
            let stdin_tx = stdin_tx.clone();
            let exited = exited.clone();
            let stderr_tail = stderr_tail.clone();
            let session_id_slot = session_id_slot.clone();
            let permissions = permissions.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stdout).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
                        tracing::debug!("agent non-json output: {trimmed}");
                        continue;
                    };
                    let method = msg.get("method").and_then(|v| v.as_str());
                    let id = msg.get("id").cloned();

                    if method.is_none() {
                        if let Some(id) = id.and_then(|v| v.as_u64()) {
                            if let Some(tx) = pending.lock().await.remove(&id) {
                                if let Some(err) = msg.get("error") {
                                    let _ = tx.send(Err(rpc_error_from(err)));
                                } else {
                                    let _ = tx.send(Ok(msg
                                        .get("result")
                                        .cloned()
                                        .unwrap_or(Value::Null)));
                                }
                            }
                        }
                        continue;
                    }

                    let method = method.unwrap_or_default();
                    let params = msg.get("params").cloned().unwrap_or(Value::Null);

                    let Some(req_id) = id else {
                        if method == "session/update" {
                            let sid = params
                                .get("sessionId")
                                .and_then(|v| v.as_str())
                                .unwrap_or_default()
                                .to_string();
                            let update = params.get("update").cloned().unwrap_or(Value::Null);
                            events(AgentEvent::Update {
                                session_id: sid,
                                update,
                            });
                        }
                        continue;
                    };

                    // Server-initiated request from the agent.
                    match method {
                        "session/requestPermission" => {
                            let request_id = Uuid::new_v4().to_string();
                            let sid = params
                                .get("sessionId")
                                .and_then(|v| v.as_str())
                                .unwrap_or_default()
                                .to_string();
                            let tool_call = params.get("toolCall").cloned().unwrap_or(Value::Null);
                            let options = params.get("options").cloned().unwrap_or(json!([]));
                            let tool_kind = tool_call
                                .get("kind")
                                .and_then(|v| v.as_str())
                                .unwrap_or("other")
                                .to_string();
                            let auto_mode = policy.read().await.as_str() == "auto";
                            let auto_allowed = if auto_mode
                                && tool_kind != "question"
                                && tool_kind != "switch_mode"
                            {
                                options.as_array().and_then(|arr| {
                                    arr.iter()
                                        .find(|o| {
                                            o.get("kind").and_then(|k| k.as_str())
                                                == Some("allow_once")
                                        })
                                        .and_then(|o| o.get("optionId"))
                                        .and_then(|v| v.as_str())
                                        .map(|s| s.to_string())
                                })
                            } else {
                                None
                            };
                            if let Some(option_id) = auto_allowed {
                                events(AgentEvent::PermissionAuto {
                                    request_id,
                                    session_id: sid,
                                    tool_call,
                                    option_id: option_id.clone(),
                                });
                                let line = json!({
                                    "jsonrpc": "2.0",
                                    "id": req_id,
                                    "result": { "outcome": { "outcome": "selected", "optionId": option_id } }
                                })
                                .to_string();
                                let _ = stdin_tx.send(line);
                            } else {
                                let (tx, rx) = oneshot::channel();
                                permissions.lock().await.insert(request_id.clone(), tx);
                                events(AgentEvent::Permission {
                                    request_id,
                                    session_id: sid,
                                    tool_call,
                                    options,
                                });
                                let stdin_tx = stdin_tx.clone();
                                tokio::spawn(async move {
                                    let selected = rx.await.ok().flatten();
                                    let result = match selected {
                                        Some(option_id) => json!({
                                            "outcome": { "outcome": "selected", "optionId": option_id }
                                        }),
                                        None => json!({ "outcome": { "outcome": "cancelled" } }),
                                    };
                                    let line = json!({
                                        "jsonrpc": "2.0", "id": req_id, "result": result
                                    })
                                    .to_string();
                                    let _ = stdin_tx.send(line);
                                });
                            }
                        }
                        "elicitation/create" => {
                            let line = json!({
                                "jsonrpc": "2.0",
                                "id": req_id,
                                "result": { "action": "decline" }
                            })
                            .to_string();
                            let _ = stdin_tx.send(line);
                        }
                        _ => {
                            let line = json!({
                                "jsonrpc": "2.0",
                                "id": req_id,
                                "error": { "code": -32601, "message": format!("Method not supported by client: {method}") }
                            })
                            .to_string();
                            let _ = stdin_tx.send(line);
                        }
                    }
                }

                exited.store(true, Ordering::SeqCst);
                // Fail all pending requests.
                let error = RpcError {
                    code: -32000,
                    message: "Agent process exited".to_string(),
                    data: None,
                };
                let drained: Vec<_> = {
                    let mut guard = pending.lock().await;
                    guard.drain().collect()
                };
                for (_, tx) in drained {
                    let _ = tx.send(Err(error.clone()));
                }
                let sid = session_id_slot
                    .lock()
                    .await
                    .clone()
                    .unwrap_or_else(|| "unknown".to_string());
                let tail = stderr_tail.lock().await.trim().to_string();
                let message = if tail.is_empty() {
                    "Agent process exited unexpectedly.".to_string()
                } else {
                    format!("Agent process exited unexpectedly: {tail}")
                };
                events(AgentEvent::Exited {
                    session_id: sid,
                    message,
                });
            });
        }

        let session = Arc::new(Self {
            agent_id,
            session_id: Mutex::new(None),
            child: Mutex::new(Some(child)),
            pid: Mutex::new(pid),
            stdin_tx,
            pending,
            next_id: std::sync::atomic::AtomicU64::new(1),
            events: events.clone(),
            exited,
            stderr_tail,
            prompt_capabilities: std::sync::Mutex::new(Value::Null),
        });

        let init = timeout(
            START_TIMEOUT,
            session.request(
                "initialize",
                json!({
                    "protocolVersion": PROTOCOL_VERSION,
                    "clientCapabilities": {
                        "fs": { "readTextFile": false, "writeTextFile": false },
                        "terminal": false,
                        "auth": { "terminal": true },
                        "elicitation": { "form": {} },
                        "subagents": {}
                    },
                    "clientInfo": {
                        "name": "veloxmail",
                        "version": env!("CARGO_PKG_VERSION")
                    }
                }),
            ),
        )
        .await
        .map_err(|_| "Agent did not answer initialize in time".to_string())?
        .map_err(|e| e.to_string())?;

        let agent_capabilities = init.get("agentCapabilities").cloned();
        if let Ok(mut caps) = session.prompt_capabilities.lock() {
            *caps = agent_capabilities
                .as_ref()
                .and_then(|c| c.get("promptCapabilities"))
                .cloned()
                .unwrap_or(Value::Null);
        }
        let supports_http_mcp = agent_capabilities
            .as_ref()
            .and_then(|c| c.get("mcpCapabilities"))
            .and_then(|c| c.get("http"))
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        let mut servers: Vec<Value> = Vec::new();
        if supports_http_mcp {
            if let Some(config) = mcp_server {
                servers.push(config);
            }
        }

        let mut resumed = false;
        let mut session_response: Option<Value> = None;
        if let Some(existing) = resume_session_id.clone() {
            let caps = agent_capabilities.as_ref();
            let can_resume = caps
                .and_then(|c| c.get("sessionCapabilities"))
                .and_then(|c| c.get("resume"))
                .map(|v| !v.is_null())
                .unwrap_or(false);
            let can_load = caps
                .and_then(|c| c.get("loadSession"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let mut methods: Vec<&str> = Vec::new();
            if can_resume {
                methods.push("session/resume");
            }
            if can_load {
                methods.push("session/load");
            }
            for method in methods {
                let params = json!({
                    "sessionId": existing,
                    "cwd": cwd,
                    "mcpServers": servers
                });
                if let Ok(Ok(resp)) = timeout(START_TIMEOUT, session.request(method, params)).await
                {
                    session_response = Some(resp);
                    resumed = true;
                    break;
                }
            }
        }

        let new_session = match session_response {
            Some(resp) => resp,
            None => timeout(
                START_TIMEOUT,
                session.request(
                    "session/new",
                    json!({
                        "cwd": cwd,
                        "mcpServers": servers
                    }),
                ),
            )
            .await
            .map_err(|_| "Agent did not answer session/new in time".to_string())?
            .map_err(|e| e.to_string())?,
        };

        let acp_session_id = if resumed {
            resume_session_id.unwrap_or_default()
        } else {
            new_session
                .get("sessionId")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "Agent returned no sessionId".to_string())?
                .to_string()
        };
        *session.session_id.lock().await = Some(acp_session_id.clone());
        *session_id_slot.lock().await = Some(acp_session_id.clone());

        let start = SessionStart {
            session_id: acp_session_id,
            resumed,
            modes: new_session.get("modes").cloned(),
            config_options: new_session.get("configOptions").cloned(),
            agent_capabilities,
            session_meta: new_session.get("_meta").cloned(),
            mcp_enabled: !servers.is_empty(),
        };
        Ok((session, start))
    }

    pub fn agent_id(&self) -> &str {
        &self.agent_id
    }

    pub async fn session_id(&self) -> Option<String> {
        self.session_id.lock().await.clone()
    }

    async fn request(&self, method: &str, params: Value) -> RpcResult<Value> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);
        let line = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params
        })
        .to_string();
        if self.stdin_tx.send(line).is_err() {
            self.pending.lock().await.remove(&id);
            return Err(RpcError {
                code: -1,
                message: "Agent process is not running".to_string(),
                data: None,
            });
        }
        match rx.await {
            Ok(result) => result,
            Err(_) => Err(RpcError {
                code: -1,
                message: "Agent connection closed".to_string(),
                data: None,
            }),
        }
    }

    fn notify(&self, method: &str, params: Value) {
        let line = json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params
        })
        .to_string();
        let _ = self.stdin_tx.send(line);
    }

    pub fn supports_image(&self) -> bool {
        self.prompt_capabilities
            .lock()
            .map(|caps| caps.get("image").and_then(|v| v.as_bool()).unwrap_or(false))
            .unwrap_or(false)
    }

    pub async fn prompt(&self, text: String) -> Result<Value, String> {
        self.prompt_blocks(vec![json!({ "type": "text", "text": text })])
            .await
    }

    pub async fn prompt_blocks(&self, blocks: Vec<Value>) -> Result<Value, String> {
        let sid = self
            .session_id()
            .await
            .ok_or_else(|| "Agent session has not started".to_string())?;
        let response = self
            .request(
                "session/prompt",
                json!({
                    "sessionId": sid,
                    "prompt": blocks
                }),
            )
            .await
            .map_err(|e| e.to_string())?;
        let stop_reason = response
            .get("stopReason")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        (self.events)(AgentEvent::PromptDone {
            session_id: sid,
            stop_reason,
        });
        Ok(response)
    }

    pub async fn cancel(&self) {
        if let Some(sid) = self.session_id().await {
            self.notify("session/cancel", json!({ "sessionId": sid }));
        }
    }

    pub async fn set_mode(&self, mode_id: String) -> Result<Value, String> {
        let sid = self
            .session_id()
            .await
            .ok_or_else(|| "Agent session has not started".to_string())?;
        self.request(
            "session/set_mode",
            json!({ "sessionId": sid, "modeId": mode_id }),
        )
        .await
        .map_err(|e| e.to_string())
    }

    pub async fn set_config_option(
        &self,
        config_id: String,
        value: String,
    ) -> Result<Value, String> {
        let sid = self
            .session_id()
            .await
            .ok_or_else(|| "Agent session has not started".to_string())?;
        self.request(
            "session/set_config_option",
            json!({ "sessionId": sid, "configId": config_id, "value": value }),
        )
        .await
        .map_err(|e| e.to_string())
    }

    pub async fn stderr_tail(&self) -> String {
        self.stderr_tail.lock().await.clone()
    }

    pub fn is_running(&self) -> bool {
        !self.exited.load(Ordering::SeqCst)
    }

    pub async fn stop(&self) {
        if let Some(child) = self.child.lock().await.as_mut() {
            let _ = child.kill().await;
        }
        if let Some(pid) = *self.pid.lock().await {
            kill_process_tree(pid);
        }
    }
}
