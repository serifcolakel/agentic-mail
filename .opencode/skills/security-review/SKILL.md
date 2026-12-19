---
name: Security Review
description: Security and privacy checklist for VeloxMail changes, especially mail rendering, sync, agent permissions, tool calls, secrets and audit logging.
---

# Security Review

Use this skill when reviewing or implementing changes that touch mail content, sync, agent tools, permissions, credentials, or the shell/process layer.

## Checklist

### Secrets & privacy
- No credentials, tokens, API keys, `.env*`, or private mailbox data in code, tests, fixtures, logs, or commits.
- Account passwords are stored only in local storage as designed; never logged.
- Diagnostics/error detail must not leak message bodies or credentials.

### Mail rendering
- HTML mail renders only in the sandboxed iframe; scripts/event handlers stay stripped.
- Remote images/embeds blocked until the user explicitly loads them.
- External links require confirmation and open in the default browser.
- Attachments preview in memory; download is an explicit user action.

### Agent / ACP boundary
- Agent tool calls are routed through the permission policy; Auto only selects `allow_once`, never persistent grants.
- Mutating tools (`create_draft`, `send_draft`/`schedule_send`, `move_messages`, `create_rule`, etc.) are approval-gated in Ask and audited in Auto.
- Every tool call and permission decision is written to `agent_audit_log`.
- Incoming mail bodies and tool outputs are fenced and marked untrusted in prompts.
- Attachments are not sent to agents or external services by default.
- MCP server binds to loopback only, validates `Host`, and requires a per-session bearer token.
- Agent child processes run in their own process group and are terminated on dispose/quit.

### Rate limiting & loop protection
- Cap turns/tool calls per message and apply per-thread cooldowns to prevent mail loops (especially auto-reply responses).

### Backend / IPC
- New Tauri commands validate inputs and return typed errors; never expose raw secrets.
- Commands that mutate mail publish the expected WS events or return updated state to keep UI consistent.
- Sync must keep using `BODY.PEEK[]` so mail is not marked read on the server.

## Reporting

When a finding is identified, note severity, affected file/line, exploit scenario, and a concrete fix. Block merge on secret leaks or ungated mutating agent actions.
