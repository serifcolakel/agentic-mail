use std::collections::{HashMap, HashSet};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use chrono::Utc;
use futures_util::StreamExt;
use mail_core::{
    is_likely_spam, Account, AccountKind, Folder, FolderRole, MailError, MailResult, MailRule,
    MailStore, NewAttachmentRecord, NewMessageRecord,
};
use mail_parser::{MessageParser, MimeHeaders};
use mail_rules::apply_rules_to_message;
use mail_ws::{EventBus, MailEvent};
use rustls_pki_types::ServerName;
use tokio::net::TcpStream;
use tokio::sync::Mutex as AsyncMutex;
use tokio_rustls::client::TlsStream;
use tokio_rustls::{rustls, TlsConnector};
use tracing::{info, warn};
use uuid::Uuid;

const BACKFILL_LIMIT: u32 = 200;

/// One sync at a time per account. The startup full sync, background watcher
/// and manual "Sync now" all funnel through the same lock so they never open
/// competing IMAP connections or race on the UID watermark.
static ACCOUNT_SYNC_LOCKS: OnceLock<AsyncMutex<HashMap<String, Arc<AsyncMutex<()>>>>> =
    OnceLock::new();

async fn account_sync_lock(account_id: &str) -> Arc<AsyncMutex<()>> {
    let map = ACCOUNT_SYNC_LOCKS.get_or_init(|| AsyncMutex::new(HashMap::new()));
    let mut guard = map.lock().await;
    guard
        .entry(account_id.to_string())
        .or_insert_with(|| Arc::new(AsyncMutex::new(())))
        .clone()
}

fn clean_msg_id(s: &str) -> String {
    s.trim()
        .trim_start_matches('<')
        .trim_end_matches('>')
        .to_string()
}

/// Installs the ring crypto provider as the process-wide rustls default.
pub fn install_crypto_provider() {
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let _ = rustls::crypto::CryptoProvider::install_default(provider);
}

fn build_tls_connector() -> TlsConnector {
    let mut root_store = rustls::RootCertStore::empty();
    root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .expect("valid TLS protocol versions")
        .with_root_certificates(root_store)
        .with_no_client_auth();
    TlsConnector::from(Arc::new(config))
}

async fn connect_imap(account: &Account) -> MailResult<async_imap::Session<TlsStream<TcpStream>>> {
    let host = account
        .imap_host
        .as_deref()
        .ok_or_else(|| MailError::Sync("IMAP host not configured".into()))?;
    let port = account.imap_port.unwrap_or(993);
    let username = account
        .username
        .as_deref()
        .unwrap_or(account.email.as_str());
    let password = account
        .password
        .as_deref()
        .ok_or_else(|| MailError::Sync("IMAP password not configured".into()))?;

    let tcp = TcpStream::connect((host, port))
        .await
        .map_err(|e| MailError::Sync(format!("IMAP TCP connect failed: {e}")))?;

    let server_name = ServerName::try_from(host.to_string())
        .map_err(|e| MailError::Sync(format!("Invalid IMAP server name '{host}': {e}")))?;
    let tls_stream = build_tls_connector()
        .connect(server_name, tcp)
        .await
        .map_err(|e| MailError::Sync(format!("IMAP TLS handshake failed: {e}")))?;

    let client = async_imap::Client::new(tls_stream);
    let session = client
        .login(username, password)
        .await
        .map_err(|(e, _)| MailError::Sync(format!("IMAP login failed: {e}")))?;

    Ok(session)
}

/// Parses a fetched IMAP message and stores it. Spam routing only applies to
/// INBOX (when `spam_folder_id` is provided). Returns true if inserted.
#[allow(clippy::too_many_arguments)]
async fn store_fetched_message(
    store: &MailStore,
    bus: &EventBus,
    account: &Account,
    target_folder_id: &str,
    spam_folder_id: Option<&str>,
    rules: &[MailRule],
    parser: &MessageParser,
    fetch: async_imap::types::Fetch,
    announce: bool,
) -> MailResult<bool> {
    let uid = fetch.uid.map(i64::from);
    // Respect the server's read/starred flags so unread counts and filters are
    // accurate instead of treating every fetched message as unread.
    let mut is_seen = false;
    let mut is_flagged = false;
    for flag in fetch.flags() {
        match flag {
            async_imap::types::Flag::Seen => is_seen = true,
            async_imap::types::Flag::Flagged => is_flagged = true,
            _ => {}
        }
    }
    let raw_bytes = match fetch.body() {
        Some(b) => b,
        None => return Ok(false),
    };

    let parsed = match parser.parse(raw_bytes) {
        Some(p) => p,
        None => return Ok(false),
    };

    let from_addr = parsed
        .from()
        .and_then(|a| a.first())
        .and_then(|a| a.address())
        .unwrap_or("unknown@unknown")
        .to_string();
    let from_name = parsed
        .from()
        .and_then(|a| a.first())
        .and_then(|a| a.name())
        .unwrap_or(&from_addr)
        .to_string();

    let to_addrs = parsed
        .to()
        .map(|list| {
            list.iter()
                .filter_map(|a| a.address().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();

    let cc_addrs = parsed
        .cc()
        .map(|list| {
            list.iter()
                .filter_map(|a| a.address().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();

    let subject = parsed.subject().unwrap_or("(No Subject)").to_string();
    let body_text = parsed
        .body_text(0)
        .map(|c| c.to_string())
        .unwrap_or_default();
    let body_html = parsed.body_html(0).map(|c| c.to_string());
    let date_ts = parsed
        .date()
        .map(|d| d.to_timestamp())
        .unwrap_or_else(|| Utc::now().timestamp());
    let message_id_header = parsed.message_id().map(|s| format!("<{s}>"));
    let in_reply_to = parsed.in_reply_to().as_text().map(|s| s.to_string());

    if let Some(header) = message_id_header.as_deref() {
        if !header.is_empty()
            && store
                .find_message_by_header(&account.id, header)
                .await?
                .is_some()
        {
            // Advance the UID watermark so incremental sync stops re-fetching
            // this message on every poll.
            if let Some(u) = uid {
                let _ = store.set_uid_by_header(&account.id, header, u).await;
            }
            return Ok(false);
        }
    }

    let attachments = parsed
        .attachments()
        .map(|att| {
            let bytes = att.contents().to_vec();
            let size_bytes = bytes.len() as i64;
            NewAttachmentRecord {
                filename: att.attachment_name().unwrap_or("attachment").to_string(),
                content_type: att
                    .content_type()
                    .map(|ct| ct.ctype().to_string())
                    .unwrap_or_else(|| "application/octet-stream".into()),
                size_bytes,
                data: bytes,
            }
        })
        .collect();

    let msg_id = Uuid::new_v4().to_string();
    let spam = spam_folder_id
        .map(|_| {
            // Replies belong to an existing conversation; never treat them as
            // spam (prevents own/thread mail from being misfiled).
            in_reply_to.is_none()
                && is_likely_spam(
                    &account.email,
                    &from_addr,
                    &subject,
                    &body_text,
                    body_html.as_deref(),
                )
        })
        .unwrap_or(false);
    let destination_folder_id = if spam {
        spam_folder_id.unwrap_or(target_folder_id).to_string()
    } else {
        target_folder_id.to_string()
    };
    let record = NewMessageRecord {
        id: msg_id.clone(),
        account_id: account.id.clone(),
        folder_id: destination_folder_id,
        thread_id: in_reply_to
            .as_deref()
            .map(clean_msg_id)
            .or_else(|| message_id_header.as_deref().map(clean_msg_id))
            .unwrap_or_else(|| msg_id.clone()),
        uid,
        message_id_header,
        in_reply_to,
        from_name,
        from_addr: from_addr.clone(),
        to_addrs,
        cc_addrs,
        subject: subject.clone(),
        body_text,
        body_html,
        date_ts,
        is_read: is_seen,
        is_starred: is_flagged,
        labels: if spam {
            vec!["junk".to_string()]
        } else {
            vec![]
        },
        attachments,
    };

    if let Ok(detail) = store.insert_message(record).await {
        let report = apply_rules_to_message(store, rules, &detail).await?;
        if announce {
            bus.publish(MailEvent::NewMessage {
                account_id: account.id.clone(),
                folder_id: report
                    .moved_to_folder
                    .unwrap_or_else(|| detail.folder_id.clone()),
                message_id: detail.id.clone(),
                subject,
                from_addr,
            });
        }
        return Ok(true);
    }

    Ok(false)
}

/// Core sync of a single folder (incremental + backfill, or full UID diff).
async fn sync_folder_core(
    store: &MailStore,
    bus: &EventBus,
    account: &Account,
    folder: &Folder,
    spam_folder: Option<&Folder>,
    full: bool,
) -> MailResult<usize> {
    let lock = account_sync_lock(&account.id).await;
    let _sync_guard = lock.lock().await;

    bus.publish(MailEvent::SyncStatus {
        account_id: account.id.clone(),
        status: "syncing".into(),
        detail: Some(format!("Connecting for {}…", folder.name)),
    });

    let mut session = match connect_imap(account).await {
        Ok(s) => s,
        Err(e) => {
            bus.publish(MailEvent::SyncStatus {
                account_id: account.id.clone(),
                status: "error".into(),
                detail: Some(e.to_string()),
            });
            return Err(e);
        }
    };

    let mailbox = match session.select(&folder.remote_name).await {
        Ok(m) => m,
        Err(_) => {
            let _ = session.logout().await;
            // Unsupported/unmapped folder names are common (e.g. Gmail labels);
            // skip quietly instead of leaving the sync indicator spinning.
            bus.publish(MailEvent::SyncStatus {
                account_id: account.id.clone(),
                status: "idle".into(),
                detail: Some(format!("Skipped '{}' (not available)", folder.name)),
            });
            return Ok(0);
        }
    };

    let total = mailbox.exists;
    let rules = store.list_rules(&account.id).await?;
    let parser = MessageParser::default();
    let is_inbox = folder.role == FolderRole::Inbox;
    let spam_id = if is_inbox {
        spam_folder.map(|f| f.id.as_str())
    } else {
        None
    };

    if total == 0 {
        let _ = session.logout().await;
        bus.publish(MailEvent::SyncStatus {
            account_id: account.id.clone(),
            status: "idle".into(),
            detail: Some(format!("{} is empty", folder.name)),
        });
        return Ok(0);
    }

    let mut inserted = 0usize;

    if full {
        let server_uids: HashSet<u32> = session
            .uid_search("ALL")
            .await
            .map_err(|e| MailError::Sync(format!("IMAP UID SEARCH failed: {e}")))?;
        let local_uids: HashSet<i64> = if is_inbox {
            store.uids_for_account(&account.id).await?
        } else {
            store.uids_for_folder(&folder.id).await?
        }
        .into_iter()
        .collect();
        let mut missing: Vec<u32> = server_uids
            .into_iter()
            .filter(|uid| !local_uids.contains(&(*uid as i64)))
            .collect();
        missing.sort_unstable_by(|a, b| b.cmp(a));

        let total_missing = missing.len();
        info!(
            "Full sync '{}': {total_missing} missing messages",
            folder.name
        );
        for (idx, chunk) in missing.chunks(100).enumerate() {
            let set = chunk
                .iter()
                .map(|u| u.to_string())
                .collect::<Vec<_>>()
                .join(",");
            let mut stream = match session.uid_fetch(&set, "(UID FLAGS BODY.PEEK[])").await {
                Ok(s) => s,
                Err(e) => {
                    warn!("IMAP uid fetch failed: {e}");
                    continue;
                }
            };
            let mut fetches = Vec::new();
            while let Some(item_res) = stream.next().await {
                match item_res {
                    Ok(f) => fetches.push(f),
                    Err(e) => warn!("IMAP fetch item error: {e}"),
                }
            }
            for fetch in fetches {
                if store_fetched_message(
                    store, bus, account, &folder.id, spam_id, &rules, &parser, fetch, false,
                )
                .await?
                {
                    inserted += 1;
                }
            }
            let done = ((idx + 1) * 100).min(total_missing);
            bus.publish(MailEvent::FolderUpdated {
                account_id: account.id.clone(),
                folder_id: folder.id.clone(),
            });
            bus.publish(MailEvent::SyncStatus {
                account_id: account.id.clone(),
                status: "syncing".into(),
                detail: Some(format!("{}: {done}/{total_missing}", folder.name)),
            });
        }
    } else {
        let last_uid = if is_inbox {
            store.max_uid_for_account(&account.id).await?
        } else {
            store.max_uid_for_folder(&folder.id).await?
        };
        // Backfill only once. Using the message count here caused folders with
        // rules/deleted mail (or deduped headers) to re-download the last 200
        // bodies on every poll forever.
        let need_backfill = last_uid.is_none();

        let mut fetches = Vec::new();
        if need_backfill {
            let start = total.saturating_sub(BACKFILL_LIMIT - 1).max(1);
            let range = format!("{start}:{total}");
            info!("Backfill '{}': sequence range {range}", folder.name);
            let mut stream = session
                .fetch(&range, "(UID FLAGS BODY.PEEK[])")
                .await
                .map_err(|e| MailError::Sync(format!("IMAP fetch failed: {e}")))?;
            while let Some(item_res) = stream.next().await {
                match item_res {
                    Ok(f) => fetches.push(f),
                    Err(e) => warn!("IMAP fetch item error: {e}"),
                }
            }
        } else {
            let uid = last_uid.unwrap_or(0);
            // `UID FETCH n:*` returns the highest UID even when n is past the
            // end of the mailbox, re-downloading the last mail on every tick.
            // Search first and filter strictly greater than our watermark.
            let search = format!("UID {}:*", uid.saturating_add(1));
            let mut new_uids: Vec<u32> = session
                .uid_search(&search)
                .await
                .map_err(|e| MailError::Sync(format!("IMAP UID SEARCH failed: {e}")))?
                .into_iter()
                .filter(|u| i64::from(*u) > uid)
                .collect();
            new_uids.sort_unstable();
            if new_uids.is_empty() {
                info!("Incremental '{}': no new mail", folder.name);
            } else {
                let set = new_uids
                    .iter()
                    .map(|u| u.to_string())
                    .collect::<Vec<_>>()
                    .join(",");
                info!("Incremental '{}': fetching UIDs {set}", folder.name);
                let mut stream = session
                    .uid_fetch(&set, "(UID FLAGS BODY.PEEK[])")
                    .await
                    .map_err(|e| MailError::Sync(format!("IMAP uid fetch failed: {e}")))?;
                while let Some(item_res) = stream.next().await {
                    match item_res {
                        Ok(f) => fetches.push(f),
                        Err(e) => warn!("IMAP fetch item error: {e}"),
                    }
                }
            }
        }

        for fetch in fetches {
            if store_fetched_message(
                store,
                bus,
                account,
                &folder.id,
                spam_id,
                &rules,
                &parser,
                fetch,
                !need_backfill,
            )
            .await?
            {
                inserted += 1;
            }
        }

        if need_backfill && inserted > 0 {
            bus.publish(MailEvent::FolderUpdated {
                account_id: account.id.clone(),
                folder_id: folder.id.clone(),
            });
        }
    }

    let _ = session.logout().await;

    bus.publish(MailEvent::SyncStatus {
        account_id: account.id.clone(),
        status: "idle".into(),
        detail: Some(format!("{} synced ({inserted} new)", folder.name)),
    });

    Ok(inserted)
}

/// Incremental sync of INBOX for the background watcher / "Sync now".
pub async fn sync_imap_account(
    store: &MailStore,
    bus: &EventBus,
    account: &Account,
) -> MailResult<usize> {
    if account.kind == AccountKind::Demo {
        bus.publish(MailEvent::SyncStatus {
            account_id: account.id.clone(),
            status: "idle".into(),
            detail: Some("Demo account synced".into()),
        });
        return Ok(0);
    }

    let inbox = store
        .get_folder_by_role(&account.id, FolderRole::Inbox)
        .await?;
    let spam = store
        .get_folder_by_role(&account.id, FolderRole::Spam)
        .await
        .ok();
    sync_folder_core(store, bus, account, &inbox, spam.as_ref(), false).await
}

/// Full history sync of INBOX.
pub async fn sync_imap_full(
    store: &MailStore,
    bus: &EventBus,
    account: &Account,
) -> MailResult<usize> {
    if account.kind != AccountKind::ImapSmtp {
        return Ok(0);
    }
    let inbox = store
        .get_folder_by_role(&account.id, FolderRole::Inbox)
        .await?;
    let spam = store
        .get_folder_by_role(&account.id, FolderRole::Spam)
        .await
        .ok();
    sync_folder_core(store, bus, account, &inbox, spam.as_ref(), true).await
}

/// Incremental sync of a specific folder.
pub async fn sync_folder_by_id(
    store: &MailStore,
    bus: &EventBus,
    account: &Account,
    folder_id: &str,
) -> MailResult<usize> {
    if account.kind != AccountKind::ImapSmtp {
        return Ok(0);
    }
    let folder = store.get_folder(&account.id, folder_id).await?;
    let spam = if folder.role == FolderRole::Inbox {
        store
            .get_folder_by_role(&account.id, FolderRole::Spam)
            .await
            .ok()
    } else {
        None
    };
    sync_folder_core(store, bus, account, &folder, spam.as_ref(), false).await
}

/// Incremental sync of every folder in an account.
pub async fn sync_account_folders(
    store: &MailStore,
    bus: &EventBus,
    account: &Account,
) -> MailResult<usize> {
    if account.kind != AccountKind::ImapSmtp {
        return Ok(0);
    }
    let folders = store.list_folders(&account.id).await?;
    let spam = store
        .get_folder_by_role(&account.id, FolderRole::Spam)
        .await
        .ok();
    let mut total = 0usize;
    for folder in folders {
        let spam_ref = if folder.role == FolderRole::Inbox {
            spam.as_ref()
        } else {
            None
        };
        match sync_folder_core(store, bus, account, &folder, spam_ref, false).await {
            Ok(n) => total += n,
            Err(e) => warn!("Folder sync '{}' failed: {e}", folder.name),
        }
    }
    Ok(total)
}

/// Pushes a flag change (\Seen / \Flagged) for the given messages to the IMAP
/// server so the state also updates in webmail/other clients.
pub async fn sync_message_flags(
    store: &MailStore,
    account: &Account,
    message_ids: &[String],
    flag: &str,
    enable: bool,
) -> MailResult<usize> {
    if account.kind != AccountKind::ImapSmtp || message_ids.is_empty() {
        return Ok(0);
    }

    let refs = store.imap_refs_for_messages(message_ids).await?;
    if refs.is_empty() {
        return Ok(0);
    }

    let mut by_folder: HashMap<String, Vec<i64>> = HashMap::new();
    for (folder, uid) in refs {
        if uid > 0 {
            by_folder.entry(folder).or_default().push(uid);
        }
    }
    if by_folder.is_empty() {
        return Ok(0);
    }

    let mut session = connect_imap(account).await?;
    let mut updated = 0usize;
    for (folder, uids) in by_folder {
        if let Err(e) = session.select(&folder).await {
            warn!("IMAP select {folder} for flag sync failed: {e}");
            continue;
        }
        let set = uids
            .iter()
            .map(|u| u.to_string())
            .collect::<Vec<_>>()
            .join(",");
        let query = if enable {
            format!("+FLAGS.SILENT ({flag})")
        } else {
            format!("-FLAGS.SILENT ({flag})")
        };
        match session.uid_store(&set, &query).await {
            Ok(mut stream) => {
                while let Some(_item) = stream.next().await {}
                updated += uids.len();
            }
            Err(e) => warn!("IMAP UID STORE {folder} [{set}] failed: {e}"),
        }
    }
    let _ = session.logout().await;
    Ok(updated)
}

/// Spawns a lightweight background IMAP poller/watcher for an IMAP account.
pub fn spawn_imap_watcher(store: MailStore, bus: EventBus, account: Account) {
    if account.kind != AccountKind::ImapSmtp {
        return;
    }
    tokio::spawn(async move {
        info!("Starting background IMAP watcher for {}", account.email);
        loop {
            if let Err(e) = sync_imap_account(&store, &bus, &account).await {
                warn!("IMAP sync tick error for {}: {e}", account.email);
            }
            tokio::time::sleep(Duration::from_secs(20)).await;
        }
    });
}

/// Spawns a one-shot full history sync for an account's INBOX.
pub fn spawn_full_sync(store: MailStore, bus: EventBus, account: Account) {
    if account.kind != AccountKind::ImapSmtp {
        return;
    }
    tokio::spawn(async move {
        if let Err(e) = sync_imap_full(&store, &bus, &account).await {
            warn!("Full IMAP sync failed for {}: {e}", account.email);
            bus.publish(MailEvent::SyncStatus {
                account_id: account.id.clone(),
                status: "error".into(),
                detail: Some(e.to_string()),
            });
        }
    });
}

/// Spawns a one-shot sync of a specific folder.
pub fn spawn_folder_sync(store: MailStore, bus: EventBus, account: Account, folder_id: String) {
    if account.kind != AccountKind::ImapSmtp {
        return;
    }
    tokio::spawn(async move {
        if let Err(e) = sync_folder_by_id(&store, &bus, &account, &folder_id).await {
            warn!("Folder sync failed for {}: {e}", account.email);
            bus.publish(MailEvent::SyncStatus {
                account_id: account.id.clone(),
                status: "error".into(),
                detail: Some(e.to_string()),
            });
        }
    });
}

/// Spawns a one-shot sync of all folders for an account.
pub fn spawn_account_folders_sync(store: MailStore, bus: EventBus, account: Account) {
    if account.kind != AccountKind::ImapSmtp {
        return;
    }
    tokio::spawn(async move {
        if let Err(e) = sync_account_folders(&store, &bus, &account).await {
            warn!("Account folders sync failed for {}: {e}", account.email);
        }
    });
}
