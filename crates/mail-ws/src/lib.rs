use std::net::SocketAddr;

use chrono::Utc;
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast;
use tokio_tungstenite::tungstenite::Message;
use tracing::{debug, info, warn};

/// Real-time events pushed over WebSocket (and Tauri IPC) to keep UI and future AI agents in sync.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", content = "payload", rename_all = "snake_case")]
pub enum MailEvent {
    NewMessage {
        account_id: String,
        folder_id: String,
        message_id: String,
        subject: String,
        from_addr: String,
    },
    MessagesUpdated {
        account_id: String,
        message_ids: Vec<String>,
        action: String,
    },
    FolderUpdated {
        account_id: String,
        folder_id: String,
    },
    RuleExecuted {
        account_id: String,
        rule_ids: Vec<String>,
        message_id: String,
    },
    SyncStatus {
        account_id: String,
        status: String,
        detail: Option<String>,
    },
    AgentEvent {
        account_id: String,
        message_id: String,
        summary: String,
    },
    ScheduledUpdated {
        account_id: String,
    },
    Heartbeat {
        ts: i64,
    },
}

#[derive(Clone)]
pub struct EventBus {
    tx: broadcast::Sender<MailEvent>,
}

impl EventBus {
    pub fn new(capacity: usize) -> Self {
        let (tx, _) = broadcast::channel(capacity);
        Self { tx }
    }

    pub fn publish(&self, event: MailEvent) {
        // Ignore send errors when no WebSocket clients are currently connected.
        let _ = self.tx.send(event);
    }

    pub fn subscribe(&self) -> broadcast::Receiver<MailEvent> {
        self.tx.subscribe()
    }
}

/// Starts an embedded lightweight WebSocket server bound to `127.0.0.1:<preferred_port>`
/// (falling back to an ephemeral port if occupied). Returns the actual `ws://127.0.0.1:<port>` URL.
pub async fn start_ws_server(bus: EventBus, preferred_port: u16) -> std::io::Result<String> {
    let listener = match TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], preferred_port))).await
    {
        Ok(l) => l,
        Err(_) => TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await?,
    };

    let addr = listener.local_addr()?;
    let ws_url = format!("ws://{addr}");
    info!("WebSocket real-time hub listening on {ws_url}");

    tokio::spawn(async move {
        loop {
            match listener.accept().await {
                Ok((stream, peer)) => {
                    let bus_clone = bus.clone();
                    tokio::spawn(handle_connection(stream, peer, bus_clone));
                }
                Err(e) => {
                    warn!("WebSocket accept error: {e}");
                }
            }
        }
    });

    Ok(ws_url)
}

async fn handle_connection(stream: TcpStream, peer: SocketAddr, bus: EventBus) {
    let ws_stream = match tokio_tungstenite::accept_async(stream).await {
        Ok(ws) => ws,
        Err(e) => {
            debug!("WebSocket handshake failed from {peer}: {e}");
            return;
        }
    };

    debug!("WebSocket client connected: {peer}");
    let (mut write, mut read) = ws_stream.split();
    let mut rx = bus.subscribe();

    // Send initial heartbeat so client knows stream is live.
    if let Ok(json) = serde_json::to_string(&MailEvent::Heartbeat {
        ts: Utc::now().timestamp(),
    }) {
        let _ = write.send(Message::Text(json.into())).await;
    }

    let write_task = tokio::spawn(async move {
        while let Ok(event) = rx.recv().await {
            if let Ok(json) = serde_json::to_string(&event) {
                if write.send(Message::Text(json.into())).await.is_err() {
                    break;
                }
            }
        }
    });

    while let Some(msg) = read.next().await {
        match msg {
            Ok(Message::Ping(_)) | Ok(Message::Text(_)) => {}
            Ok(Message::Close(_)) | Err(_) => break,
            _ => {}
        }
    }

    write_task.abort();
    debug!("WebSocket client disconnected: {peer}");
}
