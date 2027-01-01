use mail_agent_api::SystemPromptConfig;
use mail_core::{
    Account, AccountKind, BulkMessageActionResult, ComposeAttachment, ComposeEmailInput, Contact,
    CreateAccountInput, CreateRuleInput, CreateScheduledInput, Folder, MailRule, MessageDetail,
    MessageSummary, ScheduledMessage, StorageStats, UpdateScheduledInput,
};
use mail_rules::apply_rules_to_message;
use mail_sync::{
    save_draft, send_email, simulate_incoming_email, spawn_account_folders_sync, spawn_folder_sync,
    spawn_full_sync, spawn_imap_watcher, sync_imap_account, sync_message_flags,
};
use mail_ws::MailEvent;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_notification::NotificationExt;

use crate::state::AppState;

fn map_err<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}

#[tauri::command]
pub async fn get_ws_url(state: State<'_, AppState>) -> Result<String, String> {
    Ok(state.ws_url.clone())
}

#[tauri::command]
pub async fn open_auth_window(app: AppHandle, url: String, title: String) -> Result<(), String> {
    let parsed: tauri::Url = url.parse().map_err(map_err)?;
    if let Some(existing) = app.get_webview_window("auth-helper") {
        let _ = existing.close();
    }
    WebviewWindowBuilder::new(&app, "auth-helper", WebviewUrl::External(parsed))
        .title(title)
        .inner_size(920.0, 720.0)
        .resizable(true)
        .build()
        .map_err(map_err)?;
    Ok(())
}

#[tauri::command]
pub async fn open_external_url(url: String) -> Result<(), String> {
    let parsed: tauri::Url = url.parse().map_err(map_err)?;
    match parsed.scheme() {
        "http" | "https" | "mailto" => {}
        other => return Err(format!("Unsupported URL scheme: {other}")),
    }
    let target = parsed.as_str().to_string();

    #[cfg(target_os = "macos")]
    let child = std::process::Command::new("open").arg(&target).spawn();
    #[cfg(target_os = "windows")]
    let child = std::process::Command::new("cmd")
        .args(["/C", "start", "", &target])
        .spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let child = std::process::Command::new("xdg-open").arg(&target).spawn();

    child.map_err(|e| format!("Failed to open browser: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn get_storage_stats(state: State<'_, AppState>) -> Result<StorageStats, String> {
    state.store.storage_stats().await.map_err(map_err)
}

#[tauri::command]
pub async fn vacuum_database(state: State<'_, AppState>) -> Result<StorageStats, String> {
    state.store.vacuum().await.map_err(map_err)
}

#[tauri::command]
pub async fn open_notification_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let target = "x-apple.systempreferences:com.apple.preference.notifications";
    #[cfg(target_os = "windows")]
    let target = "ms-settings:notifications";
    #[cfg(all(unix, not(target_os = "macos")))]
    let target = "settings://notifications";

    #[cfg(target_os = "macos")]
    let child = std::process::Command::new("open").arg(target).spawn();

    #[cfg(target_os = "windows")]
    let child = std::process::Command::new("cmd")
        .args(["/C", "start", "", target])
        .spawn();

    #[cfg(all(unix, not(target_os = "macos")))]
    let child = std::process::Command::new("xdg-open").arg(target).spawn();

    child.map_err(|e| format!("Failed to open notification settings: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn send_desktop_notification(
    app: tauri::AppHandle,
    title: String,
    body: String,
    message_id: Option<String>,
) -> Result<(), String> {
    let mut builder = app.notification().builder().title(title).body(body);
    if let Some(id) = message_id {
        builder = builder.extra("message_id", id);
    }
    builder
        .show()
        .map_err(|e| format!("Failed to send notification: {e}"))
}

#[tauri::command]
pub async fn list_contacts(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<Vec<Contact>, String> {
    state
        .store
        .list_contacts(&account_id, 200)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn create_scheduled_message(
    state: State<'_, AppState>,
    input: CreateScheduledInput,
) -> Result<ScheduledMessage, String> {
    let saved = state.store.create_scheduled(input).await.map_err(map_err)?;
    state.bus.publish(MailEvent::ScheduledUpdated {
        account_id: saved.account_id.clone(),
    });
    Ok(saved)
}

#[tauri::command]
pub async fn list_scheduled_messages(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<Vec<ScheduledMessage>, String> {
    state
        .store
        .list_scheduled(&account_id)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn get_scheduled_attachments(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<ComposeAttachment>, String> {
    state
        .store
        .scheduled_attachment_data(&id)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn update_scheduled_message(
    state: State<'_, AppState>,
    input: UpdateScheduledInput,
) -> Result<ScheduledMessage, String> {
    let saved = state.store.update_scheduled(input).await.map_err(map_err)?;
    state.bus.publish(MailEvent::ScheduledUpdated {
        account_id: saved.account_id.clone(),
    });
    Ok(saved)
}

#[tauri::command]
pub async fn delete_scheduled_message(
    state: State<'_, AppState>,
    id: String,
    account_id: String,
) -> Result<(), String> {
    state.store.delete_scheduled(&id).await.map_err(map_err)?;
    state
        .bus
        .publish(MailEvent::ScheduledUpdated { account_id });
    Ok(())
}

#[tauri::command]
pub async fn get_attachment(
    state: State<'_, AppState>,
    attachment_id: String,
) -> Result<ComposeAttachment, String> {
    let (filename, content_type, data) = state
        .store
        .get_attachment_data(&attachment_id)
        .await
        .map_err(map_err)?;
    Ok(ComposeAttachment {
        filename,
        content_type,
        data,
    })
}

fn downloads_dir() -> std::path::PathBuf {
    #[cfg(target_os = "windows")]
    if let Ok(profile) = std::env::var("USERPROFILE") {
        return std::path::PathBuf::from(profile).join("Downloads");
    }
    #[cfg(not(target_os = "windows"))]
    if let Ok(home) = std::env::var("HOME") {
        return std::path::PathBuf::from(home).join("Downloads");
    }
    std::env::temp_dir()
}

#[tauri::command]
pub async fn save_attachment(
    state: State<'_, AppState>,
    attachment_id: String,
) -> Result<String, String> {
    let (filename, _content_type, data) = state
        .store
        .get_attachment_data(&attachment_id)
        .await
        .map_err(map_err)?;

    let safe_name = std::path::Path::new(&filename)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty())
        .unwrap_or("attachment");

    let dir = downloads_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let original = std::path::Path::new(safe_name);
    let stem = original
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("attachment")
        .to_string();
    let ext = original
        .extension()
        .and_then(|n| n.to_str())
        .map(str::to_string);

    let mut path = dir.join(safe_name);
    let mut counter = 1u32;
    while path.exists() {
        let name = match &ext {
            Some(e) => format!("{stem} ({counter}).{e}"),
            None => format!("{stem} ({counter})"),
        };
        path = dir.join(name);
        counter += 1;
    }

    std::fs::write(&path, &data).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn list_thread_messages(
    state: State<'_, AppState>,
    thread_id: String,
) -> Result<Vec<MessageSummary>, String> {
    state
        .store
        .messages_in_thread(&thread_id)
        .await
        .map_err(map_err)
}

// ─── Accounts ────────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn list_accounts(state: State<'_, AppState>) -> Result<Vec<Account>, String> {
    state.store.list_accounts().await.map_err(map_err)
}

#[tauri::command]
pub async fn create_account(
    state: State<'_, AppState>,
    input: CreateAccountInput,
) -> Result<Account, String> {
    let acc = state.store.create_account(input).await.map_err(map_err)?;
    spawn_imap_watcher(state.store.clone(), state.bus.clone(), acc.clone());
    // Kick off a one-shot full history sync so all existing mail shows up.
    spawn_full_sync(state.store.clone(), state.bus.clone(), acc.clone());
    Ok(acc)
}

#[tauri::command]
pub async fn delete_account(state: State<'_, AppState>, account_id: String) -> Result<(), String> {
    state
        .store
        .delete_account(&account_id)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn sync_account(state: State<'_, AppState>, account_id: String) -> Result<usize, String> {
    let acc = state
        .store
        .get_account(&account_id)
        .await
        .map_err(map_err)?;
    sync_imap_account(&state.store, &state.bus, &acc)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn sync_full(state: State<'_, AppState>, account_id: String) -> Result<(), String> {
    let acc = state
        .store
        .get_account(&account_id)
        .await
        .map_err(map_err)?;
    spawn_full_sync(state.store.clone(), state.bus.clone(), acc);
    Ok(())
}

#[tauri::command]
pub async fn sync_all_full(state: State<'_, AppState>) -> Result<usize, String> {
    let accounts = state.store.list_accounts().await.map_err(map_err)?;
    let mut spawned = 0usize;
    for acc in accounts {
        if acc.kind == AccountKind::ImapSmtp {
            spawn_account_folders_sync(state.store.clone(), state.bus.clone(), acc);
            spawned += 1;
        }
    }
    Ok(spawned)
}

#[tauri::command]
pub async fn sync_folder(
    state: State<'_, AppState>,
    account_id: String,
    folder_id: String,
) -> Result<(), String> {
    let acc = state
        .store
        .get_account(&account_id)
        .await
        .map_err(map_err)?;
    spawn_folder_sync(state.store.clone(), state.bus.clone(), acc, folder_id);
    Ok(())
}

#[tauri::command]
pub async fn sync_account_folders(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<(), String> {
    let acc = state
        .store
        .get_account(&account_id)
        .await
        .map_err(map_err)?;
    spawn_account_folders_sync(state.store.clone(), state.bus.clone(), acc);
    Ok(())
}

// ─── Folders ─────────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn list_folders(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<Vec<Folder>, String> {
    state.store.list_folders(&account_id).await.map_err(map_err)
}

#[tauri::command]
pub async fn create_folder(
    state: State<'_, AppState>,
    account_id: String,
    name: String,
) -> Result<Folder, String> {
    let folder = state
        .store
        .create_custom_folder(&account_id, &name)
        .await
        .map_err(map_err)?;
    state.bus.publish(MailEvent::FolderUpdated {
        account_id,
        folder_id: folder.id.clone(),
    });
    Ok(folder)
}

#[tauri::command]
pub async fn rename_folder(
    state: State<'_, AppState>,
    account_id: String,
    folder_id: String,
    new_name: String,
) -> Result<(), String> {
    state
        .store
        .rename_folder(&folder_id, &new_name)
        .await
        .map_err(map_err)?;
    state.bus.publish(MailEvent::FolderUpdated {
        account_id,
        folder_id,
    });
    Ok(())
}

#[tauri::command]
pub async fn delete_folder(
    state: State<'_, AppState>,
    account_id: String,
    folder_id: String,
) -> Result<(), String> {
    state
        .store
        .delete_custom_folder(&folder_id)
        .await
        .map_err(map_err)?;
    state.bus.publish(MailEvent::FolderUpdated {
        account_id,
        folder_id,
    });
    Ok(())
}

// ─── Messages & Bulk Operations ──────────────────────────────────────────────

#[tauri::command]
pub async fn list_messages(
    state: State<'_, AppState>,
    account_id: String,
    folder_id: Option<String>,
    starred_only: bool,
    unread_only: bool,
    limit: Option<i64>,
    offset: Option<i64>,
) -> Result<Vec<MessageSummary>, String> {
    state
        .store
        .list_messages(
            &account_id,
            folder_id.as_deref(),
            starred_only,
            unread_only,
            limit.unwrap_or(100),
            offset.unwrap_or(0),
        )
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn search_messages(
    state: State<'_, AppState>,
    account_id: String,
    query: String,
) -> Result<Vec<MessageSummary>, String> {
    state
        .store
        .search_messages(&account_id, &query, 100)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn get_message(
    state: State<'_, AppState>,
    message_id: String,
) -> Result<MessageDetail, String> {
    state.store.get_message(&message_id).await.map_err(map_err)
}

#[tauri::command]
pub async fn set_messages_read(
    state: State<'_, AppState>,
    account_id: String,
    message_ids: Vec<String>,
    is_read: bool,
) -> Result<BulkMessageActionResult, String> {
    let updated_count = state
        .store
        .set_read_status(&message_ids, is_read)
        .await
        .map_err(map_err)?;
    state.bus.publish(MailEvent::MessagesUpdated {
        account_id: account_id.clone(),
        message_ids: message_ids.clone(),
        action: if is_read { "mark_read" } else { "mark_unread" }.into(),
    });

    // Best-effort: push the \Seen flag to the IMAP server in the background
    // so webmail / other clients reflect the change too.
    let store = state.store.clone();
    let account_id_bg = account_id.clone();
    let ids_bg = message_ids.clone();
    tauri::async_runtime::spawn(async move {
        if let Ok(account) = store.get_account(&account_id_bg).await {
            let _ = sync_message_flags(&store, &account, &ids_bg, "\\Seen", is_read).await;
        }
    });

    Ok(BulkMessageActionResult {
        updated_count,
        message_ids,
    })
}

#[tauri::command]
pub async fn mark_folder_all_read(
    state: State<'_, AppState>,
    account_id: String,
    folder_id: String,
) -> Result<usize, String> {
    let count = state
        .store
        .mark_folder_all_read(&folder_id)
        .await
        .map_err(map_err)?;
    state.bus.publish(MailEvent::FolderUpdated {
        account_id: account_id.clone(),
        folder_id: folder_id.clone(),
    });

    // Best-effort: push \Seen for every message in the folder to the server.
    let store = state.store.clone();
    let account_id_bg = account_id.clone();
    let folder_id_bg = folder_id.clone();
    tauri::async_runtime::spawn(async move {
        if let (Ok(account), Ok(ids)) = (
            store.get_account(&account_id_bg).await,
            store.message_ids_in_folder(&folder_id_bg).await,
        ) {
            let _ = sync_message_flags(&store, &account, &ids, "\\Seen", true).await;
        }
    });

    Ok(count)
}

#[tauri::command]
pub async fn set_messages_starred(
    state: State<'_, AppState>,
    account_id: String,
    message_ids: Vec<String>,
    is_starred: bool,
) -> Result<BulkMessageActionResult, String> {
    let updated_count = state
        .store
        .set_starred(&message_ids, is_starred)
        .await
        .map_err(map_err)?;
    state.bus.publish(MailEvent::MessagesUpdated {
        account_id: account_id.clone(),
        message_ids: message_ids.clone(),
        action: if is_starred { "star" } else { "unstar" }.into(),
    });

    let store = state.store.clone();
    let account_id_bg = account_id.clone();
    let ids_bg = message_ids.clone();
    tauri::async_runtime::spawn(async move {
        if let Ok(account) = store.get_account(&account_id_bg).await {
            let _ = sync_message_flags(&store, &account, &ids_bg, "\\Flagged", is_starred).await;
        }
    });

    Ok(BulkMessageActionResult {
        updated_count,
        message_ids,
    })
}

#[tauri::command]
pub async fn move_messages(
    state: State<'_, AppState>,
    account_id: String,
    message_ids: Vec<String>,
    target_folder_id: String,
) -> Result<BulkMessageActionResult, String> {
    let updated_count = state
        .store
        .move_messages(&message_ids, &target_folder_id)
        .await
        .map_err(map_err)?;
    state.bus.publish(MailEvent::MessagesUpdated {
        account_id,
        message_ids: message_ids.clone(),
        action: "move".into(),
    });
    Ok(BulkMessageActionResult {
        updated_count,
        message_ids,
    })
}

#[tauri::command]
pub async fn delete_messages(
    state: State<'_, AppState>,
    account_id: String,
    message_ids: Vec<String>,
) -> Result<BulkMessageActionResult, String> {
    let updated_count = state
        .store
        .delete_messages(&account_id, &message_ids)
        .await
        .map_err(map_err)?;
    state.bus.publish(MailEvent::MessagesUpdated {
        account_id,
        message_ids: message_ids.clone(),
        action: "delete".into(),
    });
    Ok(BulkMessageActionResult {
        updated_count,
        message_ids,
    })
}

// ─── Compose / Send / Draft ──────────────────────────────────────────────────

#[tauri::command]
pub async fn send_message(
    state: State<'_, AppState>,
    input: ComposeEmailInput,
) -> Result<MessageDetail, String> {
    send_email(&state.store, &state.bus, input)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn save_draft_message(
    state: State<'_, AppState>,
    input: ComposeEmailInput,
) -> Result<MessageDetail, String> {
    save_draft(&state.store, &state.bus, input)
        .await
        .map_err(map_err)
}

// ─── Rules ───────────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn list_rules(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<Vec<MailRule>, String> {
    state.store.list_rules(&account_id).await.map_err(map_err)
}

#[tauri::command]
pub async fn create_rule(
    state: State<'_, AppState>,
    input: CreateRuleInput,
) -> Result<MailRule, String> {
    state.store.create_rule(input).await.map_err(map_err)
}

#[tauri::command]
pub async fn toggle_rule(
    state: State<'_, AppState>,
    rule_id: String,
    enabled: bool,
) -> Result<(), String> {
    state
        .store
        .toggle_rule(&rule_id, enabled)
        .await
        .map_err(map_err)
}

#[tauri::command]
pub async fn delete_rule(state: State<'_, AppState>, rule_id: String) -> Result<(), String> {
    state.store.delete_rule(&rule_id).await.map_err(map_err)
}

#[tauri::command]
pub async fn run_rules_on_folder(
    state: State<'_, AppState>,
    account_id: String,
    folder_id: String,
) -> Result<usize, String> {
    let rules = state.store.list_rules(&account_id).await.map_err(map_err)?;
    let summaries = state
        .store
        .list_messages(&account_id, Some(&folder_id), false, false, 500, 0)
        .await
        .map_err(map_err)?;

    let mut matched = 0usize;
    for s in summaries {
        let detail = state.store.get_message(&s.id).await.map_err(map_err)?;
        let report = apply_rules_to_message(&state.store, &rules, &detail)
            .await
            .map_err(map_err)?;
        if !report.matched_rule_ids.is_empty() {
            matched += 1;
        }
    }

    state.bus.publish(MailEvent::FolderUpdated {
        account_id,
        folder_id,
    });
    Ok(matched)
}

// ─── Demo & Phase 2 Agentic Harness Hooks ────────────────────────────────────

#[tauri::command]
pub async fn simulate_incoming(
    state: State<'_, AppState>,
    account_id: String,
    from_name: Option<String>,
    from_addr: Option<String>,
    subject: Option<String>,
    body_text: Option<String>,
) -> Result<MessageDetail, String> {
    simulate_incoming_email(
        &state.store,
        &state.bus,
        &account_id,
        from_name,
        from_addr,
        subject,
        body_text,
    )
    .await
    .map_err(map_err)
}

#[tauri::command]
pub async fn get_agent_config(state: State<'_, AppState>) -> Result<SystemPromptConfig, String> {
    let guard = state.agent_registry.read().await;
    Ok(guard.config.clone())
}

#[tauri::command]
pub async fn update_agent_config(
    state: State<'_, AppState>,
    config: SystemPromptConfig,
) -> Result<SystemPromptConfig, String> {
    crate::agent::save_agent_config(&state.agent.data_dir, &config)?;
    let mut guard = state.agent_registry.write().await;
    guard.config = config.clone();
    drop(guard);
    *state.agent.permission_policy.write().await = config.permission_policy.clone();
    Ok(config)
}
