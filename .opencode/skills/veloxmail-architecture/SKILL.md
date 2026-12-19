---
name: VeloxMail Architecture
description: Codebase map, crates, Tauri commands, frontend structure, events, data model and build/test commands for VeloxMail.
---

# VeloxMail Architecture

Use this skill when exploring or modifying the VeloxMail codebase.

## Stack

- Desktop shell: Tauri v2 (`src-tauri/`)
- Backend: Rust workspace (`crates/`, `src-tauri/`)
- Database: SQLite via `sqlx`, WAL mode, FTS5
- Frontend: React 19 + TypeScript + Vite + Zustand + Tailwind v4
- Events: local WebSocket hub (`mail-ws`) on port 9477 + Tauri events

## Workspace map

```
crates/
  mail-core/       SQLite store (db.rs), models, error, spam heuristic
  mail-sync/       IMAP sync, SMTP send, scheduler, demo seeding
  mail-rules/      Rule engine
  mail-ws/         EventBus + WebSocket server + MailEvent enum
  mail-agent-api/  Agent harness scaffold (SystemPromptConfig, traits, registry, Noop harness)
src-tauri/         Tauri app, commands.rs, state.rs, app entry lib.rs
src/               React app
  components/      AppLogo, Tooltip, AccountSwitcher, SplashScreen, CommandPalette
  features/mail/   Sidebar, MessageList, ReadingPane, EmailBody, AttachmentPreview
  features/compose/ ComposeModal, ScheduledModal
  features/integrations/ SettingsDialog
  store/           useMailStore (mail state, WS, prefs)
  providers/       TauriMailClient (invoke wrappers), mailClient interface
  lib/             palette, mailClient
```

## Key backend facts

- `AppState` (`src-tauri/src/state.rs`): `store: MailStore`, `bus: EventBus`, `ws_url`, `agent_registry: Arc<RwLock<HarnessRegistry>>`, `auto_reply_harness: Arc<dyn AutoReplyHarness>`.
- Tauri commands live in `src-tauri/src/commands.rs` and are registered in `src-tauri/src/lib.rs`.
- `MailEvent` (`crates/mail-ws/src/lib.rs`) includes `NewMessage`, `MessagesUpdated`, `FolderUpdated`, `RuleExecuted`, `SyncStatus`, `AgentEvent`, `ScheduledUpdated`, `Heartbeat`.
- Agent config commands: `get_agent_config`, `update_agent_config`.
- Demo mail: `seed_demo_account_if_empty`, `simulate_incoming`.

## Frontend conventions

- Add Tauri commands to `src/providers/TauriMailClient.ts` and the `MailClient` interface in `src/lib/mailClient.ts`, plus types in `src/types.ts`.
- State lives in Zustand stores under `src/store/`; keep async flows in store actions.
- Existing UI uses CSS variables (`--bg-canvas`, `--accent`, ...), glassmorphism panels, and `lucide-react` icons.
- No comments unless necessary; match surrounding style.

## Commands

```bash
npm run dev            # Vite dev server
npm run tauri dev      # full desktop app
npm run build          # tsc + vite build
cargo check --workspace
cargo test --workspace
```

## Rules

- Read `AGENTS.md` and relevant skills before starting.
- Reload data after mutations via the store/WS pattern already in use.
- Do not mark mail read on the server during sync fetches (use `BODY.PEEK[]`).
- HTML mail renders only in the sandboxed iframe; keep scripts stripped and remote images blocked by default.
- Mutating agent/mail actions must be auditable and approval-gated.
