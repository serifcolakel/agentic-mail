import { listen } from "@tauri-apps/api/event";
import {
  Bot,
  Brain,
  Check,
  ChevronDown,
  Cpu,
  Edit3,
  FileText,
  Gauge,
  Globe,
  History,
  Info,
  Loader2,
  Plus,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Combobox, type ComboboxOption } from "../../components/Combobox";
import { tauriMailClient } from "../../providers/TauriMailClient";
import { useAgentStore } from "../../store/agentStore";
import { useMailStore } from "../../store/useMailStore";
import type { AgentConfigOption, AgentEvent } from "../../types";

function Markdown({ text }: { text: string }) {
  return (
    <div className="text-[12.5px] leading-relaxed text-[var(--text-primary)] break-words [&_a]:text-[var(--espresso)] [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--border-ring)] [&_blockquote]:pl-2.5 [&_blockquote]:text-[var(--text-secondary)] [&_code]:rounded [&_code]:bg-[var(--bg-surface)] [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[11px] [&_h1]:text-sm [&_h1]:font-semibold [&_h2]:text-[13px] [&_h2]:font-semibold [&_h3]:text-xs [&_h3]:font-semibold [&_li]:my-0.5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:my-1 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_pre]:my-1.5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-[var(--bg-surface)] [&_pre]:p-2.5 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-4">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ children, ...props }) => (
            <a {...props} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

function ToolIcon({ kind }: { kind?: string }) {
  const cls = "w-3.5 h-3.5 shrink-0";
  switch (kind) {
    case "search":
      return <Search className={cls} />;
    case "read":
      return <FileText className={cls} />;
    case "edit":
    case "write":
      return <Edit3 className={cls} />;
    case "execute":
      return <Terminal className={cls} />;
    case "fetch":
      return <Globe className={cls} />;
    default:
      return <Wrench className={cls} />;
  }
}

function statusStyle(status?: string) {
  switch (status) {
    case "completed":
      return "text-[var(--success)]";
    case "failed":
    case "error":
      return "text-[var(--danger)]";
    case "in_progress":
      return "text-[var(--accent)]";
    default:
      return "text-[var(--text-muted)]";
  }
}

function configIcon(option: AgentConfigOption) {
  const key = `${option.category ?? ""} ${option.name ?? ""} ${option.id}`.toLowerCase();
  if (key.includes("model")) return <Cpu className="w-3 h-3" />;
  if (key.includes("effort") || key.includes("thought") || key.includes("reasoning")) {
    return <Gauge className="w-3 h-3" />;
  }
  if (key.includes("mode")) return <SlidersHorizontal className="w-3 h-3" />;
  return <SlidersHorizontal className="w-3 h-3" />;
}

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
    history,
    closeChat,
    selectAgent,
    startSession,
    sendPrompt,
    cancel,
    respondPermission,
    stopSession,
    setMode,
    setConfigOption,
    restoreHistory,
    loadHistory,
    loadAgents,
  } = useAgentStore();
  const agentConfig = useMailStore((s) => s.agentConfig);
  const [draft, setDraft] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [stoppedByUser, setStoppedByUser] = useState(false);
  const autoStartRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const policy = agentConfig?.permission_policy === "auto" ? "auto" : "ask";

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen<AgentEvent>("agent-event", (event) => {
      useAgentStore.getState().handleEvent(event.payload);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (chatOpen && agents.length === 0) void loadAgents();
    if (chatOpen) loadHistory();
  }, [chatOpen, agents.length, loadAgents, loadHistory]);

  useEffect(() => {
    setStoppedByUser(false);
    autoStartRef.current = null;
  }, [selectedAgentId]);

  const agent = agents.find((a) => a.id === selectedAgentId) ?? null;
  const ready = agent?.status === "ready";

  useEffect(() => {
    if (!chatOpen || !ready || session || starting || stoppedByUser) return;
    if (!selectedAgentId || autoStartRef.current === selectedAgentId) return;
    autoStartRef.current = selectedAgentId;
    void startSession(selectedAgentId);
  }, [chatOpen, ready, session, starting, stoppedByUser, selectedAgentId, startSession]);

  useEffect(() => {
    if (autoScroll) {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [messages, permissions, chatError, autoScroll]);

  if (!chatOpen) return null;

  const configOptions: AgentConfigOption[] = Array.isArray(session?.config_options)
    ? session.config_options
    : [];
  const selectableConfigs = configOptions.filter(
    (opt) => Array.isArray(opt.options) && opt.options.length > 0,
  );
  const modes = session?.modes?.availableModes ?? [];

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

  const jumpToBottom = () => {
    setAutoScroll(true);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    inputRef.current?.focus();
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 70;
    setAutoScroll(nearBottom);
  };

  const handleNewChat = async () => {
    if (!selectedAgentId) return;
    setStoppedByUser(false);
    autoStartRef.current = selectedAgentId;
    await startSession(selectedAgentId, { fresh: true });
  };

  const handleStopSession = async () => {
    setStoppedByUser(true);
    await stopSession();
  };

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || starting) return;
    setDraft("");
    setAutoScroll(true);
    setStoppedByUser(false);
    await sendPrompt(text);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const agentOptions = [
    ...(selectedAgentId && !agents.some((a) => a.id === selectedAgentId)
      ? [{ value: selectedAgentId, label: selectedAgentId }]
      : []),
    ...agents.map((a) => ({
      value: a.id,
      label: `${a.name}${a.status === "ready" ? "" : " (not installed)"}`,
    })),
  ];

  return (
    <div className="fixed right-3 top-3 bottom-3 z-40 w-[440px] max-w-[calc(100vw-24px)] rounded-2xl border border-[var(--border-ring)] bg-[var(--bg-surface)] backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-2.5 border-b border-[var(--border-ring)] bg-[var(--bg-surface-strong)] shrink-0">
        <span className="w-7 h-7 rounded-lg bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center shrink-0">
          <Bot className="w-4 h-4" />
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
            Mail Agent
            {session?.mcp_enabled && (
              <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-[var(--bg-selected)] text-[var(--text-secondary)] font-normal">
                mail tools
              </span>
            )}
          </div>
          <div className="text-[10px] text-[var(--text-secondary)] truncate">
            {starting
              ? "Starting agent..."
              : session
                ? session.resumed
                  ? "Session resumed"
                  : "Session active"
                : agent
                  ? agent.name
                  : "Select an agent"}
            {running ? " · working" : ""}
          </div>
        </div>

        <button
          onClick={() => {
            setStoppedByUser(false);
            void handleNewChat();
          }}
          disabled={starting || !selectedAgentId}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-[10.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          title="Start a new chat"
        >
          {starting ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Plus className="w-3.5 h-3.5" />
          )}
          New
        </button>
        <div className="relative">
          <button
            onClick={() => {
              setHistoryOpen((v) => !v);
              loadHistory();
            }}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            aria-label="Chat history"
            title="Chat history"
          >
            <History className="w-4 h-4" />
          </button>
          {historyOpen && (
            <div className="absolute right-0 top-9 z-50 w-72 max-h-80 overflow-y-auto rounded-xl border border-[var(--border-ring)] bg-[var(--bg-surface)] shadow-xl p-1.5">
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Past sessions
              </div>
              {history.length === 0 ? (
                <div className="px-2 py-3 text-[11px] text-[var(--text-secondary)]">
                  No saved sessions yet.
                </div>
              ) : (
                history.map((record) => (
                  <button
                    key={record.id}
                    onClick={() => {
                      setHistoryOpen(false);
                      setStoppedByUser(false);
                      void restoreHistory(record);
                    }}
                    className={`w-full text-left px-2 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] flex flex-col gap-0.5 ${
                      session?.session_id === record.id ? "bg-[var(--bg-selected)]" : ""
                    }`}
                  >
                    <span className="text-[11.5px] text-[var(--text-primary)] truncate">
                      {record.title}
                    </span>
                    <span className="text-[9.5px] text-[var(--text-muted)]">
                      {new Date(record.updatedAt).toLocaleString()} · {record.messages.length}{" "}
                      messages
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
        <button
          onClick={() => closeChat()}
          className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          aria-label="Close agent panel"
          title="Close"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Messages */}
      <div className="relative flex-1 min-h-0">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="h-full overflow-y-auto px-3.5 py-3 flex flex-col gap-2"
        >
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
                className="mt-2 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--espresso)] text-[var(--accent-fg)] text-[11px] font-medium"
              >
                <Sparkles className="w-3 h-3" /> Open Agents settings
              </button>
            </div>
          )}

          {messages.length === 0 && (ready || starting) && (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center px-6">
              <span className="w-10 h-10 rounded-2xl bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center">
                <Bot className="w-5 h-5" />
              </span>
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Ask about your mail
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed max-w-[260px]">
                Try “Check my recent mail”, “Find invoices from this month”, or “Draft a reply to
                the last email from Alice”.
              </p>
            </div>
          )}

          {messages.map((message) => {
            if (message.role === "system") {
              return (
                <div
                  key={message.id}
                  className="self-center flex items-center gap-1 text-[10px] text-[var(--text-muted)] px-2 py-0.5 rounded-full bg-[var(--bg-surface-strong)]"
                >
                  <Info className="w-2.5 h-2.5 shrink-0" />
                  <span>{message.text}</span>
                </div>
              );
            }
            if (message.role === "user") {
              return (
                <div
                  key={message.id}
                  className="self-end max-w-[88%] rounded-2xl rounded-br-md px-3 py-2 text-[12.5px] leading-relaxed bg-[var(--espresso)] text-[var(--accent-fg)] whitespace-pre-wrap break-words"
                >
                  {message.text}
                </div>
              );
            }
            if (message.role === "thought") {
              return (
                <details
                  key={message.id}
                  open={message.streaming || undefined}
                  className="rounded-xl bg-[var(--bg-surface-strong)]/60 border border-[var(--border-ring)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]"
                >
                  <summary className="cursor-pointer select-none flex items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
                    <Brain className="w-3 h-3 shrink-0" />
                    {message.streaming ? "Thinking…" : "Thought"}
                  </summary>
                  <div className="mt-1.5 whitespace-pre-wrap break-words leading-relaxed">
                    {message.text}
                  </div>
                </details>
              );
            }
            if (message.role === "tool") {
              const hasDetails = Boolean(message.toolInput || message.toolOutput);
              const header = (
                <span className="flex items-center gap-2 min-w-0 flex-1">
                  <span className="text-[var(--text-secondary)]">
                    <ToolIcon kind={message.toolKind} />
                  </span>
                  <span className="flex-1 min-w-0 truncate text-[11px] text-[var(--text-primary)]">
                    {message.text}
                  </span>
                  <span className={`text-[9.5px] shrink-0 ${statusStyle(message.toolStatus)}`}>
                    {message.toolStatus ?? ""}
                  </span>
                </span>
              );
              if (!hasDetails) {
                return (
                  <div
                    key={message.id}
                    className="rounded-lg bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] px-2.5 py-1.5 flex items-center"
                  >
                    {header}
                  </div>
                );
              }
              return (
                <details
                  key={message.id}
                  className="group rounded-lg bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] overflow-hidden"
                >
                  <summary className="px-2.5 py-1.5 flex items-center cursor-pointer list-none select-none">
                    {header}
                    <ChevronDown className="w-3 h-3 text-[var(--text-muted)] ml-1 transition-transform group-open:rotate-180" />
                  </summary>
                  <div className="border-t border-[var(--border-ring)] px-2.5 py-2 flex flex-col gap-2">
                    {message.toolInput && (
                      <div>
                        <div className="text-[9.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                          Input
                        </div>
                        <pre className="text-[10px] leading-relaxed whitespace-pre-wrap break-words bg-[var(--bg-surface)] rounded-lg p-2 text-[var(--text-secondary)] max-h-40 overflow-y-auto">
                          {message.toolInput}
                        </pre>
                      </div>
                    )}
                    {message.toolOutput && (
                      <div>
                        <div className="text-[9.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                          Output
                        </div>
                        <pre className="text-[10px] leading-relaxed whitespace-pre-wrap break-words bg-[var(--bg-surface)] rounded-lg p-2 text-[var(--text-secondary)] max-h-48 overflow-y-auto">
                          {message.toolOutput}
                        </pre>
                      </div>
                    )}
                  </div>
                </details>
              );
            }
            return (
              <div
                key={message.id}
                className="self-start max-w-[95%] rounded-2xl rounded-bl-md px-3 py-2 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)]"
              >
                <Markdown text={message.text} />
                {message.streaming && <span className="animate-pulse text-xs">▍</span>}
              </div>
            );
          })}

          {permissions.map((permission) => (
            <div
              key={permission.requestId}
              className="rounded-xl p-3 bg-[var(--bg-selected)] border border-[var(--border-ring)] flex flex-col gap-2"
            >
              <div className="flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-[var(--espresso)] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-[11.5px] font-semibold text-[var(--text-primary)] break-words">
                    {permission.title}
                  </div>
                  <div className="text-[10.5px] text-[var(--text-secondary)]">
                    Permission requested ({permission.toolKind})
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {permission.options.map((option) => {
                  const allow = option.kind === "allow_once" || option.kind === "allow_always";
                  return (
                    <button
                      key={option.optionId}
                      onClick={() => void respondPermission(permission.requestId, option.optionId)}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer ${
                        allow
                          ? "bg-[var(--espresso)] text-[var(--accent-fg)]"
                          : "bg-[var(--bg-surface)] border border-[var(--border-ring)] text-[var(--text-primary)]"
                      }`}
                    >
                      {allow ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />}
                      {option.name}
                    </button>
                  );
                })}
                <button
                  onClick={() => void respondPermission(permission.requestId, null)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-[var(--bg-surface)] border border-[var(--border-ring)] text-[var(--text-secondary)]"
                >
                  <X className="w-3 h-3" /> Reject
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

        {!autoScroll && messages.length > 0 && (
          <button
            onClick={jumpToBottom}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--espresso)] text-[var(--accent-fg)] text-[11px] font-medium shadow-lg hover:opacity-95"
          >
            Jump to latest <span aria-hidden>↓</span>
          </button>
        )}
      </div>

      {/* Composer */}
      <div className="border-t border-[var(--border-ring)] px-2.5 pt-2 pb-2.5 flex flex-col gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <Combobox
            value={selectedAgentId ?? ""}
            onChange={(v) => selectAgent(v)}
            ariaLabel="Agent"
            icon={<Bot className="w-3 h-3" />}
            searchable
            searchPlaceholder="Search agents..."
            className="max-w-[145px]"
            options={agentOptions}
          />
          {selectableConfigs.map((opt) => {
            const values = opt.options ?? [];
            const options: ComboboxOption[] = values.map((o) => ({
              value: o.value,
              label: o.name ?? o.value,
              ...(o.description ? { description: o.description } : {}),
            }));
            if (opt.currentValue && !options.some((o) => o.value === opt.currentValue)) {
              options.unshift({ value: opt.currentValue, label: opt.currentValue });
            }
            return (
              <Combobox
                key={opt.id}
                value={opt.currentValue ?? ""}
                onChange={(v) => void setConfigOption(opt.id, v)}
                ariaLabel={opt.name ?? opt.id}
                icon={configIcon(opt)}
                searchable
                searchPlaceholder={`Search ${opt.name ?? opt.id}...`}
                className="max-w-[170px]"
                placeholder={opt.name ?? opt.id}
                options={options}
              />
            );
          })}
          {modes.length > 0 && (
            <Combobox
              value={session?.modes?.currentModeId ?? ""}
              onChange={(v) => void setMode(v)}
              ariaLabel="Session mode"
              icon={<SlidersHorizontal className="w-3 h-3" />}
              searchable={modes.length > 6}
              searchPlaceholder="Search modes..."
              className="max-w-[140px]"
              placeholder="Mode"
              options={modes.map((m) => ({
                value: m.id,
                label: m.name ?? m.id,
                ...(m.description ? { description: m.description } : {}),
              }))}
            />
          )}
        </div>

        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            placeholder={ready ? "Ask about your mail..." : "Install an agent to start chatting..."}
            disabled={starting}
            className="flex-1 min-w-0 resize-none rounded-xl px-3 py-2 text-xs leading-relaxed bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--mocha)]"
          />
          {running ? (
            <button
              onClick={() => void cancel()}
              className="h-9 px-3 rounded-xl bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
              aria-label="Cancel turn"
              title="Stop the current turn"
            >
              <Square className="w-3.5 h-3.5" /> Stop
            </button>
          ) : (
            <button
              onClick={() => void handleSend()}
              disabled={!draft.trim() || starting || !selectedAgentId}
              className="h-9 px-3 rounded-xl bg-[var(--espresso)] text-[var(--accent-fg)] text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
              aria-label="Send message"
              title="Send (Enter)"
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

        <div className="flex items-center gap-1 flex-wrap">
          <button
            onClick={() => void togglePolicy()}
            disabled={!agentConfig}
            title="Ask: approve each agent action in chat. Auto: auto-approve allow_once and audit."
            className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-medium border disabled:opacity-40 ${
              policy === "auto"
                ? "bg-[var(--espresso)] text-[var(--accent-fg)] border-transparent"
                : "bg-[var(--bg-surface-strong)] text-[var(--text-secondary)] border-[var(--border-ring)]"
            }`}
          >
            <ShieldAlert className="w-3 h-3" />
            {policy === "auto" ? "Auto" : "Ask"}
          </button>
          <button
            onClick={() => void handleStopSession()}
            disabled={!session}
            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            title="Stop the ACP session"
          >
            <Trash2 className="w-3 h-3" />
            Stop session
          </button>
          {session && ready && (
            <span
              title={running ? "Agent is working" : "Agent is idle"}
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
