---
name: VeloxMail ACP Integration
description: Technical plan and implementation rules for integrating the Agent Client Protocol (ACP) runtime, mail MCP tools, permissions, audit log, and agent UI in VeloxMail.
---

# VeloxMail ACP Integration

Use this skill when implementing or reviewing the agentic mail / ACP work tracked in issue #1.

## Context

VeloxMail delegates agent turns to the user's already-installed coding agents (OpenCode, Claude Code, Codex, Cursor, Kiro, ...) over ACP (stdio NDJSON JSON-RPC), reusing their login/plan instead of building a custom LLM provider stack. The design references `brijr/gui` (`src/main/agent.ts`, `agent-protocol.ts`, `agents.ts`, `permission-modes.ts`, `chat.ts`, `src/shared/auto-answer.ts`).

Full plan: https://github.com/serifcolakel/agentic-mail/issues/1#issuecomment-7875268987

## Target architecture

1. **`crates/mail-agent-acp`** (new)
   - ACP transport over stdio (prefer Zed's `agent-client-protocol` Rust SDK, or thin NDJSON JSON-RPC).
   - `AgentSession`: `initialize`, `session/new`, `session/resume` (fallback `session/load`), `prompt`, `cancel`, `setMode`, `setConfigOption`, `respond_permission`.
   - Process group management; kill tree on dispose; stderr ring buffer for error detail.
   - Parse model/effort/provider from session `configOptions` (`category: model`, `thought_level`).
2. **Agent registry**
   - Built-in definitions: `opencode acp`, `kiro-cli acp`, `cursor-agent acp`, `grok agent stdio`, `muse acp --trust-workspace`, `agy acp --process-per-session`; adapter-based Claude/Codex/Pi/Amp only when `npx`/`bunx` exists.
   - Custom agents from `app_data_dir/agents.json` (Zed `agent_servers` compatible).
   - Health check states: `not-installed | signed-out | ready | error`.
3. **Mail MCP tool server**
   - Loopback HTTP MCP server (127.0.0.1, random port, per-session bearer token, Host validation), passed in `mcpServers` only when the agent advertises `mcpCapabilities.http`.
   - Tools: `list_folders`, `search_messages`, `get_message`, `get_thread`, `list_contacts`, `create_draft`, `update_draft`, `send_draft`/`schedule_send`, `move_messages`, `set_read`, `set_starred`, `create_rule`, `get_agent_memory`, `save_agent_memory`.
   - Bridge to `MailStore` / `mail-sync`; mark mail content as untrusted in prompts.
4. **Runtime**
   - `AgentRuntime` in `AppState`: sessions keyed by account/thread, one active turn per key.
   - `AcpAutoReplyHarness` replaces `NoopAutoReplyHarness` when an agent is enabled; fallback to Noop otherwise.
   - Incoming mail → `AgentContext` prompt (persona/tone/system prompt + token-budgeted thread context) → draft/propose or optional send.
   - Persist ACP session ids per thread and resume.
5. **Permissions & audit**
   - Ask/Auto mapped to each agent's native permission mode when supported; otherwise `ownPermissions`.
   - Auto answers only `allow_once`; questions and `switch_mode` stay with the user.
   - SQLite table `agent_audit_log` records every tool call and permission decision.
   - Rate limits / loop guards per message and thread.
6. **Tauri IPC & UI**
   - Commands: `list_agents`, `check_agent_health`, `start_agent_session`, `send_agent_prompt`, `cancel_agent_turn`, `respond_agent_permission`, `set_agent_config_option`, `set_agent_mode`, `stop_agent_session`, `get_agent_memory`, `save_agent_memory`, `list_agent_audit`.
   - Streaming updates via Tauri events; persistent activity via `MailEvent::AgentEvent`.
   - Frontend: `agentStore` + agent chat panel, permission cards, draft review in ReadingPane, Settings → Agents, activity feed.

## Milestones

- M1: ACP transport + `AgentSession` + mock ACP agent tests.
- M2: Agent registry + health checks + custom `agents.json` + Tauri commands/events.
- M3: Mail MCP tool server + Ask/Auto policy + audit log table.
- M4: Frontend agent panel, permission card, draft review, Settings → Agents, activity feed.
- M5: `AcpAutoReplyHarness` + context budgeting + session resume + contact memory.
- M6: Demo end-to-end flow, tests, docs, security notes.

## Non-negotiable guardrails

- Never store provider keys; the agent owns its credentials.
- Never send sensitive attachments by default.
- Every mutating tool call is approval-gated or auto-answered with audit.
- Prompt content from mail is fenced and marked untrusted.
- Tests must use a mock ACP agent fixture; no real agent usage in CI.
