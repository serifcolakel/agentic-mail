use std::time::Duration;

use chrono::Utc;
use mail_core::{ComposeEmailInput, MailResult, MailStore};
use mail_ws::{EventBus, MailEvent};
use tracing::{info, warn};

use crate::smtp::send_email;

/// Sends all scheduled messages whose time has arrived. Failed sends are marked
/// with `status = 'failed'` and kept in the list for the user to retry/edit.
pub async fn run_due_scheduled(store: &MailStore, bus: &EventBus) -> MailResult<usize> {
    let due = store.due_scheduled(Utc::now().timestamp()).await?;
    let mut sent = 0usize;

    for sched in due {
        let attachments = store.scheduled_attachment_data(&sched.id).await?;
        let input = ComposeEmailInput {
            account_id: sched.account_id.clone(),
            to_addrs: sched.to_addrs.clone(),
            cc_addrs: sched.cc_addrs.clone(),
            subject: sched.subject.clone(),
            body_text: sched.body_text.clone(),
            body_html: sched.body_html.clone(),
            in_reply_to: sched.in_reply_to.clone(),
            thread_id: sched.thread_id.clone(),
            draft_id: None,
            attachments,
        };

        match send_email(store, bus, input).await {
            Ok(_) => {
                let _ = store.mark_scheduled(&sched.id, "sent", None).await;
                bus.publish(MailEvent::ScheduledUpdated {
                    account_id: sched.account_id.clone(),
                });
                sent += 1;
            }
            Err(e) => {
                warn!("Scheduled send failed for {}: {e}", sched.id);
                let _ = store
                    .mark_scheduled(&sched.id, "failed", Some(&e.to_string()))
                    .await;
                bus.publish(MailEvent::ScheduledUpdated {
                    account_id: sched.account_id.clone(),
                });
            }
        }
    }

    Ok(sent)
}

/// Background loop that dispatches due scheduled messages every 30 seconds.
pub fn spawn_scheduler(store: MailStore, bus: EventBus) {
    tokio::spawn(async move {
        info!("Starting scheduled-mail dispatcher");
        loop {
            if let Err(e) = run_due_scheduled(&store, &bus).await {
                warn!("Scheduled dispatcher tick error: {e}");
            }
            tokio::time::sleep(Duration::from_secs(30)).await;
        }
    });
}
