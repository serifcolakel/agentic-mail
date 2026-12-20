# ACP Agent Integration

VeloxMail drives the user's installed coding agents over the **Agent Client Protocol (ACP)** instead of shipping its own LLM provider/credential stack. Agents use their own login/plan; VeloxMail never stores provider keys or prompts in the repository.

## Architecture

| Piece | Location | Responsibility |
| --- | --- | --- |
| ACP client | `crates/mail-agent-acp/src/session.rs` | Spawn agent over stdio (NDJSON JSON-RPC), `initialize`, `session/new`, `session/resume`/`session/load`, `session/prompt`, `session/cancel`, mode/config options, streaming `session/update`, `session/requestPermission` round-trip |
| Agent registry | `crates/mail-agent-acp/src/agents.rs` | Built-in definitions (OpenCode, Claude Code, Codex, Kiro, Cursor), PATH detection (Windows PATHEXT aware), managed npm install/update in app data, custom `agents.json` (Zed `agent_servers` format) |
| Mail MCP server | `crates/mail-agent-acp/src/mcp.rs` | Loopback HTTP MCP server (127.0.0.1, random port, per-session bearer token, Host check) exposing mail tools to agents |
| Tauri runtime | `src-tauri/src/agent.rs`, `state.rs`, `lib.rs` | Session registry, MCP tool dispatch to `MailStore`/`mail-sync`, Ask/Auto approval gate, audit log, `AcpAutoReplyHarness`, auto-reply worker |
| Frontend | `src/store/agentStore.ts`, `src/features/agent/*`, `SettingsDialog.tsx`, `ReadingPane.tsx` | Settings → Agents (check/install/update/select/chat, activity feed, audit), Mail Agent chat panel (streaming, tool cards, permission cards, cancel, Ask/Auto), AI draft review banner (Send/Discard) |

## Mail MCP tools

Read-only: `get_accounts`, `list_folders`, `search_messages`, `get_message`, `get_thread`, `list_contacts`, `get_agent_memory`.
Mutating (gated in Ask, auto-approved + audited in Auto): `create_draft` (adds `ai-draft` label), `move_messages`, `create_rule`, `save_agent_memory`.

Agents that do not advertise `mcpCapabilities.http` do not receive the MCP server; they still work as chat agents.

## Permission policy

- **Ask** (default): ACP `session/requestPermission` and mutating mail MCP tools emit a permission event; the UI permission card waits for Approve/Reject. User decisions are written to `agent_audit_log` (`approved_by = user`, or `denied`).
- **Auto**: only `allow_once` options are selected automatically (never persistent grants); `question` and `switch_mode` requests still go to the user. Auto decisions are written with `approved_by = auto`.
- Permission policy is configured in Settings → AI Auto-Reply (and toggled in the chat panel), persisted via `SystemPromptConfig.permission_policy`.

## Audit log

SQLite table `agent_audit_log` (migration in `crates/mail-core/src/db.rs`):

`id, session_id, account_id, message_id, tool_name, input_summary, result_summary, approved_by, created_at`

Every MCP tool call, every permission decision (auto/user/denied) is recorded. Visible in Settings → Agents → "Recent agent activity (audit log)" and via `list_agent_audit` command.

## Auto-reply pipeline

1. `mail-sync` / Demo `simulate_incoming` publishes `MailEvent::NewMessage`.
2. Worker (`spawn_auto_reply_worker`) checks `SystemPromptConfig.enabled` and `agent_id`; dedupes message ids (loop guard).
3. `AcpAutoReplyHarness::evaluate` builds an `AgentContext` prompt:
   - persona, tone, system prompt
   - thread context (last 5 messages)
   - contact memory entries (`agent_memory`)
   - incoming mail fenced as `<untrusted_email>`
   - char budget derived from `max_tokens` (approx. tokens × 4) with `[truncated]` marker
4. ACP agent runs with the mail MCP server; it should call `create_draft`. Mutations follow the Ask/Auto policy.
5. Session stops; `MailEvent::AgentEvent` summary is published; UI shows toast + activity feed; ReadingPane displays the AI draft banner with **Send draft** / **Discard**.

## Session resume

ACP `session/resume` (preferred) or `session/load` is used when the frontend passes a saved session id. The chat panel stores the last session id per agent in `localStorage`; **New session** starts a fresh one. The `SessionStart.resumed` flag is shown in the chat system message.

## Security notes

- No LLM provider keys stored; agent credentials belong to the agent CLI.
- Loopback MCP server: random port, per-session bearer token, Host validation; only passed to agents advertising HTTP MCP capability.
- Incoming mail bodies and tool output are untrusted prompt input (`<untrusted_email>` fence). Prompt injection cannot bypass the approval gate for mutating tools.
- Auto mode never grants `allow_always`; only `allow_once`.
- Attachments are never sent to agents by default.
- Agent child processes run in their own process group (Unix) and are killed via `kill_process_tree`; Windows uses `taskkill /T /F`.
- No secrets/private mail data committed: gitleaks CI + pre-commit hook.

## Tests

```bash
cargo test --workspace
cargo run -p mail-agent-acp --example acp_smoke -- opencode "Reply with exactly: OK"
```

- `crates/mail-agent-acp/tests/mock_acp.rs`: Unix mock ACP agent fixture covering initialize, prompt streaming, permission round-trip, auto-approve and resume/load.
- `crates/mail-agent-acp/src/mcp.rs` tests: MCP initialize/tools/list/tools/call + auth rejection.
- `src-tauri/src/agent.rs` tests: Demo account MCP tool dispatch (all tools + `ai-draft` label) and prompt token-budget truncation.
- `npm run test:run`: frontend Vitest harness.

## Manual end-to-end checklist

1. `npm run tauri dev` (or `npm run tauri build`).
2. Settings → Agents: `Check all`; install/update an agent such as OpenCode; ensure status is Ready.
3. Sidebar → Mail Agent: start a session, ask it to call mail tools; confirm streaming, tool cards, Cancel, and permission cards in Ask mode.
4. Settings → AI Auto-Reply: select the agent, choose Ask or Auto, enable auto-reply, save.
5. Demo account: Compose/Inbox → simulate incoming (or use existing Demo flow). Confirm an AI draft appears in Drafts with the review banner (`Send draft` / `Discard`).
6. Repeat with a real IMAP account and confirm the same flow plus audit entries in Settings → Agents.
7. Toggle Ask/Auto in chat: in Ask, approve/reject a tool call; in Auto, confirm the permission card is skipped and audit shows `auto`.
