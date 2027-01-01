use std::time::Duration;

use mail_core::{IntegrationRecord, MailStore, MessageDetail};
use mail_ws::{EventBus, MailEvent};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::State;
use tracing::warn;

use crate::state::AppState;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntegrationTestResult {
    pub ok: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntegrationActionResult {
    pub message: String,
    pub url: Option<String>,
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .user_agent("VeloxMail/0.1")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))
}

fn cfg_str<'a>(config: &'a Value, key: &str) -> &'a str {
    config
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("")
}

fn truncate(s: &str, max: usize) -> String {
    let mut out: String = s.chars().take(max).collect();
    if s.chars().count() > max {
        out.push('…');
    }
    out
}

fn first_url(message: &str) -> Option<String> {
    message
        .split_whitespace()
        .find(|p| p.starts_with("http"))
        .map(str::to_string)
}

async fn expect_ok(resp: reqwest::Response) -> Result<Value, String> {
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read response: {e}"))?;
    if !status.is_success() {
        return Err(format!(
            "HTTP {}: {}",
            status.as_u16(),
            truncate(text.trim(), 240)
        ));
    }
    if text.trim().is_empty() {
        return Ok(Value::Null);
    }
    Ok(serde_json::from_str(&text).unwrap_or(Value::String(text)))
}

async fn read_ok_message(resp: reqwest::Response, ok: &str) -> Result<String, String> {
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read response: {e}"))?;
    if !status.is_success() {
        return Err(format!(
            "HTTP {}: {}",
            status.as_u16(),
            truncate(text.trim(), 240)
        ));
    }
    Ok(ok.to_string())
}

async fn graphql(
    client: &reqwest::Client,
    url: &str,
    auth: &str,
    query: Value,
) -> Result<Value, String> {
    let resp = client
        .post(url)
        .header("Authorization", auth)
        .json(&query)
        .send()
        .await
        .map_err(|e| format!("Request failed: {e}"))?;
    let body = expect_ok(resp).await?;
    if let Some(errors) = body.get("errors").and_then(Value::as_array) {
        if !errors.is_empty() {
            let msg = errors
                .first()
                .and_then(|e| e.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("GraphQL error");
            return Err(msg.to_string());
        }
    }
    Ok(body)
}

async fn google_access_token(client: &reqwest::Client, config: &Value) -> Result<String, String> {
    let access = cfg_str(config, "access_token");
    if !access.is_empty() {
        return Ok(access.to_string());
    }
    let refresh = cfg_str(config, "refresh_token");
    let client_id = cfg_str(config, "client_id");
    let client_secret = cfg_str(config, "client_secret");
    if refresh.is_empty() || client_id.is_empty() || client_secret.is_empty() {
        return Err(
            "Provide an access token, or refresh token + client ID + client secret".to_string(),
        );
    }
    let resp = client
        .post("https://oauth2.googleapis.com/token")
        .form(&[
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh),
            ("client_id", client_id),
            ("client_secret", client_secret),
        ])
        .send()
        .await
        .map_err(|e| format!("Token request failed: {e}"))?;
    let body = expect_ok(resp).await?;
    body.get("access_token")
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| "Google did not return an access token".to_string())
}

async fn zoom_access_token(client: &reqwest::Client, config: &Value) -> Result<String, String> {
    let access = cfg_str(config, "access_token");
    if !access.is_empty() {
        return Ok(access.to_string());
    }
    let account_id = cfg_str(config, "account_id");
    let client_id = cfg_str(config, "client_id");
    let client_secret = cfg_str(config, "client_secret");
    if account_id.is_empty() || client_id.is_empty() || client_secret.is_empty() {
        return Err(
            "Provide a Zoom access token, or account ID + client ID + client secret".to_string(),
        );
    }
    let resp = client
        .post("https://zoom.us/oauth/token")
        .query(&[
            ("grant_type", "account_credentials"),
            ("account_id", account_id),
        ])
        .basic_auth(client_id, Some(client_secret))
        .send()
        .await
        .map_err(|e| format!("Zoom token request failed: {e}"))?;
    let body = expect_ok(resp).await?;
    body.get("access_token")
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| "Zoom did not return an access token".to_string())
}

async fn test_integration_inner(id: &str, config: &Value) -> Result<String, String> {
    let client = http_client()?;
    match id {
        "webhook" => {
            let url = cfg_str(config, "url");
            if url.is_empty() {
                return Err("Webhook URL is required".into());
            }
            let mut req = client.post(url).json(&json!({
                "source": "VeloxMail",
                "event": "test",
                "timestamp": chrono::Utc::now().timestamp(),
            }));
            let secret = cfg_str(config, "secret");
            if !secret.is_empty() {
                req = req.header("X-VeloxMail-Secret", secret);
            }
            let resp = req
                .send()
                .await
                .map_err(|e| format!("Webhook request failed: {e}"))?;
            read_ok_message(resp, "Webhook delivered successfully").await
        }
        "slack" => {
            let url = cfg_str(config, "webhook_url");
            if url.is_empty() {
                return Err("Slack Incoming Webhook URL is required".into());
            }
            let resp = client
                .post(url)
                .json(&json!({ "text": "VeloxMail connected — test notification ✅" }))
                .send()
                .await
                .map_err(|e| format!("Slack request failed: {e}"))?;
            read_ok_message(resp, "Slack webhook verified").await
        }
        "github" => {
            let token = cfg_str(config, "token");
            if token.is_empty() {
                return Err("GitHub personal access token is required".into());
            }
            let resp = client
                .get("https://api.github.com/user")
                .header("Authorization", format!("Bearer {token}"))
                .header("Accept", "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2022-11-28")
                .send()
                .await
                .map_err(|e| format!("GitHub request failed: {e}"))?;
            let body = expect_ok(resp).await?;
            let login = body.get("login").and_then(Value::as_str).unwrap_or("user");
            Ok(format!("Connected to GitHub as {login}"))
        }
        "notion" => {
            let token = cfg_str(config, "token");
            if token.is_empty() {
                return Err("Notion integration token is required".into());
            }
            let resp = client
                .get("https://api.notion.com/v1/users/me")
                .header("Authorization", format!("Bearer {token}"))
                .header("Notion-Version", "2022-06-28")
                .send()
                .await
                .map_err(|e| format!("Notion request failed: {e}"))?;
            let body = expect_ok(resp).await?;
            let name = body
                .get("name")
                .and_then(Value::as_str)
                .or_else(|| {
                    body.get("bot")
                        .and_then(|b| b.get("owner"))
                        .and_then(|o| o.get("workspace_name"))
                        .and_then(Value::as_str)
                })
                .unwrap_or("workspace");
            Ok(format!("Connected to Notion ({name})"))
        }
        "linear" => {
            let api_key = cfg_str(config, "api_key");
            if api_key.is_empty() {
                return Err("Linear API key is required".into());
            }
            let body = graphql(
                &client,
                "https://api.linear.app/graphql",
                api_key,
                json!({ "query": "{ viewer { id name email } }" }),
            )
            .await?;
            let viewer = body.pointer("/data/viewer");
            let name = viewer
                .and_then(|v| v.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("user");
            Ok(format!("Connected to Linear as {name}"))
        }
        "zoom" => {
            let token = zoom_access_token(&client, config).await?;
            let resp = client
                .get("https://api.zoom.us/v2/users/me")
                .header("Authorization", format!("Bearer {token}"))
                .send()
                .await
                .map_err(|e| format!("Zoom request failed: {e}"))?;
            let body = expect_ok(resp).await?;
            let email = body
                .get("email")
                .and_then(Value::as_str)
                .unwrap_or("your account");
            Ok(format!("Connected to Zoom as {email}"))
        }
        "gcal" | "gdrive" => {
            let token = google_access_token(&client, config).await?;
            let url = if id == "gcal" {
                "https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1"
            } else {
                "https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)"
            };
            let resp = client
                .get(url)
                .header("Authorization", format!("Bearer {token}"))
                .send()
                .await
                .map_err(|e| format!("Google request failed: {e}"))?;
            let body = expect_ok(resp).await?;
            let name = if id == "gcal" {
                body.pointer("/items/0/summary")
                    .and_then(Value::as_str)
                    .unwrap_or("calendar")
            } else {
                body.pointer("/user/displayName")
                    .and_then(Value::as_str)
                    .or_else(|| body.pointer("/user/emailAddress").and_then(Value::as_str))
                    .unwrap_or("account")
            };
            Ok(format!(
                "Connected to Google {} ({name})",
                if id == "gcal" { "Calendar" } else { "Drive" }
            ))
        }
        other => Err(format!("Unknown integration: {other}")),
    }
}

#[tauri::command]
pub async fn list_integrations(
    state: State<'_, AppState>,
) -> Result<Vec<IntegrationRecord>, String> {
    state
        .store
        .list_integrations()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_integration(
    state: State<'_, AppState>,
    id: String,
    connected: bool,
    config: Value,
) -> Result<IntegrationRecord, String> {
    state
        .store
        .save_integration(&id, connected, &config)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn test_integration(id: String, config: Value) -> Result<IntegrationTestResult, String> {
    match test_integration_inner(&id, &config).await {
        Ok(message) => Ok(IntegrationTestResult { ok: true, message }),
        Err(message) => Ok(IntegrationTestResult { ok: false, message }),
    }
}

async fn message_for_payload(store: &MailStore, payload: &Value) -> Result<MessageDetail, String> {
    let message_id = payload
        .get("message_id")
        .and_then(Value::as_str)
        .ok_or_else(|| "message_id is required".to_string())?;
    store
        .get_message(message_id)
        .await
        .map_err(|e| format!("Message not found: {e}"))
}

async fn notion_save_message(config: &Value, msg: &MessageDetail) -> Result<String, String> {
    let client = http_client()?;
    let token = cfg_str(config, "token");
    let database_id = cfg_str(config, "database_id");
    if token.is_empty() || database_id.is_empty() {
        return Err("Notion token and database ID are required".into());
    }
    let title_prop = {
        let p = cfg_str(config, "title_property");
        if p.is_empty() {
            "Name"
        } else {
            p
        }
    };
    let body = format!(
        "From: {} <{}>\nDate: {}\n\n{}",
        msg.from_name, msg.from_addr, msg.date_ts, msg.body_text
    );
    let payload = json!({
        "parent": { "database_id": database_id },
        "properties": {
            title_prop: {
                "title": [{ "text": { "content": truncate(&msg.subject, 200) } }]
            }
        },
        "children": [{
            "object": "block",
            "type": "paragraph",
            "paragraph": {
                "rich_text": [{ "type": "text", "text": { "content": truncate(&body, 1900) } }]
            }
        }]
    });
    let resp = client
        .post("https://api.notion.com/v1/pages")
        .header("Authorization", format!("Bearer {token}"))
        .header("Notion-Version", "2022-06-28")
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Notion request failed: {e}"))?;
    let body = expect_ok(resp).await?;
    let url = body.get("url").and_then(Value::as_str).map(str::to_string);
    Ok(url
        .map(|u| format!("Saved to Notion: {u}"))
        .unwrap_or_else(|| "Saved to Notion".to_string()))
}

async fn linear_create_issue(config: &Value, msg: &MessageDetail) -> Result<String, String> {
    let client = http_client()?;
    let api_key = cfg_str(config, "api_key");
    let team_id = cfg_str(config, "team_id");
    if api_key.is_empty() || team_id.is_empty() {
        return Err("Linear API key and team ID are required".into());
    }
    let description = format!(
        "From: {} <{}>\nDate: {}\n\n{}\n\n---\nSource: VeloxMail message {}",
        msg.from_name,
        msg.from_addr,
        msg.date_ts,
        truncate(&msg.body_text, 4000),
        msg.id
    );
    let body = graphql(
        &client,
        "https://api.linear.app/graphql",
        api_key,
        json!({
            "query": "mutation IssueCreate($title: String!, $description: String!, $teamId: String!) { issueCreate(input: { title: $title, description: $description, teamId: $teamId }) { success issue { id identifier url } } }",
            "variables": {
                "title": truncate(&msg.subject, 180),
                "description": description,
                "teamId": team_id,
            }
        }),
    )
    .await?;
    let issue = body.pointer("/data/issueCreate/issue");
    let identifier = issue
        .and_then(|i| i.get("identifier"))
        .and_then(Value::as_str)
        .unwrap_or("issue");
    let url = issue
        .and_then(|i| i.get("url"))
        .and_then(Value::as_str)
        .map(str::to_string);
    Ok(match url {
        Some(u) => format!("Created Linear issue {identifier}: {u}"),
        None => format!("Created Linear issue {identifier}"),
    })
}

async fn github_create_issue(config: &Value, msg: &MessageDetail) -> Result<String, String> {
    let client = http_client()?;
    let token = cfg_str(config, "token");
    let repo = cfg_str(config, "repo");
    if token.is_empty() || repo.is_empty() || !repo.contains('/') {
        return Err("GitHub token and repository (owner/repo) are required".into());
    }
    let body_text = format!(
        "From: {} <{}>\nDate: {}\n\n{}\n\n---\nCreated from VeloxMail.",
        msg.from_name,
        msg.from_addr,
        msg.date_ts,
        truncate(&msg.body_text, 6000)
    );
    let resp = client
        .post(format!("https://api.github.com/repos/{repo}/issues"))
        .header("Authorization", format!("Bearer {token}"))
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .json(&json!({
            "title": truncate(&msg.subject, 200),
            "body": body_text,
        }))
        .send()
        .await
        .map_err(|e| format!("GitHub request failed: {e}"))?;
    let body = expect_ok(resp).await?;
    let number = body.get("number").and_then(Value::as_i64).unwrap_or(0);
    let url = body
        .get("html_url")
        .and_then(Value::as_str)
        .map(str::to_string);
    Ok(match url {
        Some(u) => format!("Created GitHub issue #{number}: {u}"),
        None => format!("Created GitHub issue #{number}"),
    })
}

async fn zoom_create_meeting(config: &Value, payload: &Value) -> Result<String, String> {
    let client = http_client()?;
    let token = zoom_access_token(&client, config).await?;
    let topic = payload
        .get("topic")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("VeloxMail meeting");
    let resp = client
        .post("https://api.zoom.us/v2/users/me/meetings")
        .header("Authorization", format!("Bearer {token}"))
        .json(&json!({ "topic": topic, "type": 1 }))
        .send()
        .await
        .map_err(|e| format!("Zoom request failed: {e}"))?;
    let body = expect_ok(resp).await?;
    let join_url = body
        .get("join_url")
        .and_then(Value::as_str)
        .ok_or_else(|| "Zoom did not return a join URL".to_string())?;
    Ok(join_url.to_string())
}

#[tauri::command]
pub async fn run_integration_action(
    state: State<'_, AppState>,
    id: String,
    action: String,
    payload: Value,
) -> Result<IntegrationActionResult, String> {
    let record = state
        .store
        .get_integration(&id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("{id} is not configured"))?;
    if !record.connected {
        return Err(format!("{id} is not connected"));
    }

    let (message, url) = match (id.as_str(), action.as_str()) {
        ("notion", "save_message") => {
            let msg = message_for_payload(&state.store, &payload).await?;
            let message = notion_save_message(&record.config, &msg).await?;
            let url = first_url(&message);
            (message, url)
        }
        ("linear", "create_issue") => {
            let msg = message_for_payload(&state.store, &payload).await?;
            let message = linear_create_issue(&record.config, &msg).await?;
            let url = first_url(&message);
            (message, url)
        }
        ("github", "create_issue") => {
            let msg = message_for_payload(&state.store, &payload).await?;
            let message = github_create_issue(&record.config, &msg).await?;
            let url = first_url(&message);
            (message, url)
        }
        ("zoom", "create_meeting") => {
            let url = zoom_create_meeting(&record.config, &payload).await?;
            (format!("Zoom meeting created: {url}"), Some(url))
        }
        _ => {
            return Err(format!(
                "Unsupported action '{action}' for integration '{id}'"
            ))
        }
    };

    Ok(IntegrationActionResult { message, url })
}

async fn dispatch_event(client: &reqwest::Client, record: &IntegrationRecord, event: &MailEvent) {
    match record.id.as_str() {
        "webhook" => {
            let url = cfg_str(&record.config, "url");
            if url.is_empty() {
                return;
            }
            let event_type = match event {
                MailEvent::NewMessage { .. } => "new_message",
                MailEvent::RuleExecuted { .. } => "rule_executed",
                _ => return,
            };
            let events = cfg_str(&record.config, "events");
            if !events.is_empty()
                && !events
                    .split(',')
                    .any(|e| e.trim().eq_ignore_ascii_case(event_type))
            {
                return;
            }
            let mut req = client.post(url).json(&json!({
                "source": "VeloxMail",
                "event": event,
            }));
            let secret = cfg_str(&record.config, "secret");
            if !secret.is_empty() {
                req = req.header("X-VeloxMail-Secret", secret);
            }
            match req.send().await {
                Ok(resp) if resp.status().is_success() => {}
                Ok(resp) => warn!("Webhook {} returned HTTP {}", url, resp.status().as_u16()),
                Err(err) => warn!("Webhook dispatch failed: {err}"),
            }
        }
        "slack" => {
            let MailEvent::NewMessage {
                subject, from_addr, ..
            } = event
            else {
                return;
            };
            let url = cfg_str(&record.config, "webhook_url");
            if url.is_empty() {
                return;
            }
            let text = format!("*New mail* from {from_addr}\n{subject}");
            match client.post(url).json(&json!({ "text": text })).send().await {
                Ok(resp) if resp.status().is_success() => {}
                Ok(resp) => warn!("Slack webhook returned HTTP {}", resp.status().as_u16()),
                Err(err) => warn!("Slack dispatch failed: {err}"),
            }
        }
        _ => {}
    }
}

/// Forwards incoming-mail events to connected Slack/webhook integrations.
pub fn spawn_integration_worker(store: MailStore, bus: EventBus) {
    tauri::async_runtime::spawn(async move {
        let mut rx = bus.subscribe();
        let concurrency = std::sync::Arc::new(tokio::sync::Semaphore::new(4));
        loop {
            match rx.recv().await {
                Ok(event) => {
                    if !matches!(
                        event,
                        MailEvent::NewMessage { .. } | MailEvent::RuleExecuted { .. }
                    ) {
                        continue;
                    }
                    let Ok(records) = store.list_integrations().await else {
                        continue;
                    };
                    let Ok(client) = http_client() else {
                        continue;
                    };
                    for record in records.into_iter().filter(|r| r.connected) {
                        if !matches!(record.id.as_str(), "webhook" | "slack") {
                            continue;
                        }
                        let client = client.clone();
                        let event = event.clone();
                        let permit = match concurrency.clone().try_acquire_owned() {
                            Ok(permit) => permit,
                            Err(_) => {
                                warn!("Integration dispatch queue is busy; dropping event");
                                continue;
                            }
                        };
                        tauri::async_runtime::spawn(async move {
                            let _permit = permit;
                            dispatch_event(&client, &record, &event).await;
                        });
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            }
        }
    });
}
