use std::path::Path;
use std::str::FromStr;

use chrono::Utc;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{QueryBuilder, Row, Sqlite, SqlitePool};
use uuid::Uuid;

use crate::error::{MailError, MailResult};
use crate::models::{
    Account, AccountKind, AgentAuditEntry, AgentMemoryEntry, AttachmentMeta, ComposeAttachment,
    Contact, CreateAccountInput, CreateRuleInput, CreateScheduledInput, Folder, FolderRole,
    IntegrationRecord, MailRule, MessageDetail, MessageSummary, NewMessageRecord, RuleAction,
    RuleCondition, RuleMatchMode, ScheduledAttachmentMeta, ScheduledMessage, StorageStats,
    UpdateScheduledInput,
};

/// SQLite-backed mail repository tuned for minimal RAM footprint:
/// - WAL mode + NORMAL sync
/// - 4MB page cache limit (`cache_size = -4000`)
/// - FTS5 full-text search index synced via triggers
/// - Lazy body loading (list queries never touch `body_text` / `body_html`)
#[derive(Clone)]
pub struct MailStore {
    pool: SqlitePool,
}

impl MailStore {
    pub async fn open(db_path: &Path) -> MailResult<Self> {
        if let Some(parent) = db_path.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| MailError::Internal(format!("Failed to create DB dir: {e}")))?;
        }

        let url = format!("sqlite://{}", db_path.to_string_lossy());
        let opts = SqliteConnectOptions::from_str(&url)?
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(SqliteSynchronous::Normal)
            .foreign_keys(true)
            .pragma("cache_size", "-4000")
            .pragma("temp_store", "MEMORY");

        let pool = SqlitePoolOptions::new()
            .max_connections(4)
            .connect_with(opts)
            .await?;

        let store = Self { pool };
        store.migrate().await?;
        Ok(store)
    }

    pub async fn open_in_memory() -> MailResult<Self> {
        let opts = SqliteConnectOptions::from_str("sqlite::memory:")?
            .foreign_keys(true)
            .pragma("cache_size", "-2000");
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(opts)
            .await?;
        let store = Self { pool };
        store.migrate().await?;
        Ok(store)
    }

    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    async fn migrate(&self) -> MailResult<()> {
        let statements = [
            r#"
            CREATE TABLE IF NOT EXISTS accounts (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                kind TEXT NOT NULL,
                imap_host TEXT,
                imap_port INTEGER,
                smtp_host TEXT,
                smtp_port INTEGER,
                username TEXT,
                password TEXT,
                use_tls INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL
            );
            "#,
            r#"
            CREATE TABLE IF NOT EXISTS folders (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                remote_name TEXT NOT NULL,
                role TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0,
                UNIQUE(account_id, remote_name)
            );
            "#,
            r#"
            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
                thread_id TEXT NOT NULL,
                uid INTEGER,
                message_id_header TEXT,
                in_reply_to TEXT,
                from_name TEXT NOT NULL,
                from_addr TEXT NOT NULL,
                to_addrs_json TEXT NOT NULL,
                cc_addrs_json TEXT NOT NULL DEFAULT '[]',
                subject TEXT NOT NULL,
                snippet TEXT NOT NULL,
                body_text TEXT NOT NULL,
                body_html TEXT,
                date_ts INTEGER NOT NULL,
                is_read INTEGER NOT NULL DEFAULT 0,
                is_starred INTEGER NOT NULL DEFAULT 0,
                has_attachments INTEGER NOT NULL DEFAULT 0,
                labels_json TEXT NOT NULL DEFAULT '[]'
            );
            "#,
            "CREATE INDEX IF NOT EXISTS idx_messages_folder_date ON messages(folder_id, date_ts DESC);",
            "CREATE INDEX IF NOT EXISTS idx_messages_account_read ON messages(account_id, is_read);",
            "CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, date_ts ASC);",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_uid ON messages(folder_id, uid) WHERE uid IS NOT NULL;",
            "CREATE INDEX IF NOT EXISTS idx_messages_account_uid ON messages(account_id, uid);",
            "CREATE INDEX IF NOT EXISTS idx_messages_account_header ON messages(account_id, message_id_header);",
            "CREATE INDEX IF NOT EXISTS idx_messages_folder_read ON messages(folder_id, is_read);",
            "CREATE INDEX IF NOT EXISTS idx_messages_account_date ON messages(account_id, date_ts DESC);",
            "CREATE INDEX IF NOT EXISTS idx_messages_in_reply ON messages(in_reply_to);",
            r#"
            CREATE TABLE IF NOT EXISTS attachments (
                id TEXT PRIMARY KEY,
                message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
                filename TEXT NOT NULL,
                content_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                data BLOB NOT NULL
            );
            "#,
            r#"
            CREATE TABLE IF NOT EXISTS scheduled_messages (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                to_addrs_json TEXT NOT NULL,
                cc_addrs_json TEXT NOT NULL DEFAULT '[]',
                subject TEXT NOT NULL,
                body_text TEXT NOT NULL,
                body_html TEXT,
                in_reply_to TEXT,
                thread_id TEXT,
                send_at INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                error TEXT,
                created_at INTEGER NOT NULL
            );
            "#,
            "CREATE INDEX IF NOT EXISTS idx_scheduled_send_at ON scheduled_messages(status, send_at);",
            r#"
            CREATE TABLE IF NOT EXISTS scheduled_attachments (
                id TEXT PRIMARY KEY,
                scheduled_id TEXT NOT NULL REFERENCES scheduled_messages(id) ON DELETE CASCADE,
                filename TEXT NOT NULL,
                content_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                data BLOB NOT NULL
            );
            "#,
            r#"
            CREATE TABLE IF NOT EXISTS rules (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                priority INTEGER NOT NULL DEFAULT 0,
                match_mode TEXT NOT NULL DEFAULT 'all',
                conditions_json TEXT NOT NULL,
                actions_json TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            "#,
            r#"
            CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
                message_id UNINDEXED,
                account_id UNINDEXED,
                subject,
                from_name,
                from_addr,
                body_text
            );
            "#,
            r#"
            CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
                INSERT INTO messages_fts(message_id, account_id, subject, from_name, from_addr, body_text)
                VALUES (new.id, new.account_id, new.subject, new.from_name, new.from_addr, new.body_text);
            END;
            "#,
            r#"
            CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
                DELETE FROM messages_fts WHERE message_id = old.id;
            END;
            "#,
            r#"
            CREATE TABLE IF NOT EXISTS agent_memory (
                id TEXT PRIMARY KEY,
                account_id TEXT,
                contact_email TEXT,
                content TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );
            "#,
            r#"
            CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_memory_contact
                ON agent_memory(account_id, contact_email);
            "#,
            r#"
            CREATE TABLE IF NOT EXISTS agent_audit_log (
                id TEXT PRIMARY KEY,
                session_id TEXT,
                account_id TEXT,
                message_id TEXT,
                tool_name TEXT NOT NULL,
                input_summary TEXT NOT NULL,
                result_summary TEXT NOT NULL,
                approved_by TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            "#,
            r#"
            CREATE INDEX IF NOT EXISTS idx_agent_audit_created ON agent_audit_log(created_at DESC);
            "#,
            r#"
            CREATE TABLE IF NOT EXISTS integrations (
                id TEXT PRIMARY KEY,
                connected INTEGER NOT NULL DEFAULT 0,
                config_json TEXT NOT NULL DEFAULT '{}',
                updated_at INTEGER NOT NULL
            );
            "#,
            r#"
            CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF subject, body_text ON messages BEGIN
                DELETE FROM messages_fts WHERE message_id = old.id;
                INSERT INTO messages_fts(message_id, account_id, subject, from_name, from_addr, body_text)
                VALUES (new.id, new.account_id, new.subject, new.from_name, new.from_addr, new.body_text);
            END;
            "#,
        ];

        for stmt in statements {
            sqlx::query(stmt).execute(&self.pool).await?;
        }

        Ok(())
    }

    // ─── Accounts ────────────────────────────────────────────────────────────

    pub async fn list_accounts(&self) -> MailResult<Vec<Account>> {
        let rows = sqlx::query(
            "SELECT id, name, email, kind, imap_host, imap_port, smtp_host, smtp_port, username, password, use_tls, created_at FROM accounts ORDER BY created_at ASC",
        )
        .fetch_all(&self.pool)
        .await?;

        Ok(rows.into_iter().map(|r| row_to_account(&r)).collect())
    }

    pub async fn get_account(&self, account_id: &str) -> MailResult<Account> {
        let row = sqlx::query(
            "SELECT id, name, email, kind, imap_host, imap_port, smtp_host, smtp_port, username, password, use_tls, created_at FROM accounts WHERE id = ?",
        )
        .bind(account_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| MailError::NotFound(format!("Account {account_id}")))?;

        Ok(row_to_account(&row))
    }

    pub async fn create_account(&self, input: CreateAccountInput) -> MailResult<Account> {
        if input.email.trim().is_empty() {
            return Err(MailError::Validation("Email cannot be empty".into()));
        }
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().timestamp();

        sqlx::query(
            r#"
            INSERT INTO accounts (id, name, email, kind, imap_host, imap_port, smtp_host, smtp_port, username, password, use_tls, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            "#,
        )
        .bind(&id)
        .bind(input.name.trim())
        .bind(input.email.trim())
        .bind(input.kind.as_str())
        .bind(&input.imap_host)
        .bind(input.imap_port.map(i64::from))
        .bind(&input.smtp_host)
        .bind(input.smtp_port.map(i64::from))
        .bind(&input.username)
        .bind(&input.password)
        .bind(if input.use_tls { 1i64 } else { 0i64 })
        .bind(now)
        .execute(&self.pool)
        .await?;

        self.ensure_default_folders(&id).await?;
        self.get_account(&id).await
    }

    pub async fn delete_account(&self, account_id: &str) -> MailResult<()> {
        let res = sqlx::query("DELETE FROM accounts WHERE id = ?")
            .bind(account_id)
            .execute(&self.pool)
            .await?;
        if res.rows_affected() == 0 {
            return Err(MailError::NotFound(format!("Account {account_id}")));
        }
        Ok(())
    }

    // ─── Folders ─────────────────────────────────────────────────────────────

    pub async fn ensure_default_folders(&self, account_id: &str) -> MailResult<Vec<Folder>> {
        let defaults = [
            ("Inbox", "INBOX", FolderRole::Inbox, 1),
            ("Sent", "Sent", FolderRole::Sent, 2),
            ("Drafts", "Drafts", FolderRole::Drafts, 3),
            ("Archive", "Archive", FolderRole::Archive, 4),
            ("Spam", "Spam", FolderRole::Spam, 5),
            ("Trash", "Trash", FolderRole::Trash, 6),
        ];

        for (name, remote_name, role, sort_order) in defaults {
            let existing =
                sqlx::query("SELECT id FROM folders WHERE account_id = ? AND remote_name = ?")
                    .bind(account_id)
                    .bind(remote_name)
                    .fetch_optional(&self.pool)
                    .await?;

            if existing.is_none() {
                sqlx::query(
                    "INSERT INTO folders (id, account_id, name, remote_name, role, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
                )
                .bind(Uuid::new_v4().to_string())
                .bind(account_id)
                .bind(name)
                .bind(remote_name)
                .bind(role.as_str())
                .bind(sort_order)
                .execute(&self.pool)
                .await?;
            }
        }

        self.list_folders(account_id).await
    }

    pub async fn list_folders(&self, account_id: &str) -> MailResult<Vec<Folder>> {
        let rows = sqlx::query(
            r#"
            SELECT
                f.id,
                f.account_id,
                f.name,
                f.remote_name,
                f.role,
                f.sort_order,
                COALESCE(SUM(CASE WHEN m.is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count,
                COUNT(m.id) AS total_count
            FROM folders f
            LEFT JOIN messages m ON m.folder_id = f.id
            WHERE f.account_id = ?
            GROUP BY f.id
            ORDER BY f.sort_order ASC, f.name ASC
            "#,
        )
        .bind(account_id)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows
            .into_iter()
            .map(|r| Folder {
                id: r.get("id"),
                account_id: r.get("account_id"),
                name: r.get("name"),
                remote_name: r.get("remote_name"),
                role: FolderRole::from_str(r.get("role")),
                unread_count: r.get("unread_count"),
                total_count: r.get("total_count"),
                sort_order: r.get("sort_order"),
            })
            .collect())
    }

    pub async fn get_folder_by_role(
        &self,
        account_id: &str,
        role: FolderRole,
    ) -> MailResult<Folder> {
        let folders = self.list_folders(account_id).await?;
        folders
            .into_iter()
            .find(|f| f.role == role)
            .ok_or_else(|| MailError::NotFound(format!("Folder with role {}", role.as_str())))
    }

    pub async fn create_custom_folder(&self, account_id: &str, name: &str) -> MailResult<Folder> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(MailError::Validation("Folder name cannot be empty".into()));
        }
        let id = Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO folders (id, account_id, name, remote_name, role, sort_order) VALUES (?, ?, ?, ?, 'custom', 100)",
        )
        .bind(&id)
        .bind(account_id)
        .bind(trimmed)
        .bind(trimmed)
        .execute(&self.pool)
        .await?;

        let folders = self.list_folders(account_id).await?;
        folders
            .into_iter()
            .find(|f| f.id == id)
            .ok_or_else(|| MailError::NotFound(id))
    }

    pub async fn rename_folder(&self, folder_id: &str, new_name: &str) -> MailResult<()> {
        let trimmed = new_name.trim();
        if trimmed.is_empty() {
            return Err(MailError::Validation("Folder name cannot be empty".into()));
        }
        let res = sqlx::query("UPDATE folders SET name = ? WHERE id = ? AND role = 'custom'")
            .bind(trimmed)
            .bind(folder_id)
            .execute(&self.pool)
            .await?;
        if res.rows_affected() == 0 {
            return Err(MailError::Validation(
                "Only custom folders can be renamed or folder not found".into(),
            ));
        }
        Ok(())
    }

    pub async fn delete_custom_folder(&self, folder_id: &str) -> MailResult<()> {
        let res = sqlx::query("DELETE FROM folders WHERE id = ? AND role = 'custom'")
            .bind(folder_id)
            .execute(&self.pool)
            .await?;
        if res.rows_affected() == 0 {
            return Err(MailError::Validation(
                "Only custom folders can be deleted or folder not found".into(),
            ));
        }
        Ok(())
    }

    // ─── Messages ────────────────────────────────────────────────────────────

    pub async fn insert_message(&self, record: NewMessageRecord) -> MailResult<MessageDetail> {
        // Dedupe by Message-ID header. Some IMAP servers omit UID, so the
        // (folder_id, uid) unique index cannot catch repeated sync ticks.
        // Returning the existing row keeps incremental sync idempotent.
        if let Some(header) = record.message_id_header.as_deref() {
            if !header.is_empty() {
                let existing: Option<(String,)> = sqlx::query_as(
                    "SELECT id FROM messages WHERE account_id = ? AND message_id_header = ? LIMIT 1",
                )
                .bind(&record.account_id)
                .bind(header)
                .fetch_optional(&self.pool)
                .await?;
                if let Some((existing_id,)) = existing {
                    return self.get_message(&existing_id).await;
                }
            }
        }

        let snippet = make_snippet(&record.body_text);
        let to_json = serde_json::to_string(&record.to_addrs)?;
        let cc_json = serde_json::to_string(&record.cc_addrs)?;
        let labels_json = serde_json::to_string(&record.labels)?;
        let has_attachments = !record.attachments.is_empty();

        let mut tx = self.pool.begin().await?;
        sqlx::query(
            r#"
            INSERT INTO messages (
                id, account_id, folder_id, thread_id, uid, message_id_header, in_reply_to,
                from_name, from_addr, to_addrs_json, cc_addrs_json, subject, snippet,
                body_text, body_html, date_ts, is_read, is_starred, has_attachments, labels_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            "#,
        )
        .bind(&record.id)
        .bind(&record.account_id)
        .bind(&record.folder_id)
        .bind(&record.thread_id)
        .bind(record.uid)
        .bind(&record.message_id_header)
        .bind(&record.in_reply_to)
        .bind(&record.from_name)
        .bind(&record.from_addr)
        .bind(&to_json)
        .bind(&cc_json)
        .bind(&record.subject)
        .bind(&snippet)
        .bind(&record.body_text)
        .bind(&record.body_html)
        .bind(record.date_ts)
        .bind(if record.is_read { 1i64 } else { 0i64 })
        .bind(if record.is_starred { 1i64 } else { 0i64 })
        .bind(if has_attachments { 1i64 } else { 0i64 })
        .bind(&labels_json)
        .execute(&mut *tx)
        .await?;

        for att in record.attachments {
            sqlx::query(
                "INSERT INTO attachments (id, message_id, filename, content_type, size_bytes, data) VALUES (?, ?, ?, ?, ?, ?)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(&record.id)
            .bind(&att.filename)
            .bind(&att.content_type)
            .bind(att.size_bytes)
            .bind(&att.data)
            .execute(&mut *tx)
            .await?;
        }

        tx.commit().await?;
        self.get_message(&record.id).await
    }

    /// All messages in a conversation thread, newest first.
    pub async fn messages_in_thread(&self, thread_id: &str) -> MailResult<Vec<MessageSummary>> {
        // Thread ids were historically stored both with and without angle
        // brackets depending on the source (Message-ID vs In-Reply-To). Match
        // both forms so conversations group correctly.
        let bare = thread_id.trim_start_matches('<').trim_end_matches('>');
        let bracketed = format!("<{bare}>");
        let rows = sqlx::query(
            r#"
            SELECT id, account_id, folder_id, thread_id, message_id_header,
                   from_name, from_addr, to_addrs_json, subject, snippet,
                   date_ts, is_read, is_starred, has_attachments, labels_json
            FROM messages
            WHERE thread_id = ?1 OR thread_id = ?2
               OR message_id_header = ?1 OR message_id_header = ?2
               OR in_reply_to = ?1 OR in_reply_to = ?2
            ORDER BY date_ts DESC
            "#,
        )
        .bind(bare)
        .bind(&bracketed)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(|r| row_to_summary(&r)).collect())
    }

    pub async fn list_messages(
        &self,
        account_id: &str,
        folder_id: Option<&str>,
        starred_only: bool,
        unread_only: bool,
        limit: i64,
        offset: i64,
    ) -> MailResult<Vec<MessageSummary>> {
        let mut builder: QueryBuilder<Sqlite> = QueryBuilder::new(
            r#"
            SELECT id, account_id, folder_id, thread_id, message_id_header,
                   from_name, from_addr, to_addrs_json, subject, snippet,
                   date_ts, is_read, is_starred, has_attachments, labels_json
            FROM messages
            WHERE account_id = "#,
        );
        builder.push_bind(account_id);

        if let Some(fid) = folder_id {
            builder.push(" AND folder_id = ").push_bind(fid);
        }
        if starred_only {
            builder.push(" AND is_starred = 1");
        }
        if unread_only {
            builder.push(" AND is_read = 0");
        }
        builder
            .push(" ORDER BY date_ts DESC LIMIT ")
            .push_bind(limit)
            .push(" OFFSET ")
            .push_bind(offset);

        let rows = builder.build().fetch_all(&self.pool).await?;
        Ok(rows.into_iter().map(|r| row_to_summary(&r)).collect())
    }

    pub async fn search_messages(
        &self,
        account_id: &str,
        query_text: &str,
        limit: i64,
    ) -> MailResult<Vec<MessageSummary>> {
        let trimmed = query_text.trim();
        if trimmed.is_empty() {
            return self
                .list_messages(account_id, None, false, false, limit, 0)
                .await;
        }

        // Parse structured operators (from:, to:, subject:, in:, is:, has:,
        // before:, after:) and treat the remaining tokens as free-text FTS.
        let mut terms: Vec<String> = Vec::new();
        let mut from: Option<String> = None;
        let mut to: Option<String> = None;
        let mut subject: Option<String> = None;
        let mut folder: Option<String> = None;
        let mut is_read: Option<bool> = None;
        let mut is_starred: Option<bool> = None;
        let mut has_attachment: Option<bool> = None;
        let mut before_ts: Option<i64> = None;
        let mut after_ts: Option<i64> = None;

        for tok in trimmed.split_whitespace() {
            let lower = tok.to_ascii_lowercase();
            if let Some(v) = strip_op(tok, "from:") {
                from = Some(v);
            } else if let Some(v) = strip_op(tok, "to:") {
                to = Some(v);
            } else if let Some(v) = strip_op(tok, "subject:") {
                subject = Some(v);
            } else if let Some(v) = strip_op(tok, "in:") {
                folder = Some(v);
            } else if lower == "is:unread" {
                is_read = Some(false);
            } else if lower == "is:read" {
                is_read = Some(true);
            } else if lower == "is:starred" || lower == "is:star" {
                is_starred = Some(true);
            } else if lower == "has:attachment" || lower == "has:attachments" {
                has_attachment = Some(true);
            } else if let Some(v) = strip_op(tok, "before:") {
                before_ts = parse_date_to_ts(&v, true);
            } else if let Some(v) = strip_op(tok, "after:") {
                after_ts = parse_date_to_ts(&v, false);
            } else {
                terms.push(tok.trim_matches('"').to_string());
            }
        }

        let has_fts = !terms.is_empty();
        let fts_expr = terms
            .iter()
            .map(|t| format!("\"{}\"*", t.replace('"', "")))
            .collect::<Vec<_>>()
            .join(" ");

        let mut qb = QueryBuilder::<Sqlite>::new(
            r#"SELECT m.id, m.account_id, m.folder_id, m.thread_id, m.message_id_header,
                      m.from_name, m.from_addr, m.to_addrs_json, m.subject, m.snippet,
                      m.date_ts, m.is_read, m.is_starred, m.has_attachments, m.labels_json
               FROM messages m"#,
        );
        if has_fts {
            qb.push(" JOIN messages_fts f ON f.message_id = m.id");
        }
        qb.push(" WHERE m.account_id = ").push_bind(account_id);
        if has_fts {
            qb.push(" AND messages_fts MATCH ").push_bind(fts_expr);
        }
        if let Some(v) = from {
            qb.push(" AND (m.from_addr LIKE ")
                .push_bind(format!("%{v}%"))
                .push(" OR m.from_name LIKE ")
                .push_bind(format!("%{v}%"))
                .push(")");
        }
        if let Some(v) = to {
            qb.push(" AND m.to_addrs_json LIKE ")
                .push_bind(format!("%{v}%"));
        }
        if let Some(v) = subject {
            qb.push(" AND m.subject LIKE ").push_bind(format!("%{v}%"));
        }
        if let Some(v) = folder {
            qb.push(" AND m.folder_id IN (SELECT id FROM folders WHERE account_id = ")
                .push_bind(account_id)
                .push(" AND (LOWER(name) = LOWER(")
                .push_bind(v.clone())
                .push(") OR LOWER(remote_name) = LOWER(")
                .push_bind(v)
                .push(")))");
        }
        if let Some(v) = is_read {
            qb.push(" AND m.is_read = ").push_bind(v as i64);
        }
        if let Some(v) = is_starred {
            qb.push(" AND m.is_starred = ").push_bind(v as i64);
        }
        if let Some(v) = has_attachment {
            qb.push(" AND m.has_attachments = ").push_bind(v as i64);
        }
        if let Some(ts) = before_ts {
            qb.push(" AND m.date_ts < ").push_bind(ts);
        }
        if let Some(ts) = after_ts {
            qb.push(" AND m.date_ts >= ").push_bind(ts);
        }
        qb.push(" ORDER BY m.date_ts DESC LIMIT ").push_bind(limit);

        let rows = qb.build().fetch_all(&self.pool).await?;
        Ok(rows.into_iter().map(|r| row_to_summary(&r)).collect())
    }

    /// Aggregate storage usage for the settings UI.
    /// Distinct senders for recipient autocomplete, most frequent first.
    pub async fn list_contacts(&self, account_id: &str, limit: i64) -> MailResult<Vec<Contact>> {
        let rows = sqlx::query(
            r#"
            SELECT from_addr, MAX(from_name) AS name, COUNT(*) AS cnt
            FROM messages
            WHERE account_id = ? AND from_addr != ''
            GROUP BY from_addr
            ORDER BY cnt DESC
            LIMIT ?
            "#,
        )
        .bind(account_id)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows
            .into_iter()
            .map(|r| Contact {
                email: r.get("from_addr"),
                name: r.get("name"),
                count: r.get("cnt"),
            })
            .collect())
    }

    // ── Scheduled messages ────────────────────────────────────────────────
    pub async fn create_scheduled(
        &self,
        input: CreateScheduledInput,
    ) -> MailResult<ScheduledMessage> {
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().timestamp();
        let to_json = serde_json::to_string(&input.to_addrs).unwrap_or_else(|_| "[]".into());
        let cc_json = serde_json::to_string(&input.cc_addrs).unwrap_or_else(|_| "[]".into());

        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "INSERT INTO scheduled_messages
             (id, account_id, to_addrs_json, cc_addrs_json, subject, body_text, body_html,
              in_reply_to, thread_id, send_at, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)",
        )
        .bind(&id)
        .bind(&input.account_id)
        .bind(&to_json)
        .bind(&cc_json)
        .bind(&input.subject)
        .bind(&input.body_text)
        .bind(&input.body_html)
        .bind(&input.in_reply_to)
        .bind(&input.thread_id)
        .bind(input.send_at)
        .bind(now)
        .execute(&mut *tx)
        .await?;

        for att in &input.attachments {
            sqlx::query(
                "INSERT INTO scheduled_attachments
                 (id, scheduled_id, filename, content_type, size_bytes, data)
                 VALUES (?, ?, ?, ?, ?, ?)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(&id)
            .bind(&att.filename)
            .bind(&att.content_type)
            .bind(att.data.len() as i64)
            .bind(&att.data)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;

        self.get_scheduled(&id).await
    }

    async fn get_scheduled(&self, id: &str) -> MailResult<ScheduledMessage> {
        let row = sqlx::query("SELECT * FROM scheduled_messages WHERE id = ?")
            .bind(id)
            .fetch_one(&self.pool)
            .await?;
        let attachments = self.scheduled_attachment_meta(id).await?;
        Ok(row_to_scheduled(&row, attachments))
    }

    async fn scheduled_attachment_meta(
        &self,
        scheduled_id: &str,
    ) -> MailResult<Vec<ScheduledAttachmentMeta>> {
        let rows = sqlx::query(
            "SELECT filename, content_type, size_bytes FROM scheduled_attachments WHERE scheduled_id = ?",
        )
        .bind(scheduled_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| ScheduledAttachmentMeta {
                filename: r.get("filename"),
                content_type: r.get("content_type"),
                size_bytes: r.get("size_bytes"),
            })
            .collect())
    }

    pub async fn list_scheduled(&self, account_id: &str) -> MailResult<Vec<ScheduledMessage>> {
        let rows = sqlx::query(
            "SELECT * FROM scheduled_messages
             WHERE account_id = ? AND status IN ('pending', 'failed')
             ORDER BY send_at ASC",
        )
        .bind(account_id)
        .fetch_all(&self.pool)
        .await?;

        let mut out = Vec::new();
        for row in rows {
            let id: String = row.get("id");
            let attachments = self.scheduled_attachment_meta(&id).await?;
            out.push(row_to_scheduled(&row, attachments));
        }
        Ok(out)
    }

    pub async fn update_scheduled(
        &self,
        input: UpdateScheduledInput,
    ) -> MailResult<ScheduledMessage> {
        let to_json = serde_json::to_string(&input.to_addrs).unwrap_or_else(|_| "[]".into());
        let cc_json = serde_json::to_string(&input.cc_addrs).unwrap_or_else(|_| "[]".into());

        let mut tx = self.pool.begin().await?;
        let res = sqlx::query(
            "UPDATE scheduled_messages SET
                to_addrs_json = ?, cc_addrs_json = ?, subject = ?, body_text = ?, body_html = ?,
                in_reply_to = ?, thread_id = ?, send_at = ?, status = 'pending', error = NULL
             WHERE id = ?",
        )
        .bind(&to_json)
        .bind(&cc_json)
        .bind(&input.subject)
        .bind(&input.body_text)
        .bind(&input.body_html)
        .bind(&input.in_reply_to)
        .bind(&input.thread_id)
        .bind(input.send_at)
        .bind(&input.id)
        .execute(&mut *tx)
        .await?;
        if res.rows_affected() == 0 {
            return Err(MailError::NotFound(format!(
                "Scheduled message {} not found",
                input.id
            )));
        }

        if let Some(atts) = input.attachments {
            sqlx::query("DELETE FROM scheduled_attachments WHERE scheduled_id = ?")
                .bind(&input.id)
                .execute(&mut *tx)
                .await?;
            for att in atts {
                sqlx::query(
                    "INSERT INTO scheduled_attachments
                     (id, scheduled_id, filename, content_type, size_bytes, data)
                     VALUES (?, ?, ?, ?, ?, ?)",
                )
                .bind(Uuid::new_v4().to_string())
                .bind(&input.id)
                .bind(&att.filename)
                .bind(&att.content_type)
                .bind(att.data.len() as i64)
                .bind(&att.data)
                .execute(&mut *tx)
                .await?;
            }
        }
        tx.commit().await?;

        self.get_scheduled(&input.id).await
    }

    pub async fn delete_scheduled(&self, id: &str) -> MailResult<()> {
        sqlx::query("DELETE FROM scheduled_attachments WHERE scheduled_id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?;
        sqlx::query("DELETE FROM scheduled_messages WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn scheduled_attachment_data(
        &self,
        scheduled_id: &str,
    ) -> MailResult<Vec<ComposeAttachment>> {
        let rows = sqlx::query(
            "SELECT filename, content_type, data FROM scheduled_attachments WHERE scheduled_id = ?",
        )
        .bind(scheduled_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| ComposeAttachment {
                filename: r.get("filename"),
                content_type: r.get("content_type"),
                data: r.get("data"),
            })
            .collect())
    }

    pub async fn due_scheduled(&self, now: i64) -> MailResult<Vec<ScheduledMessage>> {
        let rows = sqlx::query(
            "SELECT * FROM scheduled_messages
             WHERE status = 'pending' AND send_at <= ?
             ORDER BY send_at ASC",
        )
        .bind(now)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| row_to_scheduled(&r, Vec::new()))
            .collect())
    }

    pub async fn mark_scheduled(
        &self,
        id: &str,
        status: &str,
        error: Option<&str>,
    ) -> MailResult<()> {
        sqlx::query("UPDATE scheduled_messages SET status = ?, error = ? WHERE id = ?")
            .bind(status)
            .bind(error)
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn get_attachment_data(
        &self,
        attachment_id: &str,
    ) -> MailResult<(String, String, Vec<u8>)> {
        let row = sqlx::query("SELECT filename, content_type, data FROM attachments WHERE id = ?")
            .bind(attachment_id)
            .fetch_one(&self.pool)
            .await?;
        Ok((
            row.get("filename"),
            row.get("content_type"),
            row.get("data"),
        ))
    }

    pub async fn storage_stats(&self) -> MailResult<StorageStats> {
        let page_count: i64 = sqlx::query_scalar("PRAGMA page_count")
            .fetch_one(&self.pool)
            .await?;
        let page_size: i64 = sqlx::query_scalar("PRAGMA page_size")
            .fetch_one(&self.pool)
            .await?;
        let free_pages: i64 = sqlx::query_scalar("PRAGMA freelist_count")
            .fetch_one(&self.pool)
            .await?;
        let message_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM messages")
            .fetch_one(&self.pool)
            .await?;
        let attachment_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM attachments")
            .fetch_one(&self.pool)
            .await?;
        let attachment_bytes: i64 =
            sqlx::query_scalar("SELECT COALESCE(SUM(size_bytes), 0) FROM attachments")
                .fetch_one(&self.pool)
                .await?;
        let account_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM accounts")
            .fetch_one(&self.pool)
            .await?;
        let folder_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM folders")
            .fetch_one(&self.pool)
            .await?;

        Ok(StorageStats {
            db_size_bytes: page_count * page_size,
            free_bytes: free_pages * page_size,
            page_size,
            message_count,
            attachment_count,
            attachment_bytes,
            account_count,
            folder_count,
        })
    }

    /// Reclaims free pages; returns the storage stats after compaction.
    pub async fn vacuum(&self) -> MailResult<StorageStats> {
        sqlx::query("VACUUM").execute(&self.pool).await?;
        self.storage_stats().await
    }

    /// Lists persisted third-party integration settings.
    pub async fn list_integrations(&self) -> MailResult<Vec<IntegrationRecord>> {
        let rows = sqlx::query(
            "SELECT id, connected, config_json, updated_at FROM integrations ORDER BY id ASC",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(|r| row_to_integration(&r)).collect())
    }

    pub async fn get_integration(&self, id: &str) -> MailResult<Option<IntegrationRecord>> {
        let row = sqlx::query(
            "SELECT id, connected, config_json, updated_at FROM integrations WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|r| row_to_integration(&r)))
    }

    pub async fn save_integration(
        &self,
        id: &str,
        connected: bool,
        config: &serde_json::Value,
    ) -> MailResult<IntegrationRecord> {
        let now = Utc::now().timestamp();
        let config_json = serde_json::to_string(config)?;
        sqlx::query(
            r#"
            INSERT INTO integrations (id, connected, config_json, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                connected = excluded.connected,
                config_json = excluded.config_json,
                updated_at = excluded.updated_at
            "#,
        )
        .bind(id)
        .bind(if connected { 1i64 } else { 0i64 })
        .bind(&config_json)
        .bind(now)
        .execute(&self.pool)
        .await?;
        Ok(IntegrationRecord {
            id: id.to_string(),
            connected,
            config: config.clone(),
            updated_at: now,
        })
    }

    /// Looks up a message by its RFC Message-ID header within an account.
    pub async fn find_message_by_header(
        &self,
        account_id: &str,
        header: &str,
    ) -> MailResult<Option<MessageDetail>> {
        let existing: Option<(String,)> = sqlx::query_as(
            "SELECT id FROM messages WHERE account_id = ? AND message_id_header = ? LIMIT 1",
        )
        .bind(account_id)
        .bind(header)
        .fetch_optional(&self.pool)
        .await?;
        match existing {
            Some((id,)) => Ok(Some(self.get_message(&id).await?)),
            None => Ok(None),
        }
    }

    /// Updates the stored UID for a message identified by its Message-ID header.
    /// Used when a sync re-encounters an already-stored message so the local
    /// max-UID watermark advances and we stop re-fetching it every poll.
    pub async fn set_uid_by_header(
        &self,
        account_id: &str,
        header: &str,
        uid: i64,
    ) -> MailResult<()> {
        sqlx::query("UPDATE messages SET uid = ? WHERE account_id = ? AND message_id_header = ?")
            .bind(uid)
            .bind(account_id)
            .bind(header)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Highest IMAP UID we have stored for an account. Used to fetch only new
    /// messages incrementally (`UID <last+1>:*`) instead of re-scanning INBOX.
    pub async fn max_uid_for_account(&self, account_id: &str) -> MailResult<Option<i64>> {
        let max: Option<i64> = sqlx::query_scalar(
            "SELECT MAX(uid) FROM messages WHERE account_id = ? AND uid IS NOT NULL",
        )
        .bind(account_id)
        .fetch_one(&self.pool)
        .await?;
        Ok(max)
    }

    /// Number of IMAP-UID-backed messages stored for an account (used to decide
    /// whether an initial history backfill is still needed).
    pub async fn count_uid_messages_for_account(&self, account_id: &str) -> MailResult<i64> {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM messages WHERE account_id = ? AND uid IS NOT NULL",
        )
        .bind(account_id)
        .fetch_one(&self.pool)
        .await?;
        Ok(count)
    }

    /// All IMAP UIDs stored for an account (used for full-sync diffing).
    pub async fn uids_for_account(&self, account_id: &str) -> MailResult<Vec<i64>> {
        let rows: Vec<(i64,)> =
            sqlx::query_as("SELECT uid FROM messages WHERE account_id = ? AND uid IS NOT NULL")
                .bind(account_id)
                .fetch_all(&self.pool)
                .await?;
        Ok(rows.into_iter().map(|r| r.0).collect())
    }

    pub async fn get_folder(&self, account_id: &str, folder_id: &str) -> MailResult<Folder> {
        let folders = self.list_folders(account_id).await?;
        folders
            .into_iter()
            .find(|f| f.id == folder_id)
            .ok_or_else(|| MailError::NotFound(format!("Folder {folder_id}")))
    }

    /// Highest UID stored in a specific folder (per-folder incremental sync).
    pub async fn max_uid_for_folder(&self, folder_id: &str) -> MailResult<Option<i64>> {
        let max: Option<i64> = sqlx::query_scalar(
            "SELECT MAX(uid) FROM messages WHERE folder_id = ? AND uid IS NOT NULL",
        )
        .bind(folder_id)
        .fetch_one(&self.pool)
        .await?;
        Ok(max)
    }

    pub async fn count_uid_messages_in_folder(&self, folder_id: &str) -> MailResult<i64> {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM messages WHERE folder_id = ? AND uid IS NOT NULL",
        )
        .bind(folder_id)
        .fetch_one(&self.pool)
        .await?;
        Ok(count)
    }

    pub async fn uids_for_folder(&self, folder_id: &str) -> MailResult<Vec<i64>> {
        let rows: Vec<(i64,)> =
            sqlx::query_as("SELECT uid FROM messages WHERE folder_id = ? AND uid IS NOT NULL")
                .bind(folder_id)
                .fetch_all(&self.pool)
                .await?;
        Ok(rows.into_iter().map(|r| r.0).collect())
    }

    /// Returns `(folder_remote_name, uid)` for each message that has an IMAP UID,
    /// so flag changes can be pushed back to the mail server.
    pub async fn imap_refs_for_messages(
        &self,
        message_ids: &[String],
    ) -> MailResult<Vec<(String, i64)>> {
        let mut refs = Vec::new();
        for id in message_ids {
            let row: Option<(String, i64)> = sqlx::query_as(
                r#"
                SELECT f.remote_name, m.uid
                FROM messages m
                JOIN folders f ON f.id = m.folder_id
                WHERE m.id = ? AND m.uid IS NOT NULL
                "#,
            )
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
            if let Some(r) = row {
                refs.push(r);
            }
        }
        Ok(refs)
    }

    pub async fn get_message(&self, message_id: &str) -> MailResult<MessageDetail> {
        let row = sqlx::query(
            r#"
            SELECT id, account_id, folder_id, thread_id, message_id_header, in_reply_to,
                   from_name, from_addr, to_addrs_json, cc_addrs_json, subject, snippet,
                   body_text, body_html, date_ts, is_read, is_starred, has_attachments, labels_json
            FROM messages
            WHERE id = ?
            "#,
        )
        .bind(message_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| MailError::NotFound(format!("Message {message_id}")))?;

        let att_rows = sqlx::query(
            "SELECT id, message_id, filename, content_type, size_bytes FROM attachments WHERE message_id = ?",
        )
        .bind(message_id)
        .fetch_all(&self.pool)
        .await?;

        let attachments = att_rows
            .into_iter()
            .map(|a| AttachmentMeta {
                id: a.get("id"),
                message_id: a.get("message_id"),
                filename: a.get("filename"),
                content_type: a.get("content_type"),
                size_bytes: a.get("size_bytes"),
            })
            .collect();

        Ok(MessageDetail {
            id: row.get("id"),
            account_id: row.get("account_id"),
            folder_id: row.get("folder_id"),
            thread_id: row.get("thread_id"),
            message_id_header: row.get("message_id_header"),
            in_reply_to: row.get("in_reply_to"),
            from_name: row.get("from_name"),
            from_addr: row.get("from_addr"),
            to_addrs: serde_json::from_str(row.get("to_addrs_json")).unwrap_or_default(),
            cc_addrs: serde_json::from_str(row.get("cc_addrs_json")).unwrap_or_default(),
            subject: row.get("subject"),
            snippet: row.get("snippet"),
            body_text: row.get("body_text"),
            body_html: row.get("body_html"),
            date_ts: row.get("date_ts"),
            is_read: row.get::<i64, _>("is_read") != 0,
            is_starred: row.get::<i64, _>("is_starred") != 0,
            has_attachments: row.get::<i64, _>("has_attachments") != 0,
            labels: serde_json::from_str(row.get("labels_json")).unwrap_or_default(),
            attachments,
        })
    }

    pub async fn set_read_status(
        &self,
        message_ids: &[String],
        is_read: bool,
    ) -> MailResult<usize> {
        if message_ids.is_empty() {
            return Ok(0);
        }
        let flag = if is_read { 1i64 } else { 0i64 };
        let mut tx = self.pool.begin().await?;
        let mut count = 0usize;
        for id in message_ids {
            let res = sqlx::query("UPDATE messages SET is_read = ? WHERE id = ?")
                .bind(flag)
                .bind(id)
                .execute(&mut *tx)
                .await?;
            count += res.rows_affected() as usize;
        }
        tx.commit().await?;
        Ok(count)
    }

    /// Returns all message ids in a folder (used for IMAP flag sync).
    pub async fn message_ids_in_folder(&self, folder_id: &str) -> MailResult<Vec<String>> {
        let rows: Vec<(String,)> = sqlx::query_as("SELECT id FROM messages WHERE folder_id = ?")
            .bind(folder_id)
            .fetch_all(&self.pool)
            .await?;
        Ok(rows.into_iter().map(|r| r.0).collect())
    }

    pub async fn mark_folder_all_read(&self, folder_id: &str) -> MailResult<usize> {
        let res =
            sqlx::query("UPDATE messages SET is_read = 1 WHERE folder_id = ? AND is_read = 0")
                .bind(folder_id)
                .execute(&self.pool)
                .await?;
        Ok(res.rows_affected() as usize)
    }

    pub async fn set_starred(&self, message_ids: &[String], is_starred: bool) -> MailResult<usize> {
        if message_ids.is_empty() {
            return Ok(0);
        }
        let flag = if is_starred { 1i64 } else { 0i64 };
        let mut tx = self.pool.begin().await?;
        let mut count = 0usize;
        for id in message_ids {
            let res = sqlx::query("UPDATE messages SET is_starred = ? WHERE id = ?")
                .bind(flag)
                .bind(id)
                .execute(&mut *tx)
                .await?;
            count += res.rows_affected() as usize;
        }
        tx.commit().await?;
        Ok(count)
    }

    pub async fn move_messages(
        &self,
        message_ids: &[String],
        target_folder_id: &str,
    ) -> MailResult<usize> {
        if message_ids.is_empty() {
            return Ok(0);
        }
        let mut tx = self.pool.begin().await?;
        let mut count = 0usize;
        for id in message_ids {
            let res = sqlx::query("UPDATE messages SET folder_id = ? WHERE id = ?")
                .bind(target_folder_id)
                .bind(id)
                .execute(&mut *tx)
                .await?;
            count += res.rows_affected() as usize;
        }
        tx.commit().await?;
        Ok(count)
    }

    pub async fn delete_messages(
        &self,
        account_id: &str,
        message_ids: &[String],
    ) -> MailResult<usize> {
        if message_ids.is_empty() {
            return Ok(0);
        }
        let trash = self
            .get_folder_by_role(account_id, FolderRole::Trash)
            .await?;
        let mut tx = self.pool.begin().await?;
        let mut count = 0usize;
        for id in message_ids {
            let row = sqlx::query("SELECT folder_id FROM messages WHERE id = ?")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?;
            if let Some(r) = row {
                let current_folder: String = r.get("folder_id");
                if current_folder == trash.id {
                    let res = sqlx::query("DELETE FROM messages WHERE id = ?")
                        .bind(id)
                        .execute(&mut *tx)
                        .await?;
                    count += res.rows_affected() as usize;
                } else {
                    let res = sqlx::query("UPDATE messages SET folder_id = ? WHERE id = ?")
                        .bind(&trash.id)
                        .bind(id)
                        .execute(&mut *tx)
                        .await?;
                    count += res.rows_affected() as usize;
                }
            }
        }
        tx.commit().await?;
        Ok(count)
    }

    pub async fn add_label(&self, message_id: &str, label: &str) -> MailResult<()> {
        let msg = self.get_message(message_id).await?;
        let mut labels = msg.labels;
        if !labels.iter().any(|l| l.eq_ignore_ascii_case(label)) {
            labels.push(label.to_string());
            let json = serde_json::to_string(&labels)?;
            sqlx::query("UPDATE messages SET labels_json = ? WHERE id = ?")
                .bind(json)
                .bind(message_id)
                .execute(&self.pool)
                .await?;
        }
        Ok(())
    }

    // ─── Rules ───────────────────────────────────────────────────────────────

    pub async fn list_rules(&self, account_id: &str) -> MailResult<Vec<MailRule>> {
        let rows = sqlx::query(
            "SELECT id, account_id, name, enabled, priority, match_mode, conditions_json, actions_json, created_at FROM rules WHERE account_id = ? ORDER BY priority ASC, created_at ASC",
        )
        .bind(account_id)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows
            .into_iter()
            .map(|r| {
                let mode_str: String = r.get("match_mode");
                let match_mode = if mode_str == "any" {
                    RuleMatchMode::Any
                } else {
                    RuleMatchMode::All
                };
                let conditions: Vec<RuleCondition> =
                    serde_json::from_str(r.get("conditions_json")).unwrap_or_default();
                let actions: Vec<RuleAction> =
                    serde_json::from_str(r.get("actions_json")).unwrap_or_default();
                MailRule {
                    id: r.get("id"),
                    account_id: r.get("account_id"),
                    name: r.get("name"),
                    enabled: r.get::<i64, _>("enabled") != 0,
                    priority: r.get("priority"),
                    match_mode,
                    conditions,
                    actions,
                    created_at: r.get("created_at"),
                }
            })
            .collect())
    }

    pub async fn create_rule(&self, input: CreateRuleInput) -> MailResult<MailRule> {
        if input.name.trim().is_empty() {
            return Err(MailError::Validation("Rule name cannot be empty".into()));
        }
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().timestamp();
        let mode_str = match input.match_mode {
            RuleMatchMode::All => "all",
            RuleMatchMode::Any => "any",
        };
        let cond_json = serde_json::to_string(&input.conditions)?;
        let act_json = serde_json::to_string(&input.actions)?;

        sqlx::query(
            "INSERT INTO rules (id, account_id, name, enabled, priority, match_mode, conditions_json, actions_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(&input.account_id)
        .bind(input.name.trim())
        .bind(if input.enabled { 1i64 } else { 0i64 })
        .bind(input.priority)
        .bind(mode_str)
        .bind(cond_json)
        .bind(act_json)
        .bind(now)
        .execute(&self.pool)
        .await?;

        let rules = self.list_rules(&input.account_id).await?;
        rules
            .into_iter()
            .find(|r| r.id == id)
            .ok_or_else(|| MailError::NotFound(id))
    }

    pub async fn toggle_rule(&self, rule_id: &str, enabled: bool) -> MailResult<()> {
        let res = sqlx::query("UPDATE rules SET enabled = ? WHERE id = ?")
            .bind(if enabled { 1i64 } else { 0i64 })
            .bind(rule_id)
            .execute(&self.pool)
            .await?;
        if res.rows_affected() == 0 {
            return Err(MailError::NotFound(format!("Rule {rule_id}")));
        }
        Ok(())
    }

    pub async fn delete_rule(&self, rule_id: &str) -> MailResult<()> {
        let res = sqlx::query("DELETE FROM rules WHERE id = ?")
            .bind(rule_id)
            .execute(&self.pool)
            .await?;
        if res.rows_affected() == 0 {
            return Err(MailError::NotFound(format!("Rule {rule_id}")));
        }
        Ok(())
    }
}

fn row_to_integration(r: &sqlx::sqlite::SqliteRow) -> IntegrationRecord {
    let raw: String = r.get("config_json");
    let config = serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({}));
    IntegrationRecord {
        id: r.get("id"),
        connected: r.get::<i64, _>("connected") != 0,
        config,
        updated_at: r.get("updated_at"),
    }
}

fn row_to_account(r: &sqlx::sqlite::SqliteRow) -> Account {
    Account {
        id: r.get("id"),
        name: r.get("name"),
        email: r.get("email"),
        kind: AccountKind::from_str(r.get("kind")),
        imap_host: r.get("imap_host"),
        imap_port: r.get::<Option<i64>, _>("imap_port").map(|p| p as u16),
        smtp_host: r.get("smtp_host"),
        smtp_port: r.get::<Option<i64>, _>("smtp_port").map(|p| p as u16),
        username: r.get("username"),
        password: r.get("password"),
        use_tls: r.get::<i64, _>("use_tls") != 0,
        created_at: r.get("created_at"),
    }
}

fn row_to_scheduled(
    r: &sqlx::sqlite::SqliteRow,
    attachments: Vec<ScheduledAttachmentMeta>,
) -> ScheduledMessage {
    ScheduledMessage {
        id: r.get("id"),
        account_id: r.get("account_id"),
        to_addrs: serde_json::from_str(&r.get::<String, _>("to_addrs_json")).unwrap_or_default(),
        cc_addrs: serde_json::from_str(&r.get::<String, _>("cc_addrs_json")).unwrap_or_default(),
        subject: r.get("subject"),
        body_text: r.get("body_text"),
        body_html: r.get("body_html"),
        in_reply_to: r.get("in_reply_to"),
        thread_id: r.get("thread_id"),
        send_at: r.get("send_at"),
        status: r.get("status"),
        error: r.get("error"),
        created_at: r.get("created_at"),
        attachments,
    }
}

fn row_to_summary(r: &sqlx::sqlite::SqliteRow) -> MessageSummary {
    MessageSummary {
        id: r.get("id"),
        account_id: r.get("account_id"),
        folder_id: r.get("folder_id"),
        thread_id: r.get("thread_id"),
        message_id_header: r.get("message_id_header"),
        from_name: r.get("from_name"),
        from_addr: r.get("from_addr"),
        to_addrs: serde_json::from_str(r.get("to_addrs_json")).unwrap_or_default(),
        subject: r.get("subject"),
        snippet: r.get("snippet"),
        date_ts: r.get("date_ts"),
        is_read: r.get::<i64, _>("is_read") != 0,
        is_starred: r.get::<i64, _>("is_starred") != 0,
        has_attachments: r.get::<i64, _>("has_attachments") != 0,
        labels: serde_json::from_str(r.get("labels_json")).unwrap_or_default(),
    }
}

fn strip_op(tok: &str, prefix: &str) -> Option<String> {
    if tok.len() > prefix.len() && tok[..prefix.len()].eq_ignore_ascii_case(prefix) {
        let rest = tok[prefix.len()..].trim_matches('"');
        if !rest.is_empty() {
            return Some(rest.to_string());
        }
    }
    None
}

fn parse_date_to_ts(v: &str, end_of_day: bool) -> Option<i64> {
    let d = chrono::NaiveDate::parse_from_str(v, "%Y-%m-%d").ok()?;
    let dt = if end_of_day {
        d.and_hms_opt(23, 59, 59)?
    } else {
        d.and_hms_opt(0, 0, 0)?
    };
    Some(dt.and_utc().timestamp())
}

fn make_snippet(body: &str) -> String {
    let clean: String = body.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut chars = clean.chars();
    let snippet: String = chars.by_ref().take(140).collect();
    if chars.next().is_some() {
        format!("{snippet}...")
    } else {
        snippet
    }
}

impl MailStore {
    pub async fn record_agent_audit(&self, entry: &AgentAuditEntry) -> MailResult<()> {
        sqlx::query(
            r#"
            INSERT INTO agent_audit_log
                (id, session_id, account_id, message_id, tool_name, input_summary, result_summary, approved_by, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            "#,
        )
        .bind(&entry.id)
        .bind(&entry.session_id)
        .bind(&entry.account_id)
        .bind(&entry.message_id)
        .bind(&entry.tool_name)
        .bind(&entry.input_summary)
        .bind(&entry.result_summary)
        .bind(&entry.approved_by)
        .bind(entry.created_at)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn save_agent_memory(
        &self,
        account_id: Option<&str>,
        contact_email: &str,
        content: &str,
    ) -> MailResult<()> {
        let email = contact_email.trim().to_ascii_lowercase();
        let now = Utc::now().timestamp();
        sqlx::query(
            r#"
            INSERT INTO agent_memory (id, account_id, contact_email, content, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(account_id, contact_email)
            DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at
            "#,
        )
        .bind(Uuid::new_v4().to_string())
        .bind(account_id)
        .bind(&email)
        .bind(content)
        .bind(now)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn get_agent_memory(
        &self,
        account_id: Option<&str>,
        contact_email: Option<&str>,
        limit: i64,
    ) -> MailResult<Vec<AgentMemoryEntry>> {
        let rows = sqlx::query_as::<_, AgentMemoryEntry>(
            r#"
            SELECT id, account_id, contact_email, content, updated_at
            FROM agent_memory
            ORDER BY updated_at DESC
            LIMIT 200
            "#,
        )
        .fetch_all(&self.pool)
        .await?;
        let email_filter = contact_email.map(|e| e.trim().to_ascii_lowercase());
        let filtered = rows
            .into_iter()
            .filter(|r| {
                account_id
                    .map(|a| r.account_id.as_deref() == Some(a))
                    .unwrap_or(true)
                    && email_filter
                        .as_ref()
                        .map(|e| r.contact_email.as_deref() == Some(e.as_str()))
                        .unwrap_or(true)
            })
            .take(limit.clamp(1, 100) as usize)
            .collect();
        Ok(filtered)
    }

    pub async fn list_agent_audit(&self, limit: i64) -> MailResult<Vec<AgentAuditEntry>> {
        let rows = sqlx::query_as::<_, AgentAuditEntry>(
            r#"
            SELECT id, session_id, account_id, message_id, tool_name,
                   input_summary, result_summary, approved_by, created_at
            FROM agent_audit_log
            ORDER BY created_at DESC
            LIMIT ?
            "#,
        )
        .bind(limit.clamp(1, 500))
        .fetch_all(&self.pool)
        .await?;
        Ok(rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{NewAttachmentRecord, RuleField, RuleOperator};

    #[tokio::test]
    async fn test_integration_settings_persist() {
        let store = MailStore::open_in_memory().await.unwrap();
        assert!(store.list_integrations().await.unwrap().is_empty());

        let config = serde_json::json!({ "webhook_url": "https://hooks.slack.com/services/test" });
        let saved = store
            .save_integration("slack", true, &config)
            .await
            .unwrap();
        assert!(saved.connected);

        let list = store.list_integrations().await.unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, "slack");
        assert_eq!(
            list[0].config["webhook_url"],
            "https://hooks.slack.com/services/test"
        );

        store
            .save_integration("slack", false, &config)
            .await
            .unwrap();
        let rec = store.get_integration("slack").await.unwrap().unwrap();
        assert!(!rec.connected);
        assert_eq!(rec.config["webhook_url"], config["webhook_url"]);
    }

    #[tokio::test]
    async fn test_account_folders_messages_and_fts_search() {
        let store = MailStore::open_in_memory().await.unwrap();
        let account = store
            .create_account(CreateAccountInput {
                name: "Test".into(),
                email: "test@example.com".into(),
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

        let folders = store.list_folders(&account.id).await.unwrap();
        assert_eq!(folders.len(), 6);
        let inbox = folders
            .iter()
            .find(|f| f.role == FolderRole::Inbox)
            .unwrap();

        let msg = store
            .insert_message(NewMessageRecord {
                id: Uuid::new_v4().to_string(),
                account_id: account.id.clone(),
                folder_id: inbox.id.clone(),
                thread_id: "thread-1".into(),
                uid: Some(1),
                message_id_header: Some("<msg1@example.com>".into()),
                in_reply_to: None,
                from_name: "Alice".into(),
                from_addr: "alice@rust-lang.org".into(),
                to_addrs: vec!["test@example.com".into()],
                cc_addrs: vec![],
                subject: "Quarterly Rust Performance Review".into(),
                body_text: "Our memory usage dropped to 38MB using SQLite FTS5.".into(),
                body_html: None,
                date_ts: 1700000000,
                is_read: false,
                is_starred: false,
                labels: vec!["engineering".into()],
                attachments: vec![NewAttachmentRecord {
                    filename: "metrics.csv".into(),
                    content_type: "text/csv".into(),
                    size_bytes: 12,
                    data: b"ram,38mb\n".to_vec(),
                }],
            })
            .await
            .unwrap();

        assert!(!msg.is_read);
        assert!(msg.has_attachments);

        let found = store
            .search_messages(&account.id, "FTS5", 20)
            .await
            .unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id, msg.id);

        let updated = store
            .set_read_status(std::slice::from_ref(&msg.id), true)
            .await
            .unwrap();
        assert_eq!(updated, 1);

        let folders_after = store.list_folders(&account.id).await.unwrap();
        let inbox_after = folders_after.iter().find(|f| f.id == inbox.id).unwrap();
        assert_eq!(inbox_after.unread_count, 0);
    }

    #[tokio::test]
    async fn test_rules_crud() {
        let store = MailStore::open_in_memory().await.unwrap();
        let account = store
            .create_account(CreateAccountInput {
                name: "Test".into(),
                email: "rules@example.com".into(),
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

        let rule = store
            .create_rule(CreateRuleInput {
                account_id: account.id.clone(),
                name: "Auto Star GitHub".into(),
                enabled: true,
                priority: 1,
                match_mode: RuleMatchMode::All,
                conditions: vec![RuleCondition {
                    field: RuleField::From,
                    operator: RuleOperator::Contains,
                    value: "github.com".into(),
                }],
                actions: vec![RuleAction::Star, RuleAction::MarkAsRead],
            })
            .await
            .unwrap();

        assert_eq!(rule.name, "Auto Star GitHub");
        store.toggle_rule(&rule.id, false).await.unwrap();
        let rules = store.list_rules(&account.id).await.unwrap();
        assert!(!rules[0].enabled);
    }
    #[tokio::test]
    async fn test_agent_audit_log() {
        let store = MailStore::open_in_memory().await.unwrap();
        let entry = AgentAuditEntry {
            id: "audit-1".into(),
            session_id: Some("sess-1".into()),
            account_id: None,
            message_id: None,
            tool_name: "create_draft".into(),
            input_summary: "{}".into(),
            result_summary: "ok".into(),
            approved_by: "agent".into(),
            created_at: 1700000000,
        };
        store.record_agent_audit(&entry).await.unwrap();
        let rows = store.list_agent_audit(10).await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].tool_name, "create_draft");
        assert_eq!(rows[0].approved_by, "agent");
    }
}
