use thiserror::Error;

#[derive(Debug, Error)]
pub enum MailError {
    #[error("Database error: {0}")]
    Database(#[from] sqlx::Error),

    #[error("Entity not found: {0}")]
    NotFound(String),

    #[error("Invalid input: {0}")]
    Validation(String),

    #[error("Sync error: {0}")]
    Sync(String),

    #[error("SMTP send error: {0}")]
    Send(String),

    #[error("Serialization error: {0}")]
    Serde(#[from] serde_json::Error),

    #[error("Internal error: {0}")]
    Internal(String),
}

pub type MailResult<T> = Result<T, MailError>;
