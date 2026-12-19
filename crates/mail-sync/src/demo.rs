use chrono::Utc;
use mail_core::{
    is_likely_spam, AccountKind, CreateAccountInput, CreateRuleInput, FolderRole, MailResult,
    MailStore, MessageDetail, NewAttachmentRecord, NewMessageRecord, RuleAction, RuleCondition,
    RuleField, RuleMatchMode, RuleOperator,
};
use mail_rules::apply_rules_to_message;
use mail_ws::{EventBus, MailEvent};
use uuid::Uuid;

pub async fn seed_demo_account_if_empty(store: &MailStore) -> MailResult<Option<String>> {
    let existing = store.list_accounts().await?;
    if !existing.is_empty() {
        return Ok(None);
    }

    let account = store
        .create_account(CreateAccountInput {
            name: "Velox Demo".into(),
            email: "alex@veloxmail.dev".into(),
            kind: AccountKind::Demo,
            imap_host: None,
            imap_port: None,
            smtp_host: None,
            smtp_port: None,
            username: None,
            password: None,
            use_tls: true,
        })
        .await?;

    let inbox = store
        .get_folder_by_role(&account.id, FolderRole::Inbox)
        .await?;
    let sent = store
        .get_folder_by_role(&account.id, FolderRole::Sent)
        .await?;
    let archive = store
        .get_folder_by_role(&account.id, FolderRole::Archive)
        .await?;
    let drafts = store
        .get_folder_by_role(&account.id, FolderRole::Drafts)
        .await?;

    let now = Utc::now().timestamp();

    let samples = vec![
        NewMessageRecord {
            id: Uuid::new_v4().to_string(),
            account_id: account.id.clone(),
            folder_id: inbox.id.clone(),
            thread_id: "thread-welcome".into(),
            uid: Some(1),
            message_id_header: Some("<welcome@veloxmail.dev>".into()),
            in_reply_to: None,
            from_name: "VeloxMail Team".into(),
            from_addr: "team@veloxmail.dev".into(),
            to_addrs: vec!["alex@veloxmail.dev".into()],
            cc_addrs: vec![],
            subject: "Welcome to VeloxMail — Ultra-Low RAM Rust Mail Client".into(),
            body_text: "Hi Alex,\n\nVeloxMail is running on a native Rust core with SQLite FTS5, real-time WebSocket event streaming, and a modular rules engine.\n\nTry:\n- Multi-selecting messages for bulk read/unread/move/delete\n- Creating folder rules\n- Clicking 'Simulate Incoming' to test real-time WebSocket + Rules\n- Connecting your own IMAP/SMTP account in Accounts.".into(),
            body_html: Some("<div style=\"font-family: -apple-system, sans-serif; line-height: 1.6;\"><h2>Welcome to VeloxMail</h2><p>VeloxMail is running on a <strong>native Rust core</strong> with SQLite FTS5, real-time WebSocket event streaming, and a modular rules engine.</p><ul><li>Multi-select messages for bulk read/unread/move/delete</li><li>Create custom folder &amp; auto-triage rules</li><li>Click <b>Simulate Incoming</b> to test real-time WebSocket + Rules</li><li>Phase 2 ready: <code>mail-agent-api</code> harness hooks for AI auto-reply</li></ul></div>".into()),
            date_ts: now - 120,
            is_read: false,
            is_starred: true,
            labels: vec!["important".into()],
            attachments: vec![],
        },
        NewMessageRecord {
            id: Uuid::new_v4().to_string(),
            account_id: account.id.clone(),
            folder_id: inbox.id.clone(),
            thread_id: "thread-rust-perf".into(),
            uid: Some(2),
            message_id_header: Some("<perf-42@acme.io>".into()),
            in_reply_to: None,
            from_name: "Maya Lin".into(),
            from_addr: "maya@acme.io".into(),
            to_addrs: vec!["alex@veloxmail.dev".into()],
            cc_addrs: vec!["eng@acme.io".into()],
            subject: "Re: Memory footprint benchmark results".into(),
            body_text: "Hey Alex,\n\nWe benchmarked the new Rust + Tauri build vs our old Electron client:\n- Idle RAM: ~38 MB vs 1.4 GB\n- Cold start: 180 ms\n- FTS5 search over 50k emails: < 4 ms\n\nAttached the CSV report.".into(),
            body_html: None,
            date_ts: now - 3600,
            is_read: false,
            is_starred: false,
            labels: vec!["engineering".into()],
            attachments: vec![NewAttachmentRecord {
                filename: "ram-benchmark.csv".into(),
                content_type: "text/csv".into(),
                size_bytes: 64,
                data: b"client,idle_mb,cold_start_ms\nVeloxMail,38,180\nLegacy,1420,3400\n".to_vec(),
            }],
        },
        NewMessageRecord {
            id: Uuid::new_v4().to_string(),
            account_id: account.id.clone(),
            folder_id: inbox.id.clone(),
            thread_id: "thread-github".into(),
            uid: Some(3),
            message_id_header: Some("<pr-108@github.com>".into()),
            in_reply_to: None,
            from_name: "GitHub".into(),
            from_addr: "notifications@github.com".into(),
            to_addrs: vec!["alex@veloxmail.dev".into()],
            cc_addrs: vec![],
            subject: "[veloxmail/core] PR #108: Add WebSocket EventBus & IMAP IDLE".into(),
            body_text: "ci-bot approved this pull request.\n\nAll 42 unit and integration tests passed.".into(),
            body_html: None,
            date_ts: now - 7200,
            is_read: true,
            is_starred: false,
            labels: vec!["github".into()],
            attachments: vec![],
        },
        NewMessageRecord {
            id: Uuid::new_v4().to_string(),
            account_id: account.id.clone(),
            folder_id: sent.id.clone(),
            thread_id: "thread-rust-perf".into(),
            uid: Some(4),
            message_id_header: Some("<sent-1@veloxmail.dev>".into()),
            in_reply_to: None,
            from_name: "Velox Demo".into(),
            from_addr: "alex@veloxmail.dev".into(),
            to_addrs: vec!["maya@acme.io".into()],
            cc_addrs: vec![],
            subject: "Memory footprint benchmark results".into(),
            body_text: "Hi Maya, can you share the latest idle RAM numbers from the macOS build?".into(),
            body_html: None,
            date_ts: now - 5400,
            is_read: true,
            is_starred: false,
            labels: vec![],
            attachments: vec![],
        },
        NewMessageRecord {
            id: Uuid::new_v4().to_string(),
            account_id: account.id.clone(),
            folder_id: drafts.id.clone(),
            thread_id: "thread-phase2".into(),
            uid: Some(5),
            message_id_header: None,
            in_reply_to: None,
            from_name: "Velox Demo".into(),
            from_addr: "alex@veloxmail.dev".into(),
            to_addrs: vec!["ai-team@veloxmail.dev".into()],
            cc_addrs: vec![],
            subject: "Phase 2: Agentic Auto-Reply Harness Spec".into(),
            body_text: "Drafting the skill & tool definitions for automatic replies...".into(),
            body_html: None,
            date_ts: now - 10800,
            is_read: true,
            is_starred: false,
            labels: vec!["ai".into()],
            attachments: vec![],
        },
    ];

    for rec in samples {
        store.insert_message(rec).await?;
    }

    // Seed two practical rules
    store
        .create_rule(CreateRuleInput {
            account_id: account.id.clone(),
            name: "Auto-Archive Invoices & Receipts".into(),
            enabled: true,
            priority: 1,
            match_mode: RuleMatchMode::Any,
            conditions: vec![
                RuleCondition {
                    field: RuleField::Subject,
                    operator: RuleOperator::Contains,
                    value: "receipt".into(),
                },
                RuleCondition {
                    field: RuleField::Subject,
                    operator: RuleOperator::Contains,
                    value: "invoice".into(),
                },
            ],
            actions: vec![
                RuleAction::MoveToFolder {
                    folder_id: archive.id.clone(),
                },
                RuleAction::ApplyLabel {
                    label: "finance".into(),
                },
            ],
        })
        .await?;

    store
        .create_rule(CreateRuleInput {
            account_id: account.id.clone(),
            name: "Tag GitHub Notifications".into(),
            enabled: true,
            priority: 2,
            match_mode: RuleMatchMode::All,
            conditions: vec![RuleCondition {
                field: RuleField::From,
                operator: RuleOperator::Contains,
                value: "github.com".into(),
            }],
            actions: vec![RuleAction::ApplyLabel {
                label: "github".into(),
            }],
        })
        .await?;

    Ok(Some(account.id))
}

pub async fn simulate_incoming_email(
    store: &MailStore,
    bus: &EventBus,
    account_id: &str,
    from_name: Option<String>,
    from_addr: Option<String>,
    subject: Option<String>,
    body_text: Option<String>,
) -> MailResult<MessageDetail> {
    let account = store.get_account(account_id).await?;
    let inbox = store
        .get_folder_by_role(&account.id, FolderRole::Inbox)
        .await?;
    let spam_folder = store
        .get_folder_by_role(&account.id, FolderRole::Spam)
        .await?;

    let id = Uuid::new_v4().to_string();
    let from_name = from_name.unwrap_or_else(|| "Cloud Billing".into());
    let from_addr = from_addr.unwrap_or_else(|| "billing@cloud.example.com".into());
    let subject = subject.unwrap_or_else(|| {
        format!(
            "Invoice & Receipt #{} for Velox Infrastructure",
            Utc::now().timestamp() % 10000
        )
    });
    let body_text = body_text.unwrap_or_else(|| {
        "Hello,\n\nYour monthly cloud invoice & receipt is attached. Total: $12.00.\n\nBest,\nCloud Billing"
            .into()
    });

    let spam = is_likely_spam(&account.email, &from_addr, &subject, &body_text, None);

    let inserted = store
        .insert_message(NewMessageRecord {
            id: id.clone(),
            account_id: account.id.clone(),
            folder_id: if spam {
                spam_folder.id.clone()
            } else {
                inbox.id.clone()
            },
            thread_id: format!("thread-{}", Uuid::new_v4()),
            uid: None,
            message_id_header: Some(format!("<{id}@veloxmail.dev>")),
            in_reply_to: None,
            from_name,
            from_addr: from_addr.clone(),
            to_addrs: vec![account.email.clone()],
            cc_addrs: vec![],
            subject: subject.clone(),
            body_text,
            body_html: None,
            date_ts: Utc::now().timestamp(),
            is_read: false,
            is_starred: false,
            labels: if spam {
                vec!["junk".to_string()]
            } else {
                vec![]
            },
            attachments: vec![],
        })
        .await?;

    // Run rules engine automatically
    let rules = store.list_rules(&account.id).await?;
    let report = apply_rules_to_message(store, &rules, &inserted).await?;

    let final_msg = store.get_message(&inserted.id).await?;

    bus.publish(MailEvent::NewMessage {
        account_id: account.id.clone(),
        folder_id: final_msg.folder_id.clone(),
        message_id: final_msg.id.clone(),
        subject: final_msg.subject.clone(),
        from_addr: final_msg.from_addr.clone(),
    });

    if !report.matched_rule_ids.is_empty() {
        bus.publish(MailEvent::RuleExecuted {
            account_id: account.id.clone(),
            rule_ids: report.matched_rule_ids,
            message_id: final_msg.id.clone(),
        });
    }

    Ok(final_msg)
}
