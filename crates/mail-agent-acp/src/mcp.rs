use std::sync::Arc;

use async_trait::async_trait;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinHandle;
use uuid::Uuid;

use crate::agents::find_on_path;

#[async_trait]
pub trait MailToolHandler: Send + Sync {
    async fn call(&self, tool: &str, args: Value) -> Result<Value, String>;
}

pub struct McpServer {
    pub port: u16,
    pub token: String,
    task: JoinHandle<()>,
}

impl McpServer {
    pub async fn start(handler: Arc<dyn MailToolHandler>) -> Result<Self, String> {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("Failed to bind MCP server: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let token_for_task = token.clone();

        let task = tokio::spawn(async move {
            loop {
                let Ok((stream, _addr)) = listener.accept().await else {
                    break;
                };
                let handler = handler.clone();
                let token = token_for_task.clone();
                tokio::spawn(async move {
                    let _ = handle_connection(stream, handler, token).await;
                });
            }
        });

        Ok(Self { port, token, task })
    }

    pub fn config(&self) -> Value {
        json!({
            "type": "http",
            "name": "veloxmail",
            "url": format!("http://127.0.0.1:{}/mcp", self.port),
            "headers": [
                { "name": "Authorization", "value": format!("Bearer {}", self.token) }
            ]
        })
    }

    pub fn close(self) {
        self.task.abort();
    }
}

pub fn tool_definitions() -> Value {
    json!([
        {
            "name": "get_accounts",
            "description": "List configured mail accounts (id, name, email, kind). Use this first to discover account ids.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "list_folders",
            "description": "List mail folders for an account with unread and total counts.",
            "inputSchema": {
                "type": "object",
                "properties": { "account_id": { "type": "string" } },
                "required": ["account_id"],
                "additionalProperties": false
            }
        },
        {
            "name": "list_recent_messages",
            "description": "List the most recent messages in an account across folders, newest first. Use this for overviews like 'check my mail' or 'what is new' instead of searching random words.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "account_id": { "type": "string" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 50, "default": 20 },
                    "unread_only": { "type": "boolean", "default": false }
                },
                "required": ["account_id"],
                "additionalProperties": false
            }
        },
        {
            "name": "search_messages",
            "description": "Full-text search messages in an account. Pass a real keyword query; an empty query or \"*\" returns the most recent messages. Returns summaries with ids, senders, subjects, snippets and dates.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "account_id": { "type": "string" },
                    "query": { "type": "string" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 50, "default": 10 }
                },
                "required": ["account_id", "query"],
                "additionalProperties": false
            }
        },
        {
            "name": "get_message",
            "description": "Get the full message content (headers, body text, attachments metadata) by message id.",
            "inputSchema": {
                "type": "object",
                "properties": { "message_id": { "type": "string" } },
                "required": ["message_id"],
                "additionalProperties": false
            }
        },
        {
            "name": "get_thread",
            "description": "List all messages in a conversation thread, oldest first.",
            "inputSchema": {
                "type": "object",
                "properties": { "thread_id": { "type": "string" } },
                "required": ["thread_id"],
                "additionalProperties": false
            }
        },
        {
            "name": "list_contacts",
            "description": "List frequent contacts for an account.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "account_id": { "type": "string" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 100, "default": 20 }
                },
                "required": ["account_id"],
                "additionalProperties": false
            }
        },
        {
            "name": "move_messages",
            "description": "Move messages to another folder (requires user approval in Ask mode).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "account_id": { "type": "string" },
                    "message_ids": { "type": "array", "items": { "type": "string" } },
                    "target_folder_id": { "type": "string" }
                },
                "required": ["account_id", "message_ids", "target_folder_id"],
                "additionalProperties": false
            }
        },
        {
            "name": "create_rule",
            "description": "Create a mail rule matching a field/operator/value and applying one action (move_to_folder, mark_as_read, star, apply_label, delete). Requires user approval in Ask mode.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "account_id": { "type": "string" },
                    "name": { "type": "string" },
                    "field": { "type": "string", "enum": ["from", "to", "subject", "body"] },
                    "operator": { "type": "string", "enum": ["contains", "equals", "starts_with", "ends_with", "regex"] },
                    "value": { "type": "string" },
                    "action": { "type": "string", "enum": ["move_to_folder", "mark_as_read", "star", "apply_label", "delete"] },
                    "folder_id": { "type": "string" },
                    "label": { "type": "string" }
                },
                "required": ["account_id", "name", "field", "operator", "value", "action"],
                "additionalProperties": false
            }
        },
        {
            "name": "get_agent_memory",
            "description": "Read saved notes about a contact (preferred tone, collaborators, context).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "account_id": { "type": "string" },
                    "contact_email": { "type": "string" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 100, "default": 10 }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "save_agent_memory",
            "description": "Save or update a note about a contact for future turns. Requires user approval in Ask mode.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "account_id": { "type": "string" },
                    "contact_email": { "type": "string" },
                    "content": { "type": "string" }
                },
                "required": ["contact_email", "content"],
                "additionalProperties": false
            }
        },
        {
            "name": "create_draft",
            "description": "Create a reply draft in the account's Drafts folder. Always use this for drafted replies; never send mail directly.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "account_id": { "type": "string" },
                    "to_addrs": { "type": "array", "items": { "type": "string" } },
                    "cc_addrs": { "type": "array", "items": { "type": "string" } },
                    "subject": { "type": "string" },
                    "body_text": { "type": "string" },
                    "in_reply_to": { "type": "string" },
                    "thread_id": { "type": "string" }
                },
                "required": ["account_id", "to_addrs", "subject", "body_text"],
                "additionalProperties": false
            }
        }
    ])
}

async fn handle_connection(
    mut stream: TcpStream,
    handler: Arc<dyn MailToolHandler>,
    token: String,
) -> Result<(), String> {
    let mut buf = Vec::with_capacity(4096);
    let mut tmp = [0u8; 2048];
    let header_end;
    loop {
        let n = stream.read(&mut tmp).await.map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = find_header_end(&buf) {
            header_end = pos;
            break;
        }
        if buf.len() > 64 * 1024 {
            return Ok(());
        }
    }

    let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = head.lines();
    let request_line = lines.next().unwrap_or_default();
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default().to_string();
    let path = parts.next().unwrap_or_default().to_string();

    let mut content_length: usize = 0;
    let mut auth = String::new();
    let mut host = String::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().to_string();
            match key.as_str() {
                "content-length" => content_length = val.parse().unwrap_or(0),
                "authorization" => auth = val,
                "host" => host = val,
                _ => {}
            }
        }
    }

    if method != "POST" || path != "/mcp" {
        let resp = http_response(405, "Method Not Allowed", "");
        let _ = stream.write_all(resp.as_bytes()).await;
        return Ok(());
    }
    let expected_host = format!(
        "127.0.0.1:{}",
        stream.local_addr().map(|a| a.port()).unwrap_or(0)
    );
    if !host.is_empty()
        && host != expected_host
        && host
            != format!(
                "localhost:{}",
                expected_host.split(':').nth(1).unwrap_or("")
            )
    {
        let resp = http_response(403, "Forbidden", "");
        let _ = stream.write_all(resp.as_bytes()).await;
        return Ok(());
    }
    if auth != format!("Bearer {token}") {
        let resp = http_response(401, "Unauthorized", "");
        let _ = stream.write_all(resp.as_bytes()).await;
        return Ok(());
    }

    let body_start = header_end + 4;
    let mut body = buf[body_start..].to_vec();
    while body.len() < content_length {
        let n = stream.read(&mut tmp).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&tmp[..n]);
    }
    body.truncate(content_length);

    let Ok(request) = serde_json::from_slice::<Value>(&body) else {
        let resp = http_response(400, "Bad Request", "");
        let _ = stream.write_all(resp.as_bytes()).await;
        return Ok(());
    };

    let id = request.get("id").cloned();
    let rpc_method = request
        .get("method")
        .and_then(|v| v.as_str())
        .unwrap_or_default();

    if id.is_none() || rpc_method.starts_with("notifications/") {
        let resp = "HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let _ = stream.write_all(resp.as_bytes()).await;
        return Ok(());
    }

    let params = request.get("params").cloned().unwrap_or(Value::Null);
    let result: Result<Value, (i64, String)> = match rpc_method {
        "initialize" => {
            let protocol = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .unwrap_or("2025-03-26")
                .to_string();
            Ok(json!({
                "protocolVersion": protocol,
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "veloxmail", "version": env!("CARGO_PKG_VERSION") },
                "instructions": "VeloxMail mail tools. Start with get_accounts to find account ids, then list_folders/list_recent_messages for overviews, search_messages for keyword search, get_message/get_thread for details. Always use create_draft (never send directly) when drafting replies. Mutating tools may require user approval."
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tool_definitions() })),
        "tools/call" => {
            let name = params
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            match handler.call(&name, args).await {
                Ok(value) => Ok(json!({
                    "content": [{ "type": "text", "text": value.to_string() }],
                    "isError": false
                })),
                Err(err) => Ok(json!({
                    "content": [{ "type": "text", "text": err }],
                    "isError": true
                })),
            }
        }
        other => Err((-32601, format!("Method not found: {other}"))),
    };

    let response = match result {
        Ok(value) => json!({ "jsonrpc": "2.0", "id": id, "result": value }),
        Err((code, message)) => json!({
            "jsonrpc": "2.0", "id": id,
            "error": { "code": code, "message": message }
        }),
    };
    let body = response.to_string();
    let resp = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    let _ = stream.write_all(resp.as_bytes()).await;
    Ok(())
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

fn http_response(status: u16, reason: &str, body: &str) -> String {
    format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    )
}

pub fn is_npm_available() -> bool {
    find_on_path("npm").is_some() || find_on_path("npm.cmd").is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;

    struct EchoTools;

    #[async_trait]
    impl MailToolHandler for EchoTools {
        async fn call(&self, tool: &str, args: Value) -> Result<Value, String> {
            Ok(json!({ "tool": tool, "args": args }))
        }
    }

    async fn post(port: u16, token: &str, body: Value) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let body = body.to_string();
        let req = format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(req.as_bytes()).await.unwrap();
        let mut resp = String::new();
        stream.read_to_string(&mut resp).await.unwrap();
        resp
    }

    #[tokio::test]
    async fn mcp_serves_tools_and_calls_handler() {
        let server = McpServer::start(Arc::new(EchoTools)).await.unwrap();
        let token = server.token.clone();
        let port = server.port;

        let init = post(
            port,
            &token,
            json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } }),
        )
        .await;
        assert!(init.contains("veloxmail"), "{init}");

        let tools = post(
            port,
            &token,
            json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
        )
        .await;
        assert!(tools.contains("search_messages"), "{tools}");
        assert!(tools.contains("create_draft"), "{tools}");

        let call = post(
            port,
            &token,
            json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": { "name": "list_folders", "arguments": { "account_id": "acc-1" } }
            }),
        )
        .await;
        assert!(call.contains("list_folders"), "{call}");
        assert!(call.contains("isError"), "{call}");

        let denied = post(
            port,
            "wrong-token",
            json!({ "jsonrpc": "2.0", "id": 4, "method": "ping" }),
        )
        .await;
        assert!(denied.contains("401 Unauthorized"), "{denied}");

        server.close();
    }
}
