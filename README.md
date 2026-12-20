# VeloxMail (agentic-mail)

A fast, local-first desktop mail client built with **Tauri v2 + Rust** and **React + TypeScript**.
VeloxMail syncs your IMAP accounts to a local SQLite database, renders mail in a sandboxed
viewer, and streams updates to the UI over a WebSocket hub.

> Paper & Coffee — settling your inbox.

## Screenshots

![VeloxMail dashboard](docs/screenshots/dashboard-first.png)

![VeloxMail dashboard — message view](docs/screenshots/dashboard-second.png)

> Personal details are blurred for privacy.

## Features

- **Multi-account IMAP / SMTP** — Gmail, Outlook, iCloud, Yahoo and custom servers.
- **Local-first storage** — messages, folders, attachments and FTS search live in SQLite.
- **Real-time updates** — a background IMAP watcher publishes events over a local WebSocket
  server; the UI refreshes live without polling the server.
- **Incremental + full sync** — UID-based incremental fetch, history backfill, and a
  `BODY.PEEK[]` fetch that never marks mail as read on the server.
- **Conversation threading** — replies are grouped into a collapsible conversation view.
- **Search operators** — `from:`, `to:`, `subject:`, `in:`, `is:unread`, `is:starred`,
  `has:attachment`, `before:` / `after:` with contact autocomplete and removable filter chips.
- **Rich compose** — HTML editor with formatting, recipient chips + contact autocomplete,
  attachments, and a signature.
- **Scheduled mail** — schedule a send, then edit / reschedule / delete it; attachments supported.
- **Safe attachments** — attachments are previewed (image / PDF / text) before you download;
  nothing is written to disk until you choose "Download".
- **Privacy-aware mail rendering** — HTML mail runs in a sandboxed iframe with scripts stripped,
  external images blocked by default ("Load images"), and external links confirmed before opening.
- **Themes & palettes** — light / dark plus selectable accent palettes, remembered across restarts.
- **Heuristic spam filtering** — lightweight sender / subject / body scoring routes obvious junk
  to the Spam folder.
- **Desktop notifications**, keyboard shortcuts, command palette, and storage stats (with VACUUM).
- **ACP Mail Agent** — chat with OpenCode / Claude Code / Codex / Kiro / Cursor over the
  Agent Client Protocol, with a loopback mail MCP tool server, Ask/Auto permission guardrails,
  audit log, auto-reply drafts, AI draft review, chat history and session resume.

## Tech stack

| Layer | Technology |
| --- | --- |
| Desktop shell | Tauri v2 |
| Backend | Rust (`mail-core`, `mail-sync`, `mail-rules`, `mail-ws`, `mail-agent-api`, `mail-agent-acp`) |
| Database | SQLite via `sqlx` (WAL mode, FTS5) |
| Mail | `async-imap`, `lettre`, `mail-parser`, `rustls` |
| Frontend | React 19, TypeScript, Vite |
| State | Zustand |
| UI | Tailwind CSS v4, `lucide-react`, `sonner`, `@tanstack/react-virtual`, `react-resizable-panels` |

## Getting started

### Prerequisites

- [Node.js](https://nodejs.org/) 18+
- [Rust](https://www.rust-lang.org/tools/install) (stable)
- Tauri system dependencies for your OS (see the Tauri v2 prerequisites guide)

### Install & run

```bash
npm install
npm run tauri dev
```

The Vite dev server runs on `http://localhost:1425`; Tauri opens the desktop window.

### Build

```bash
npm run tauri build
```

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Cmd/Ctrl + K` | Open command palette |
| `Cmd/Ctrl + N` | Compose new email |
| `Cmd/Ctrl + Shift + A` | Open Mail Agent |
| `r` | Reply to the active email |
| `/` | Focus the search bar |
| `e` | Archive the active email |
| `?` | Open the shortcuts dialog |
| `Esc` | Close menus, popovers and dialogs |
| `Shift + Click` | Select a range of messages |
| `Right Click` | Open message actions |

Single-key shortcuts are disabled while typing in inputs/textareas. Mail Agent composer:
`Enter` sends, `Shift+Enter` inserts a newline, and the Send button becomes a red Stop
button while the agent is streaming.

## Configuration

1. Open **Settings → Accounts & IMAP**.
2. Pick a provider preset (or Custom), enter your email and an **app password**.
3. VeloxMail connects, creates default folders, and starts syncing.

> Gmail / iCloud / Yahoo require an app-specific password (not your account password).

## Project structure

```
├── src/                     # React frontend
│   ├── components/          # AppLogo, Tooltip, AccountSwitcher, SplashScreen
│   ├── features/
│   │   ├── mail/            # Sidebar, MessageList, ReadingPane, EmailBody, AttachmentPreview
│   │   ├── compose/         # ComposeModal, ScheduledModal
│   │   └── integrations/    # SettingsDialog
│   ├── store/               # Zustand store (mail state, WS, prefs)
│   ├── providers/           # Tauri command client
│   └── lib/                 # palette, mail client interface
├── src-tauri/               # Tauri app + command handlers
└── crates/
    ├── mail-core/           # SQLite repository, models, spam heuristic
    ├── mail-sync/           # IMAP sync, SMTP send, scheduler, demo seeding
    ├── mail-rules/          # Rule engine
    ├── mail-ws/             # WebSocket hub + event bus
    ├── mail-agent-api/      # AI auto-reply harness traits
    └── mail-agent-acp/      # ACP client, agent registry, mail MCP server
```

## Security notes

- HTML email is rendered in a sandboxed iframe; scripts and event handlers are stripped.
- Remote images and embeds are blocked until you explicitly load them.
- Links open in your default browser only after a confirmation dialog showing the URL.
- Attachments are previewed in memory; download is an explicit action.
- Account credentials are stored locally; do not commit your local database or secrets
  (`.gitignore` excludes `*.db`, `.env*`, keys).

## Notes

- Full-history sync is available from **Settings → Storage → Sync all mail**, and runs
  automatically for newly added accounts.
- Agentic mail runs on ACP: incoming mail is processed by the selected agent through the
  mail MCP tools and produces reviewable drafts (see `docs/ACP.md`).
- **Agentic mail roadmap:** [Issue #1 — AI auto-reply harness, tool calling & memory](https://github.com/serifcolakel/agentic-mail/issues/1)

## Author

**Serif COLAKEL**

- Email: [serifcolakel0@gmail.com](mailto:serifcolakel0@gmail.com)
- GitHub: [@serifcolakel](https://github.com/serifcolakel)
- Project: [serifcolakel/agentic-mail](https://github.com/serifcolakel/agentic-mail)

## License

MIT © 2026 Serif COLAKEL. See [LICENSE](./LICENSE).
