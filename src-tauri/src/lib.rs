pub mod agent;
pub mod commands;
pub mod integrations;
pub mod state;

use mail_core::MailStore;
use mail_sync::{
    install_crypto_provider, seed_demo_account_if_empty, spawn_full_sync, spawn_imap_watcher,
    spawn_scheduler,
};
use mail_ws::{start_ws_server, EventBus};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};
use tauri_plugin_notification::NotificationExt;
use tracing_subscriber::EnvFilter;

use crate::state::AppState;

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Must run before any TLS connection (IMAP/SMTP) is attempted.
    install_crypto_provider();

    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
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

            let agent_runtime = std::sync::Arc::new(agent::AgentRuntime::new(data_dir.clone()));
            let initial_config = agent::load_agent_config(&data_dir);
            tauri::async_runtime::block_on(async {
                *agent_runtime.permission_policy.write().await =
                    initial_config.permission_policy.clone();
            });
            let acp_harness: std::sync::Arc<dyn mail_agent_api::AutoReplyHarness> =
                std::sync::Arc::new(agent::AcpAutoReplyHarness::new(
                    app.handle().clone(),
                    store.clone(),
                    bus.clone(),
                    agent_runtime.clone(),
                ));
            let state = AppState::new(
                store,
                bus,
                ws_url,
                agent_runtime,
                acp_harness.clone(),
                initial_config,
            );
            let auto_app = app.handle().clone();
            let auto_store = state.store.clone();
            let auto_bus = state.bus.clone();
            let auto_registry = state.agent_registry.clone();
            app.manage(state);
            agent::spawn_auto_reply_worker(
                auto_app,
                auto_store.clone(),
                auto_bus.clone(),
                auto_registry,
                acp_harness,
            );
            integrations::spawn_integration_worker(auto_store, auto_bus);

            // Keep running in the background: closing the window hides it to
            // the tray so watchers/scheduler keep syncing and notifying.
            let show_item = MenuItem::with_id(app, "show", "Show VeloxMail", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit VeloxMail", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&show_item, &quit_item])?;
            let _tray = TrayIconBuilder::with_id("velox-tray")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("VeloxMail")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                })
                .build(app)?;

            if let Some(window) = app.get_webview_window("main") {
                let w = window.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = w.hide();
                    }
                });
            }

            // Clicking a native notification ("tap") reveals the window and asks
            // the frontend to open the corresponding message.
            let action_handle = app.handle().clone();
            let _ = app.notification().on_action(move |action| {
                if action.action_id() == "tap" {
                    if let Some(mid) = action
                        .notification()
                        .and_then(|n| n.extra().get("message_id"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string())
                    {
                        show_main_window(&action_handle);
                        let _ = action_handle.emit_to("main", "open-message", mid);
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_ws_url,
            commands::open_auth_window,
            commands::open_external_url,
            commands::open_notification_settings,
            commands::send_desktop_notification,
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
            agent::list_agents,
            agent::check_agent,
            agent::install_agent,
            agent::agent_session_start,
            agent::agent_prompt,
            agent::agent_cancel,
            agent::agent_respond_permission,
            agent::agent_set_mode,
            agent::agent_set_config_option,
            agent::agent_session_stop,
            agent::list_agent_audit,
            integrations::list_integrations,
            integrations::save_integration,
            integrations::test_integration,
            integrations::run_integration_action,
        ])
        .build(tauri::generate_context!())
        .expect("error while building VeloxMail");

    app.run(|app_handle, event| {
        #[cfg(target_os = "macos")]
        {
            // Clicking the Dock icon while the window is hidden in the tray
            // triggers Reopen (applicationShouldHandleReopen); bring it back.
            if let tauri::RunEvent::Reopen { .. } = event {
                show_main_window(app_handle);
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (app_handle, event);
        }
    });
}
