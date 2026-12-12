use mail_core::{
    MailResult, MailRule, MailStore, MessageDetail, RuleAction, RuleCondition, RuleField,
    RuleMatchMode, RuleOperator,
};
use regex::Regex;
use serde::{Deserialize, Serialize};
use tracing::warn;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuleExecutionReport {
    pub message_id: String,
    pub matched_rule_ids: Vec<String>,
    pub moved_to_folder: Option<String>,
    pub marked_read: bool,
    pub starred: bool,
    pub deleted: bool,
    pub labels_added: Vec<String>,
}

pub fn rule_matches(rule: &MailRule, msg: &MessageDetail) -> bool {
    if !rule.enabled || rule.conditions.is_empty() {
        return false;
    }

    match rule.match_mode {
        RuleMatchMode::All => rule.conditions.iter().all(|c| condition_matches(c, msg)),
        RuleMatchMode::Any => rule.conditions.iter().any(|c| condition_matches(c, msg)),
    }
}

fn condition_matches(cond: &RuleCondition, msg: &MessageDetail) -> bool {
    let target = match cond.field {
        RuleField::From => format!("{} <{}>", msg.from_name, msg.from_addr),
        RuleField::To => msg.to_addrs.join(", "),
        RuleField::Subject => msg.subject.clone(),
        RuleField::Body => msg.body_text.clone(),
    };

    let target_lower = target.to_lowercase();
    let val_lower = cond.value.to_lowercase();

    match cond.operator {
        RuleOperator::Contains => target_lower.contains(&val_lower),
        RuleOperator::Equals => target_lower.trim() == val_lower.trim(),
        RuleOperator::StartsWith => target_lower.starts_with(&val_lower),
        RuleOperator::EndsWith => target_lower.ends_with(&val_lower),
        RuleOperator::Regex => match Regex::new(&cond.value) {
            Ok(re) => re.is_match(&target),
            Err(e) => {
                warn!("Invalid rule regex '{}': {}", cond.value, e);
                false
            }
        },
    }
}

pub async fn apply_rules_to_message(
    store: &MailStore,
    rules: &[MailRule],
    msg: &MessageDetail,
) -> MailResult<RuleExecutionReport> {
    let mut report = RuleExecutionReport {
        message_id: msg.id.clone(),
        matched_rule_ids: Vec::new(),
        moved_to_folder: None,
        marked_read: false,
        starred: false,
        deleted: false,
        labels_added: Vec::new(),
    };

    let ids = vec![msg.id.clone()];

    for rule in rules {
        if !rule_matches(rule, msg) {
            continue;
        }
        report.matched_rule_ids.push(rule.id.clone());

        for action in &rule.actions {
            match action {
                RuleAction::MoveToFolder { folder_id } => {
                    store.move_messages(&ids, folder_id).await?;
                    report.moved_to_folder = Some(folder_id.clone());
                }
                RuleAction::MarkAsRead => {
                    store.set_read_status(&ids, true).await?;
                    report.marked_read = true;
                }
                RuleAction::Star => {
                    store.set_starred(&ids, true).await?;
                    report.starred = true;
                }
                RuleAction::ApplyLabel { label } => {
                    store.add_label(&msg.id, label).await?;
                    report.labels_added.push(label.clone());
                }
                RuleAction::Delete => {
                    store.delete_messages(&msg.account_id, &ids).await?;
                    report.deleted = true;
                }
            }
        }
    }

    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use mail_core::{
        AccountKind, CreateAccountInput, CreateRuleInput, FolderRole, NewMessageRecord,
    };
    use uuid::Uuid;

    #[tokio::test]
    async fn test_rule_matching_and_execution() {
        let store = MailStore::open_in_memory().await.unwrap();
        let account = store
            .create_account(CreateAccountInput {
                name: "User".into(),
                email: "user@example.com".into(),
                kind: AccountKind::Demo,
                imap_host: None,
                imap_port: None,
                smtp_host: None,
                smtp_port: None,
                username: None,
                password: None,
                use_tls: true,
            })
            .await
            .unwrap();

        let inbox = store
            .get_folder_by_role(&account.id, FolderRole::Inbox)
            .await
            .unwrap();
        let archive = store
            .get_folder_by_role(&account.id, FolderRole::Archive)
            .await
            .unwrap();

        let rule = store
            .create_rule(CreateRuleInput {
                account_id: account.id.clone(),
                name: "Archive Receipts".into(),
                enabled: true,
                priority: 1,
                match_mode: RuleMatchMode::All,
                conditions: vec![RuleCondition {
                    field: RuleField::Subject,
                    operator: RuleOperator::Contains,
                    value: "receipt".into(),
                }],
                actions: vec![
                    RuleAction::MoveToFolder {
                        folder_id: archive.id.clone(),
                    },
                    RuleAction::MarkAsRead,
                    RuleAction::ApplyLabel {
                        label: "finance".into(),
                    },
                ],
            })
            .await
            .unwrap();

        let msg = store
            .insert_message(NewMessageRecord {
                id: Uuid::new_v4().to_string(),
                account_id: account.id.clone(),
                folder_id: inbox.id.clone(),
                thread_id: "t-1".into(),
                uid: None,
                message_id_header: None,
                in_reply_to: None,
                from_name: "Stripe".into(),
                from_addr: "receipts@stripe.com".into(),
                to_addrs: vec!["user@example.com".into()],
                cc_addrs: vec![],
                subject: "Your Receipt from Stripe".into(),
                body_text: "Thank you for your payment.".into(),
                body_html: None,
                date_ts: 1700000100,
                is_read: false,
                is_starred: false,
                labels: vec![],
                attachments: vec![],
            })
            .await
            .unwrap();

        let report = apply_rules_to_message(&store, &[rule], &msg).await.unwrap();
        assert_eq!(report.matched_rule_ids.len(), 1);
        assert_eq!(report.moved_to_folder.as_deref(), Some(archive.id.as_str()));
        assert!(report.marked_read);

        let updated = store.get_message(&msg.id).await.unwrap();
        assert_eq!(updated.folder_id, archive.id);
        assert!(updated.is_read);
        assert!(updated.labels.contains(&"finance".to_string()));
    }
}
