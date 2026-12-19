#![cfg(unix)]

use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use mail_agent_acp::agents::LaunchSpec;
use mail_agent_acp::session::{AgentEvent, AgentSession, PermissionPolicy, PermissionRegistry};
use tokio::sync::{mpsc, Mutex, RwLock};

const MOCK_AGENT: &str = r#"#!/usr/bin/env python3
import sys, json, threading
lock = threading.Lock()
def send(obj):
    with lock:
        sys.stdout.write(json.dumps(obj) + "\n")
        sys.stdout.flush()

pending_prompt = None
perm_id = 9001
while True:
    line = sys.stdin.readline()
    if not line:
        break
    line = line.strip()
    if not line:
        continue
    msg = json.loads(line)
    method = msg.get("method")
    mid = msg.get("id")
    if method == "initialize":
        send({"jsonrpc": "2.0", "id": mid, "result": {
            "protocolVersion": 1,
            "agentCapabilities": {"mcpCapabilities": {"http": True}, "loadSession": True},
            "authMethods": []
        }})
    elif method in ("session/new", "session/load", "session/resume"):
        send({"jsonrpc": "2.0", "id": mid, "result": {"sessionId": "mock-session-1", "modes": None}})
    elif method == "session/prompt":
        pending_prompt = mid
        send({"jsonrpc": "2.0", "method": "session/update", "params": {
            "sessionId": "mock-session-1",
            "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "Hello "}}
        }})
        send({"jsonrpc": "2.0", "id": perm_id, "method": "session/requestPermission", "params": {
            "sessionId": "mock-session-1",
            "toolCall": {"toolCallId": "t1", "title": "Run tool", "kind": "execute"},
            "options": [
                {"optionId": "allow", "name": "Allow once", "kind": "allow_once"},
                {"optionId": "deny", "name": "Deny", "kind": "reject_once"}
            ]
        }})
    elif method == "session/cancel":
        if pending_prompt is not None:
            send({"jsonrpc": "2.0", "id": pending_prompt, "result": {"stopReason": "cancelled"}})
            pending_prompt = None
    elif method is None and mid == perm_id:
        allowed = msg.get("result", {}).get("outcome", {}).get("outcome") == "selected"
        text = "allowed" if allowed else "denied"
        send({"jsonrpc": "2.0", "method": "session/update", "params": {
            "sessionId": "mock-session-1",
            "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": text}}
        }})
        if pending_prompt is not None:
            send({"jsonrpc": "2.0", "id": pending_prompt, "result": {"stopReason": "end_turn"}})
            pending_prompt = None
"#;

fn setup_mock() -> (PathBuf, PathBuf) {
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("velox-mock-acp-{}-{unique}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let script = dir.join("mock_agent.py");
    std::fs::write(&script, MOCK_AGENT).unwrap();
    let mut perms = std::fs::metadata(&script).unwrap().permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(&script, perms).unwrap();
    (dir, script)
}

fn launch_for(script: &Path) -> LaunchSpec {
    LaunchSpec {
        program: script.to_string_lossy().to_string(),
        args: vec![],
        env: Default::default(),
    }
}

#[tokio::test]
async fn mock_acp_prompt_permission_and_resume() {
    let (dir, script) = setup_mock();
    let cwd = dir.to_string_lossy().to_string();
    let permissions: PermissionRegistry = Arc::new(Mutex::new(Default::default()));
    let policy: PermissionPolicy = Arc::new(RwLock::new("ask".to_string()));
    let collected: Arc<Mutex<Vec<AgentEvent>>> = Arc::new(Mutex::new(Vec::new()));
    let (tx, mut rx) = mpsc::unbounded_channel::<AgentEvent>();

    let collected_events = collected.clone();
    let events: mail_agent_acp::session::EventHandler = Arc::new(move |event| {
        let _ = tx.send(event.clone());
        let collected = collected_events.clone();
        tokio::spawn(async move {
            collected.lock().await.push(event);
        });
    });

    let (session, start) = AgentSession::start(
        "mock".into(),
        launch_for(&script),
        cwd.clone(),
        None,
        None,
        events.clone(),
        permissions.clone(),
        policy.clone(),
    )
    .await
    .unwrap();
    assert_eq!(start.session_id, "mock-session-1");
    assert!(!start.resumed);

    let responder_permissions = permissions.clone();
    let responder = tokio::spawn(async move {
        while let Some(event) = rx.recv().await {
            if let AgentEvent::Permission { request_id, .. } = event {
                let tx = responder_permissions.lock().await.remove(&request_id);
                if let Some(tx) = tx {
                    let _ = tx.send(Some("allow".to_string()));
                }
                break;
            }
        }
    });

    let response = tokio::time::timeout(Duration::from_secs(10), session.prompt("hi".into()))
        .await
        .expect("prompt timed out")
        .expect("prompt failed");
    assert_eq!(
        response.get("stopReason").and_then(|v| v.as_str()),
        Some("end_turn")
    );
    let _ = responder.await;
    tokio::time::sleep(Duration::from_millis(100)).await;

    let text: String = {
        let events = collected.lock().await;
        events
            .iter()
            .filter_map(|e| match e {
                AgentEvent::Update { update, .. } => update
                    .get("content")
                    .and_then(|c| c.get("text"))
                    .and_then(|t| t.as_str())
                    .map(|s| s.to_string()),
                _ => None,
            })
            .collect()
    };
    assert!(text.contains("Hello"), "text={text}");
    assert!(text.contains("allowed"), "text={text}");
    let saw_permission = collected
        .lock()
        .await
        .iter()
        .any(|e| matches!(e, AgentEvent::Permission { .. }));
    assert!(saw_permission, "expected permission request event");
    session.stop().await;

    // Resume: session/load is advertised by the mock, so start should resume.
    let (resumed_session, resumed_start) = AgentSession::start(
        "mock".into(),
        launch_for(&script),
        cwd.clone(),
        None,
        Some("mock-session-1".into()),
        events.clone(),
        permissions.clone(),
        policy.clone(),
    )
    .await
    .unwrap();
    assert!(resumed_start.resumed);
    assert_eq!(resumed_start.session_id, "mock-session-1");
    resumed_session.stop().await;

    // Auto policy: permission request is auto-approved with allow_once and no UI prompt.
    let auto_policy: PermissionPolicy = Arc::new(RwLock::new("auto".to_string()));
    let auto_events: Arc<Mutex<Vec<AgentEvent>>> = Arc::new(Mutex::new(Vec::new()));
    let auto_collected = auto_events.clone();
    let auto_handler: mail_agent_acp::session::EventHandler = Arc::new(move |event| {
        let collected = auto_collected.clone();
        tokio::spawn(async move {
            collected.lock().await.push(event);
        });
    });
    let (auto_session, _) = AgentSession::start(
        "mock".into(),
        launch_for(&script),
        cwd,
        None,
        None,
        auto_handler,
        permissions,
        auto_policy,
    )
    .await
    .unwrap();
    let response = tokio::time::timeout(Duration::from_secs(10), auto_session.prompt("hi".into()))
        .await
        .expect("auto prompt timed out")
        .expect("auto prompt failed");
    assert_eq!(
        response.get("stopReason").and_then(|v| v.as_str()),
        Some("end_turn")
    );
    tokio::time::sleep(Duration::from_millis(100)).await;
    let events = auto_events.lock().await;
    assert!(
        events
            .iter()
            .any(|e| matches!(e, AgentEvent::PermissionAuto { .. })),
        "expected auto-approved permission event"
    );
    assert!(
        !events
            .iter()
            .any(|e| matches!(e, AgentEvent::Permission { .. })),
        "auto mode should not ask the user"
    );
    drop(events);
    auto_session.stop().await;
    let _ = std::fs::remove_dir_all(dir);
}
