use chrono::Utc;
use lettre::message::{header, Mailbox, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use mail_core::{
    AccountKind, ComposeEmailInput, FolderRole, MailError, MailResult, MailStore, MessageDetail,
    NewAttachmentRecord, NewMessageRecord,
};
use mail_ws::{EventBus, MailEvent};
use uuid::Uuid;

pub async fn send_email(
    store: &MailStore,
    bus: &EventBus,
    input: ComposeEmailInput,
) -> MailResult<MessageDetail> {
    let account = store.get_account(&input.account_id).await?;
    if input.to_addrs.is_empty() {
        return Err(MailError::Validation(
            "At least one recipient (To) is required".into(),
        ));
    }

    let message_id_header = format!("<{}@veloxmail.local>", Uuid::new_v4());

    if account.kind == AccountKind::ImapSmtp {
        let smtp_host = account
            .smtp_host
            .as_deref()
            .ok_or_else(|| MailError::Send("SMTP host is not configured".into()))?;
        let smtp_port = account.smtp_port.unwrap_or(587);
        let username = account
            .username
            .as_deref()
            .unwrap_or(account.email.as_str());
        let password = account
            .password
            .as_deref()
            .ok_or_else(|| MailError::Send("SMTP password is not configured".into()))?;

        let from_mailbox: Mailbox = format!("{} <{}>", account.name, account.email)
            .parse()
            .map_err(|e| MailError::Send(format!("Invalid From address: {e}")))?;

        let mut builder = Message::builder()
            .from(from_mailbox)
            .subject(&input.subject)
            .message_id(Some(message_id_header.clone()));

        if let Some(ref reply_to) = input.in_reply_to {
            builder = builder.in_reply_to(reply_to.clone());
        }

        for to in &input.to_addrs {
            let mbox: Mailbox = to
                .parse()
                .map_err(|e| MailError::Send(format!("Invalid To address '{to}': {e}")))?;
            builder = builder.to(mbox);
        }

        for cc in &input.cc_addrs {
            let mbox: Mailbox = cc
                .parse()
                .map_err(|e| MailError::Send(format!("Invalid Cc address '{cc}': {e}")))?;
            builder = builder.cc(mbox);
        }

        let email = if !input.attachments.is_empty() {
            let body_mp: MultiPart = if let Some(ref html) = input.body_html {
                MultiPart::alternative()
                    .singlepart(SinglePart::plain(input.body_text.clone()))
                    .singlepart(SinglePart::html(html.clone()))
            } else {
                MultiPart::mixed().singlepart(SinglePart::plain(input.body_text.clone()))
            };
            let mut mixed = MultiPart::mixed().multipart(body_mp);
            for att in &input.attachments {
                let ct = header::ContentType::parse(&att.content_type).unwrap_or_else(|_| {
                    header::ContentType::parse("application/octet-stream").unwrap()
                });
                mixed = mixed.singlepart(
                    SinglePart::builder()
                        .header(ct)
                        .header(header::ContentDisposition::attachment(&att.filename))
                        .body(att.data.clone()),
                );
            }
            builder
                .multipart(mixed)
                .map_err(|e| MailError::Send(format!("Failed to build MIME message: {e}")))?
        } else if let Some(ref html) = input.body_html {
            builder
                .multipart(
                    MultiPart::alternative()
                        .singlepart(SinglePart::plain(input.body_text.clone()))
                        .singlepart(SinglePart::html(html.clone())),
                )
                .map_err(|e| MailError::Send(format!("Failed to build MIME message: {e}")))?
        } else {
            builder
                .body(input.body_text.clone())
                .map_err(|e| MailError::Send(format!("Failed to build message: {e}")))?
        };

        let creds = Credentials::new(username.to_string(), password.to_string());
        let mailer = if smtp_port == 465 {
            AsyncSmtpTransport::<Tokio1Executor>::relay(smtp_host)
                .map_err(|e| MailError::Send(format!("SMTP relay error: {e}")))?
                .port(smtp_port)
                .credentials(creds)
                .build()
        } else {
            AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(smtp_host)
                .map_err(|e| MailError::Send(format!("SMTP STARTTLS error: {e}")))?
                .port(smtp_port)
                .credentials(creds)
                .build()
        };

        mailer
            .send(email)
            .await
            .map_err(|e| MailError::Send(format!("SMTP send failed: {e}")))?;
    }

    // Store in Sent folder
    let sent_folder = store
        .get_folder_by_role(&account.id, FolderRole::Sent)
        .await?;

    // If this was a draft, remove the draft
    if let Some(ref draft_id) = input.draft_id {
        let _ = store
            .delete_messages(&account.id, std::slice::from_ref(draft_id))
            .await;
    }

    let msg_id = Uuid::new_v4().to_string();
    let thread_id = input
        .thread_id
        .unwrap_or_else(|| format!("thread-{}", Uuid::new_v4()));

    let stored_attachments: Vec<NewAttachmentRecord> = input
        .attachments
        .iter()
        .map(|a| NewAttachmentRecord {
            filename: a.filename.clone(),
            content_type: a.content_type.clone(),
            size_bytes: a.data.len() as i64,
            data: a.data.clone(),
        })
        .collect();

    let saved = store
        .insert_message(NewMessageRecord {
            id: msg_id.clone(),
            account_id: account.id.clone(),
            folder_id: sent_folder.id.clone(),
            thread_id,
            uid: None,
            message_id_header: Some(message_id_header),
            in_reply_to: input.in_reply_to,
            from_name: account.name,
            from_addr: account.email,
            to_addrs: input.to_addrs,
            cc_addrs: input.cc_addrs,
            subject: input.subject,
            body_text: input.body_text,
            body_html: input.body_html,
            date_ts: Utc::now().timestamp(),
            is_read: true,
            is_starred: false,
            labels: vec![],
            attachments: stored_attachments,
        })
        .await?;

    bus.publish(MailEvent::FolderUpdated {
        account_id: account.id,
        folder_id: sent_folder.id,
    });

    Ok(saved)
}

pub async fn save_draft(
    store: &MailStore,
    bus: &EventBus,
    input: ComposeEmailInput,
) -> MailResult<MessageDetail> {
    let account = store.get_account(&input.account_id).await?;
    let drafts_folder = store
        .get_folder_by_role(&account.id, FolderRole::Drafts)
        .await?;

    if let Some(ref draft_id) = input.draft_id {
        // Delete old draft version before inserting updated draft
        let _ = sqlx_delete_draft(store, draft_id).await;
    }

    let msg_id = Uuid::new_v4().to_string();
    let stored_attachments: Vec<NewAttachmentRecord> = input
        .attachments
        .iter()
        .map(|a| NewAttachmentRecord {
            filename: a.filename.clone(),
            content_type: a.content_type.clone(),
            size_bytes: a.data.len() as i64,
            data: a.data.clone(),
        })
        .collect();
    let saved = store
        .insert_message(NewMessageRecord {
            id: msg_id,
            account_id: account.id.clone(),
            folder_id: drafts_folder.id.clone(),
            thread_id: input
                .thread_id
                .unwrap_or_else(|| format!("thread-{}", Uuid::new_v4())),
            uid: None,
            message_id_header: None,
            in_reply_to: input.in_reply_to,
            from_name: account.name,
            from_addr: account.email,
            to_addrs: input.to_addrs,
            cc_addrs: input.cc_addrs,
            subject: input.subject,
            body_text: input.body_text,
            body_html: input.body_html,
            date_ts: Utc::now().timestamp(),
            is_read: true,
            is_starred: false,
            labels: vec!["draft".into()],
            attachments: stored_attachments,
        })
        .await?;

    bus.publish(MailEvent::FolderUpdated {
        account_id: account.id,
        folder_id: drafts_folder.id,
    });

    Ok(saved)
}

async fn sqlx_delete_draft(store: &MailStore, draft_id: &str) -> MailResult<()> {
    // Move to trash or delete directly if in drafts
    let msg = store.get_message(draft_id).await?;
    store
        .delete_messages(&msg.account_id, &[draft_id.to_string()])
        .await?;
    Ok(())
}
