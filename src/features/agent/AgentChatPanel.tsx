import { listen } from "@tauri-apps/api/event";
import { Bot, Check, Loader2, Send, Settings, Square, Trash2, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { tauriMailClient } from "../../providers/TauriMailClient";
import { useAgentStore } from "../../store/agentStore";
import { useMailStore } from "../../store/useMailStore";
import type { AgentEvent } from "../../types";

export function AgentChatPanel() {
  const {
    agents,
    selectedAgentId,
    chatOpen,
    session,
    starting,
    running,
    messages,
    permissions,
    chatError,
    closeChat,
    selectAgent,
    startSession,
    sendPrompt,
    cancel,
    respondPermission,
    stopSession,
    handleEvent,
    loadAgents,
  } = useAgentStore();
  const agentConfig = useMailStore((s) => s.agentConfig);
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const policy = agentConfig?.permission_policy === "auto" ? "auto" : "ask";
  const togglePolicy = async () => {
    if (!agentConfig) return;
    const next = policy === "auto" ? "ask" : "auto";
    try {
      const saved = await tauriMailClient.updateAgentConfig({
        ...agentConfig,
        permission_policy: next,
      });
      useMailStore.setState({ agentConfig: saved });
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen<AgentEvent>("agent-event", (event) => {
      useAgentStore.getState().handleEvent(event.payload);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => unlisten?.();
  }, [handleEvent]);

  useEffect(() => {
    if (chatOpen && agents.length === 0) void loadAgents();
  }, [chatOpen, agents.length, loadAgents]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, permissions, chatError]);

  if (!chatOpen) return null;

  const agent = agents.find((a) => a.id === selectedAgentId) ?? null;
  const ready = agent?.status === "ready";

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || starting) return;
    setDraft("");
    await sendPrompt(text);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  return (
    <div className="fixed right-3 top-3 bottom-3 z-40 w-[420px] max-w-[calc(100vw-24px)] rounded-2xl border border-[var(--border-ring)] bg-[var(--bg-surface)] backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-[var(--border-ring)] bg-[var(--bg-surface-strong)]">
        <span className="w-8 h-8 rounded-xl bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center shrink-0">
          <Bot className="w-4 h-4" />
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
            Mail Agent
            {session?.mcp_enabled && (
              <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-[var(--bg-selected)] text-[var(--text-secondary)]">
                mail tools
              </span>
            )}
          </div>
          <div className="text-[10px] text-[var(--text-secondary)] truncate">
            {starting
              ? "Starting agent..."
              : session
                ? "Session active"
                : agent
                  ? agent.name
                  : "Select an agent"}
          </div>
        </div>
        <select
          value={selectedAgentId ?? ""}
          onChange={(e) => selectAgent(e.target.value)}
          className="max-w-[130px] rounded-lg px-2 py-1 text-[11px] bg-[var(--bg-surface)] border border-[var(--border-ring)] text-[var(--text-primary)]"
          aria-label="Agent"
        >
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.status === "ready" ? "" : " (not installed)"}
            </option>
          ))}
        </select>
        <button
          onClick={() => closeChat()}
          className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          aria-label="Close agent panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-2.5">
        {!ready && !session && !starting && (
          <div className="rounded-xl p-3 bg-[var(--bg-selected)] border border-[var(--border-ring)] text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
            {agent ? (
              <>
                <strong className="text-[var(--text-primary)]">{agent.name}</strong> is not ready.
                Install it from Settings → Agents to start an ACP session.
              </>
            ) : (
              "No agents detected yet. Open Settings → Agents to check and install one."
            )}
            <button
              onClick={() => {
                closeChat();
                void useMailStore.getState().openSettings("agents");
              }}
              className="mt-2 flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--espresso)] text-[var(--accent-fg)] text-[11px] font-medium"
            >
              <Settings className="w-3 h-3" /> Open Agents settings
            </button>
          </div>
        )}

        {messages.map((message) => {
          if (message.role === "system") {
            return (
              <div
                key={message.id}
                className="self-center text-[10.5px] text-[var(--text-muted)] px-2 py-0.5 rounded-full bg-[var(--bg-surface-strong)]"
              >
                {message.text}
              </div>
            );
          }
          if (message.role === "user") {
            return (
              <div
                key={message.id}
                className="self-end max-w-[88%] rounded-2xl rounded-br-sm px-3 py-2 text-xs bg-[var(--espresso)] text-[var(--accent-fg)] whitespace-pre-wrap break-words"
              >
                {message.text}
              </div>
            );
          }
          if (message.role === "thought") {
            return (
              <div
                key={message.id}
                className="text-[11px] text-[var(--text-muted)] italic whitespace-pre-wrap break-words border-l-2 border-[var(--border-ring)] pl-2.5"
              >
                {message.text}
              </div>
            );
          }
          if (message.role === "tool") {
            return (
              <div
                key={message.id}
                className="rounded-xl px-3 py-2 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[11px] text-[var(--text-secondary)] flex items-center gap-2"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0" />
                <span className="flex-1 min-w-0 truncate">{message.text}</span>
                <span className="text-[10px] text-[var(--text-muted)]">
                  {message.toolStatus ?? ""}
                </span>
              </div>
            );
          }
          return (
            <div
              key={message.id}
              className="self-start max-w-[92%] rounded-2xl rounded-bl-sm px-3 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] whitespace-pre-wrap break-words"
            >
              {message.text}
              {message.streaming && <span className="animate-pulse">▍</span>}
            </div>
          );
        })}

        {permissions.map((permission) => (
          <div
            key={permission.requestId}
            className="rounded-xl p-3 bg-[var(--bg-selected)] border border-[var(--border-accent,var(--border-ring))] flex flex-col gap-2"
          >
            <div className="text-[11.5px] font-semibold text-[var(--text-primary)]">
              {permission.title}
            </div>
            <div className="text-[10.5px] text-[var(--text-secondary)]">
              The agent is asking for permission ({permission.toolKind}).
            </div>
            <div className="flex flex-wrap gap-1.5">
              {permission.options.map((option) => (
                <button
                  key={option.optionId}
                  onClick={() => void respondPermission(permission.requestId, option.optionId)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer ${
                    option.kind === "allow_once" || option.kind === "allow_always"
                      ? "bg-[var(--espresso)] text-[var(--accent-fg)]"
                      : "bg-[var(--bg-surface)] border border-[var(--border-ring)] text-[var(--text-primary)]"
                  }`}
                >
                  {option.name}
                </button>
              ))}
              <button
                onClick={() => void respondPermission(permission.requestId, null)}
                className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-[var(--bg-surface)] border border-[var(--border-ring)] text-[var(--text-secondary)]"
              >
                Reject
              </button>
            </div>
          </div>
        ))}

        {chatError && (
          <div className="rounded-xl px-3 py-2 bg-[var(--bg-surface-strong)] border border-[var(--danger)] text-[11px] text-[var(--danger)] break-words">
            {chatError}
          </div>
        )}
      </div>

      <div className="border-t border-[var(--border-ring)] p-3 flex flex-col gap-2">
        <div className="flex items-end gap-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            placeholder={
              ready
                ? "Ask the agent to search mail, draft a reply..."
                : "Install an agent to start chatting..."
            }
            disabled={starting}
            className="flex-1 min-w-0 resize-none rounded-xl px-3 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--mocha)]"
          />
          {running ? (
            <button
              onClick={() => void cancel()}
              className="h-9 px-3 rounded-xl bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] text-xs font-medium flex items-center gap-1.5"
              aria-label="Cancel turn"
            >
              <Square className="w-3.5 h-3.5" /> Stop
            </button>
          ) : (
            <button
              onClick={() => void handleSend()}
              disabled={!draft.trim() || starting || !selectedAgentId}
              className="h-9 px-3 rounded-xl bg-[var(--espresso)] text-[var(--accent-fg)] text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
              aria-label="Send message"
            >
              {starting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              Send
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => void togglePolicy()}
            disabled={!agentConfig}
            title="Ask: approve each agent action in chat. Auto: auto-approve with allow_once and audit."
            className={`px-2 py-1 rounded-lg text-[10.5px] font-medium border disabled:opacity-40 ${
              policy === "auto"
                ? "bg-[var(--espresso)] text-[var(--accent-fg)] border-transparent"
                : "bg-[var(--bg-surface-strong)] text-[var(--text-secondary)] border-[var(--border-ring)]"
            }`}
          >
            {policy === "auto" ? "Auto" : "Ask"}
          </button>
          <button
            onClick={() => selectedAgentId && void startSession(selectedAgentId, true)}
            disabled={starting || !selectedAgentId}
            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            {starting ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Check className="w-3 h-3" />
            )}
            New session
          </button>
          <button
            onClick={() => void stopSession()}
            disabled={!session}
            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <Trash2 className="w-3 h-3" />
            Stop session
          </button>
          {session && ready && (
            <span
              className={`ml-auto w-1.5 h-1.5 rounded-full ${
                running ? "bg-[var(--accent)] animate-pulse" : "bg-[var(--success)]"
              }`}
            />
          )}
        </div>
      </div>
    </div>
  );
}
