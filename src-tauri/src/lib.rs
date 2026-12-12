pub mod commands;
pub mod state;

use mail_core::MailStore;
use mail_sync::{
    install_crypto_provider, seed_demo_account_if_empty, spawn_full_sync, spawn_imap_watcher,
    spawn_scheduler,
};
use mail_ws::{start_ws_server, EventBus};
use tauri::Manager;
use tracing_subscriber::EnvFilter;

use crate::state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Must run before any TLS connection (IMAP/SMTP) is attempted.
    install_crypto_provider();

    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app_data_dir");
            let db_path = data_dir.join("veloxmail.db");

            let (store, bus, ws_url) = tauri::async_runtime::block_on(async move {
                let store = MailStore::open(&db_path)
                    .await
                    .expect("failed to initialize SQLite MailStore");
                let _ = seed_demo_account_if_empty(&store).await;
                let accounts = store.list_accounts().await.unwrap_or_default();
                let bus = EventBus::new(256);
                let ws_url = start_ws_server(bus.clone(), 9477)
                    .await
                    .expect("failed to start WebSocket server");

                spawn_scheduler(store.clone(), bus.clone());

                for acc in accounts {
                    // Ensure every account's full history is synced automatically
                    // (cheap after the first run since only missing UIDs are fetched).
                    spawn_full_sync(store.clone(), bus.clone(), acc.clone());
                    spawn_imap_watcher(store.clone(), bus.clone(), acc);
                }

                (store, bus, ws_url)
            });

            app.manage(AppState::new(store, bus, ws_url));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_ws_url,
            commands::open_auth_window,
            commands::open_external_url,
            commands::open_notification_settings,
            commands::save_attachment,
            commands::get_attachment,
            commands::list_accounts,
            commands::create_account,
            commands::delete_account,
            commands::sync_account,
            commands::sync_full,
            commands::sync_all_full,
            commands::sync_folder,
            commands::sync_account_folders,
            commands::list_folders,
            commands::create_folder,
            commands::rename_folder,
            commands::delete_folder,
            commands::list_messages,
            commands::list_thread_messages,
            commands::list_contacts,
            commands::create_scheduled_message,
            commands::list_scheduled_messages,
            commands::get_scheduled_attachments,
            commands::update_scheduled_message,
            commands::delete_scheduled_message,
            commands::search_messages,
            commands::get_message,
            commands::set_messages_read,
            commands::mark_folder_all_read,
            commands::set_messages_starred,
            commands::move_messages,
            commands::delete_messages,
            commands::send_message,
            commands::save_draft_message,
            commands::list_rules,
            commands::create_rule,
            commands::toggle_rule,
            commands::delete_rule,
            commands::run_rules_on_folder,
            commands::simulate_incoming,
            commands::get_agent_config,
            commands::update_agent_config,
            commands::get_storage_stats,
            commands::vacuum_database,
        ])
        .run(tauri::generate_context!())
        .expect("error while running VeloxMail");
}
