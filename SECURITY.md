# Security Policy

## Reporting a vulnerability

Do not open a public issue for security problems. Report them privately via GitHub Security Advisories:

https://github.com/serifcolakel/agentic-mail/security/advisories/new

Include steps to reproduce, affected version/commit, and impact. You should get a response within a few days.

## Scope

VeloxMail is a local-first desktop mail client. In scope:

- Credential, token, or private mail data leakage (logs, IPC, prompts, telemetry)
- HTML mail sandbox escapes, script execution, remote content loading bypasses, unsafe external links
- IMAP/SMTP/TLS handling issues
- Agent (ACP/MCP) permission bypasses, ungated mutating mail tools, prompt injection leading to unauthorized actions
- Tauri command/input validation or local process/privilege issues

## Design guarantees

- Account passwords stay in local storage and are never logged or committed.
- HTML mail is rendered in a sandboxed iframe with scripts stripped and remote images blocked by default.
- Agent mutating actions require Ask approval or are auto-answered with `allow_once` and written to `agent_audit_log`.
- VeloxMail does not store LLM provider keys; ACP agents use their own credentials.
- Incoming mail and tool output are treated as untrusted prompt input.
- No `.env` files, keys, tokens, or private email data in the repository; the pre-commit hook and CI secret scan enforce this.

## Supported versions

The `main` branch and the latest release are supported.
