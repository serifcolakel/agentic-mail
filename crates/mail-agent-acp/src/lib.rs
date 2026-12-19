pub mod agents;
pub mod mcp;
pub mod session;

pub use agents::{
    check_agent, install_agent, kill_process_tree, list_agents, resolve_launch, AgentInfo,
    LaunchSpec,
};
pub use mcp::{is_npm_available, tool_definitions, MailToolHandler, McpServer};
pub use session::{
    AgentEvent, AgentSession, PermissionPolicy, PermissionRegistry, SessionStart, PROTOCOL_VERSION,
};
