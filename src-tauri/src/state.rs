use std::path::PathBuf;
use std::sync::Arc;

use mail_agent_api::{AutoReplyHarness, HarnessRegistry, NoopAutoReplyHarness, SystemPromptConfig};
use mail_core::MailStore;
use mail_ws::EventBus;
use tokio::sync::RwLock;

use crate::agent::AgentRuntime;

pub struct AppState {
    pub store: MailStore,
    pub bus: EventBus,
    pub ws_url: String,
    pub agent_registry: Arc<RwLock<HarnessRegistry>>,
    pub auto_reply_harness: Arc<dyn AutoReplyHarness>,
    pub agent: Arc<AgentRuntime>,
}

impl AppState {
    pub fn new(store: MailStore, bus: EventBus, ws_url: String, data_dir: PathBuf) -> Self {
        let registry = HarnessRegistry::new(SystemPromptConfig::default());
        Self {
            store,
            bus,
            ws_url,
            agent_registry: Arc::new(RwLock::new(registry)),
            auto_reply_harness: Arc::new(NoopAutoReplyHarness),
            agent: Arc::new(AgentRuntime::new(data_dir)),
        }
    }
}
