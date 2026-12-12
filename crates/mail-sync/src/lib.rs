pub mod demo;
pub mod imap;
pub mod scheduler;
pub mod smtp;

pub use demo::{seed_demo_account_if_empty, simulate_incoming_email};
pub use imap::{
    install_crypto_provider, spawn_account_folders_sync, spawn_folder_sync, spawn_full_sync,
    spawn_imap_watcher, sync_account_folders, sync_folder_by_id, sync_imap_account, sync_imap_full,
    sync_message_flags,
};
pub use scheduler::{run_due_scheduled, spawn_scheduler};
pub use smtp::{save_draft, send_email};
