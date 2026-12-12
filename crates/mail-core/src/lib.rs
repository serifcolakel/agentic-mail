pub mod db;
pub mod error;
pub mod models;
pub mod spam;

pub use db::MailStore;
pub use error::{MailError, MailResult};
pub use models::*;
pub use spam::{is_likely_spam, spam_score};
