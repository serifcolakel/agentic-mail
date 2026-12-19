use std::path::PathBuf;
use std::sync::Arc;

use async_trait::async_trait;
use mail_agent_acp::agents::resolve_launch;
use mail_agent_acp::mcp::{MailToolHandler, McpServer};
use mail_agent_acp::session::{AgentEvent, AgentSession, PermissionPolicy, PermissionRegistry};

struct DummyTools;

#[async_trait]
impl MailToolHandler for DummyTools {
    async fn call(&self, tool: &str, args: serde_json::Value) -> Result<serde_json::Value, String> {
        println!("[mcp call] {tool} {args}");
        Ok(serde_json::json!([
            { "id": "demo-1", "name": "Demo Account", "email": "demo@veloxmail.local", "kind": "demo" }
        ]))
    }
}
use serde_json::json;
use tokio::sync::mpsc;
use tokio::time::{timeout, Duration};

#[tokio::main]
async fn main() {
    let agent_id = std::env::args().nth(1).unwrap_or_else(|| "opencode".into());
    let prompt = std::env::args()
        .nth(2)
        .unwrap_or_else(|| "Reply with exactly: OK".into());
    let data_dir = PathBuf::from(
        std::env::var("VELOX_AGENT_DATA_DIR").unwrap_or_else(|_| "/tmp/velox-agent".into()),
    );
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/tmp"));

    let launch = match resolve_launch(&data_dir, &agent_id) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("resolve_launch failed: {e}");
            std::process::exit(1);
        }
    };
    println!(
        "launch: {} {:?} (data_dir={})",
        launch.program,
        launch.args,
        data_dir.display()
    );

    let (tx, mut rx) = mpsc::unbounded_channel::<AgentEvent>();
    let events: mail_agent_acp::session::EventHandler = Arc::new(move |event| {
        let _ = tx.send(event);
    });
    let permissions: PermissionRegistry = Arc::new(tokio::sync::Mutex::new(Default::default()));
    let policy: PermissionPolicy = Arc::new(tokio::sync::RwLock::new("ask".to_string()));

    let mcp = McpServer::start(Arc::new(DummyTools))
        .await
        .expect("mcp server");
    let mcp_config = mcp.config();
    let (session, start) = match AgentSession::start(
        agent_id.clone(),
        launch,
        cwd.to_string_lossy().to_string(),
        Some(mcp_config),
        None,
        events,
        permissions.clone(),
        policy,
    )
    .await
    {
        Ok(v) => v,
        Err(e) => {
            eprintln!("session start failed: {e}");
            std::process::exit(1);
        }
    };
    println!(
        "session started: {} modes={:?} mcp={}",
        start.session_id, start.modes, start.mcp_enabled
    );

    let printer = tokio::spawn(async move {
        while let Some(event) = rx.recv().await {
            match event {
                AgentEvent::Update { update, .. } => {
                    let kind = update
                        .get("sessionUpdate")
                        .and_then(|v| v.as_str())
                        .unwrap_or("?");
                    if kind == "agent_message_chunk" || kind == "agent_thought_chunk" {
                        if let Some(text) = update
                            .get("content")
                            .and_then(|c| c.get("text"))
                            .and_then(|t| t.as_str())
                        {
                            print!("{text}");
                            use std::io::Write;
                            let _ = std::io::stdout().flush();
                        }
                    } else {
                        println!(
                            "\n[update] {} {}",
                            kind,
                            json!({"title": update.get("title"), "status": update.get("status")})
                        );
                    }
                }
                AgentEvent::PermissionAuto {
                    tool_call,
                    option_id,
                    ..
                } => {
                    println!("\n[auto-approved {}] {}", option_id, tool_call);
                }
                AgentEvent::Permission {
                    request_id,
                    tool_call,
                    options,
                    ..
                } => {
                    println!("\n[permission] {}", tool_call);
                    if let Some(opt) = options
                        .as_array()
                        .and_then(|a| {
                            a.iter().find(|o| {
                                o.get("kind").and_then(|k| k.as_str()) == Some("allow_once")
                            })
                        })
                        .and_then(|o| o.get("optionId"))
                        .and_then(|v| v.as_str())
                    {
                        if let Some(tx) = permissions.lock().await.remove(&request_id) {
                            let _ = tx.send(Some(opt.to_string()));
                        }
                    }
                }
                AgentEvent::PromptDone { stop_reason, .. } => {
                    println!("\n[prompt done] {:?}", stop_reason);
                    break;
                }
                AgentEvent::Exited { message, .. } => {
                    eprintln!("\n[exited] {message}");
                    break;
                }
                AgentEvent::Error { message } => eprintln!("\n[error] {message}"),
            }
        }
    });

    match timeout(Duration::from_secs(120), session.prompt(prompt)).await {
        Ok(Ok(response)) => println!("\nprompt response: {response}"),
        Ok(Err(e)) => eprintln!("\nprompt failed: {e}"),
        Err(_) => eprintln!("\nprompt timed out"),
    }
    let _ = timeout(Duration::from_secs(3), printer).await;
    session.stop().await;
    mcp.close();
}
