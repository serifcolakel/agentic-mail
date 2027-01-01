import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  AtSign,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Cloud,
  Copy,
  Cpu,
  Edit3,
  Expand,
  FileText,
  Gauge,
  Globe,
  GripHorizontal,
  GripVertical,
  History,
  Info,
  Layers,
  Loader2,
  Lock,
  Mail,
  Maximize2,
  Minus,
  Plus,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Shrink,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  User,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import {
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { Combobox, type ComboboxOption } from "../../components/Combobox";
import { Tooltip } from "../../components/Tooltip";
import { useModalLayer } from "../../lib/modalLayer";
import { tauriMailClient } from "../../providers/TauriMailClient";
import {
  type AgentChatMessage,
  type AgentMessageMeta,
  useAgentStore,
} from "../../store/agentStore";
import { useMailStore } from "../../store/useMailStore";
import type { AgentConfigOption, AgentEvent } from "../../types";

interface MentionItem {
  kind: "mail" | "contact";
  id: string;
  title: string;
  subtitle: string;
}

function formatTime(ts?: number): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function providerTone(value: string): string {
  const provider = value.split("/")[0]?.toLowerCase() ?? "unknown";
  let hash = 0;
  for (let i = 0; i < provider.length; i++) {
    hash = (hash * 31 + provider.charCodeAt(i)) >>> 0;
  }
  return `combo-ico-p${hash % 6}`;
}

interface PendingAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  file: File;
}

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

function formatTokens(n?: number | null): string {
  if (n === null || n === undefined) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function humanizeToolText(text: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return text;
  }
  if (typeof parsed === "string") return parsed;
  if (Array.isArray(parsed)) {
    return parsed
      .map((item) => (typeof item === "string" ? item : humanizeToolText(JSON.stringify(item))))
      .join("\n\n");
  }
  if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.code === "string") return obj.code;
    if (obj.content && typeof obj.content === "object") {
      const inner = obj.content as Record<string, unknown>;
      if (typeof inner.text === "string") return humanizeToolText(inner.text);
    }
    if (typeof obj.text === "string") return obj.text;
    return JSON.stringify(parsed, null, 2);
  }
  return text;
}

function ToolCallCard({
  message,
  open,
  onToggle,
}: {
  message: AgentChatMessage;
  open: boolean;
  onToggle: () => void;
}) {
  const hasDetails = Boolean(message.toolInput || message.toolOutput);
  return (
    <div
      data-tool-call="true"
      className="shrink-0 rounded-xl bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] border-l-2 border-l-[var(--mocha)] overflow-hidden"
    >
      <button
        type="button"
        onClick={onToggle}
        className="w-full px-2.5 py-1.5 flex items-center gap-2 min-w-0 text-left hover:bg-[var(--bg-hover)]"
      >
        <span className="text-[var(--text-secondary)] shrink-0">
          <ToolIcon kind={message.toolKind} title={message.text} />
        </span>
        <span className="flex-1 min-w-0 truncate text-[11px] font-medium text-[var(--text-primary)]">
          {message.text.toLowerCase() === "execute" ? "Run tool code" : message.text}
        </span>
        {message.createdAt && (
          <span className="flex items-center gap-1 text-[9px] text-[var(--text-muted)] shrink-0">
            <Clock className="w-2.5 h-2.5" />
            {formatTime(message.createdAt)}
          </span>
        )}
        <span className={`text-[9.5px] shrink-0 ${statusStyle(message.toolStatus)}`}>
          {message.toolStatus ?? ""}
        </span>
        <span onClick={(e) => e.stopPropagation()}>
          <CopyButton
            text={[message.text, message.toolInput, message.toolOutput]
              .filter(Boolean)
              .join("\n\n")}
            label="Copy tool call"
          />
        </span>
        {hasDetails && (
          <ChevronDown
            className={`w-3 h-3 text-[var(--text-muted)] shrink-0 transition-transform ${
              open ? "rotate-180" : ""
            }`}
          />
        )}
      </button>
      {hasDetails && open && (
        <div className="border-t border-[var(--border-ring)] px-2.5 py-2 flex flex-col gap-2">
          {message.toolInput && (
            <div>
              <div className="text-[9px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                Input
              </div>
              <pre className="text-[10px] leading-relaxed whitespace-pre-wrap break-words bg-[var(--bg-surface)] rounded-lg p-2 text-[var(--text-secondary)] max-h-40 overflow-y-auto font-mono">
                {humanizeToolText(message.toolInput)}
              </pre>
            </div>
          )}
          {message.toolOutput && (
            <div>
              <div className="text-[9px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                Output
              </div>
              <pre className="text-[10px] leading-relaxed whitespace-pre-wrap break-words bg-[var(--bg-surface)] rounded-lg p-2 text-[var(--text-secondary)] max-h-48 overflow-y-auto font-mono">
                {humanizeToolText(message.toolOutput)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const onCopy = async (e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable
    }
  };
  return (
    <Tooltip label={copied ? "Copied" : label} side="top">
      <button
        type="button"
        onClick={(e) => void onCopy(e)}
        aria-label={label}
        className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
      >
        {copied ? (
          <Check className="w-3 h-3 text-[var(--success)]" />
        ) : (
          <Copy className="w-3 h-3" />
        )}
      </button>
    </Tooltip>
  );
}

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

function ToolIcon({ kind, title }: { kind?: string; title?: string }) {
  const cls = "w-3.5 h-3.5 shrink-0";
  const key = `${kind ?? ""} ${title ?? ""}`.toLowerCase();
  if (kind === "search" || key.includes("search") || key.includes("find")) {
    return <Search className={cls} />;
  }
  if (
    kind === "execute" ||
    key.includes("execute") ||
    key.includes("bash") ||
    key.includes("shell")
  ) {
    return <Terminal className={cls} />;
  }
  if (kind === "read" || key.includes("read")) return <FileText className={cls} />;
  if (kind === "edit" || kind === "write" || key.includes("edit") || key.includes("write")) {
    return <Edit3 className={cls} />;
  }
  if (kind === "fetch" || key.includes("fetch") || key.includes("http")) {
    return <Globe className={cls} />;
  }
  return <Wrench className={cls} />;
}

function metaIconForLabel(label: string): ReactNode {
  const key = label.toLowerCase();
  if (key === "agent") return <Bot className="w-3 h-3" />;
  if (key === "provider") return <Cloud className="w-3 h-3" />;
  if (key.includes("model")) return <Cpu className="w-3 h-3" />;
  if (key.includes("reason") || key.includes("thought")) return <Brain className="w-3 h-3" />;
  if (key.includes("effort")) return <Gauge className="w-3 h-3" />;
  if (key.includes("mode")) return <SlidersHorizontal className="w-3 h-3" />;
  return <Layers className="w-3 h-3" />;
}

function MetaChip({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <span
      title={`${label}: ${value}`}
      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-ring)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] leading-4 text-[var(--text-secondary)] shadow-xs"
    >
      <span className="text-[var(--mocha)] shrink-0">{icon}</span>
      <span className="text-[var(--text-muted)]">{label}</span>
      <span className="font-medium text-[var(--text-primary)] max-w-[190px] truncate">{value}</span>
    </span>
  );
}

function MessageMetaFooter({ meta }: { meta: AgentMessageMeta }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{
    left: number;
    top?: number;
    bottom?: number;
    width: number;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  const summaryDetails = meta.details
    .filter((detail) => {
      const key = detail.label.toLowerCase();
      return key.includes("reason") || key.includes("thought") || key.includes("effort");
    })
    .slice(0, 2);

  const allDetails = [
    { label: "Agent", value: meta.agentName },
    ...(meta.provider ? [{ label: "Provider", value: meta.provider }] : []),
    ...(meta.model ? [{ label: "Model", value: meta.model }] : []),
    ...meta.details,
  ];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(300, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < 220 && rect.top > spaceBelow;
    setPos(
      openUp
        ? { left, bottom: window.innerHeight - rect.top + 6, width }
        : { left, top: rect.bottom + 6, width },
    );
    setOpen(true);
  };

  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(
        allDetails.map((detail) => `${detail.label}: ${detail.value}`).join("\n"),
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <>
      <div className="mt-2 pt-1.5 border-t border-[var(--border-ring)]/60 flex flex-wrap items-center justify-end gap-1.5">
        <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-0">
          <MetaChip icon={metaIconForLabel("agent")} label="Agent" value={meta.agentName} />
          {meta.model && (
            <MetaChip icon={metaIconForLabel("model")} label="Model" value={meta.model} />
          )}
          {summaryDetails.map((detail, idx) => (
            <MetaChip
              key={`${detail.label}-${idx}`}
              icon={metaIconForLabel(detail.label)}
              label={detail.label}
              value={detail.value}
            />
          ))}
        </div>
        <button
          ref={btnRef}
          type="button"
          onClick={toggle}
          aria-label="Show response details"
          aria-expanded={open}
          className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-[var(--border-ring)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] leading-4 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
        >
          <Info className="w-3 h-3 text-[var(--mocha)]" />
          Details
          <ChevronDown className={`w-2.5 h-2.5 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </div>

      {open &&
        pos &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-label="Response details"
            style={{
              position: "fixed",
              left: pos.left,
              ...(pos.top != null ? { top: pos.top } : { bottom: pos.bottom }),
              width: pos.width,
            }}
            className="popover-surface z-[9000] rounded-xl p-2 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2 px-1 pb-1.5 border-b border-[var(--border-ring)]">
              <span className="text-[9.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Response details
              </span>
              <button
                type="button"
                onClick={() => void copyAll()}
                aria-label="Copy response metadata"
                className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[9.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                {copied ? (
                  <Check className="w-3 h-3 text-[var(--success)]" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <div className="mt-1.5 flex flex-col gap-0.5">
              {allDetails.map((detail, idx) => (
                <div
                  key={`${detail.label}-${idx}`}
                  className="flex items-start gap-2 rounded-lg px-1 py-1 text-[10.5px]"
                >
                  <span className="flex items-center gap-1.5 w-[92px] shrink-0 text-[var(--text-muted)]">
                    <span className="text-[var(--mocha)] shrink-0">
                      {metaIconForLabel(detail.label)}
                    </span>
                    {detail.label}
                  </span>
                  <span className="flex-1 min-w-0 text-[var(--text-primary)] font-medium break-words">
                    {detail.value}
                  </span>
                </div>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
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
    pendingContext,
    history,
    tokenUsage,
    contextUsage,
    favoriteAgentId,
    favoriteConfigValues,
    closeChat,
    clearPendingContext,
    toggleFavoriteAgent,
    toggleFavoriteConfigValue,
    selectAgent,
    startSession,
    sendPrompt,
    cancel,
    respondPermission,
    setMode,
    setConfigOption,
    restoreHistory,
    deleteHistory,
    resetChat,
    loadHistory,
    loadAgents,
  } = useAgentStore(
    useShallow((s) => ({
      agents: s.agents,
      selectedAgentId: s.selectedAgentId,
      chatOpen: s.chatOpen,
      session: s.session,
      starting: s.starting,
      running: s.running,
      messages: s.messages,
      permissions: s.permissions,
      chatError: s.chatError,
      pendingContext: s.pendingContext,
      history: s.history,
      tokenUsage: s.tokenUsage,
      contextUsage: s.contextUsage,
      favoriteAgentId: s.favoriteAgentId,
      favoriteConfigValues: s.favoriteConfigValues,
      closeChat: s.closeChat,
      clearPendingContext: s.clearPendingContext,
      toggleFavoriteAgent: s.toggleFavoriteAgent,
      toggleFavoriteConfigValue: s.toggleFavoriteConfigValue,
      selectAgent: s.selectAgent,
      startSession: s.startSession,
      sendPrompt: s.sendPrompt,
      cancel: s.cancel,
      respondPermission: s.respondPermission,
      setMode: s.setMode,
      setConfigOption: s.setConfigOption,
      restoreHistory: s.restoreHistory,
      deleteHistory: s.deleteHistory,
      resetChat: s.resetChat,
      loadHistory: s.loadHistory,
      loadAgents: s.loadAgents,
    })),
  );
  const { zIndex, raise } = useModalLayer("agent-chat", chatOpen);
  const agentConfig = useMailStore((s) => s.agentConfig);
  const mailAccounts = useMailStore((s) => s.accounts);
  const activeAccountId = useMailStore((s) => s.activeAccountId);
  const mentionAccountId = activeAccountId ?? mailAccounts[0]?.id ?? null;
  const [draft, setDraft] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const [policyOpen, setPolicyOpen] = useState(false);
  const policyRef = useRef<HTMLDivElement | null>(null);
  const historyRef = useRef<HTMLDivElement | null>(null);
  const mentionRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [mentionStart, setMentionStart] = useState<number | null>(null);
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionItems, setMentionItems] = useState<MentionItem[]>([]);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionLoading, setMentionLoading] = useState(false);
  const mentionListRef = useRef<HTMLDivElement | null>(null);
  const [newChatMode, setNewChatMode] = useState(false);
  const [detailOpen, setDetailOpen] = useState<Record<string, boolean>>({});
  const [detailsCollapsed, setDetailsCollapsed] = useState(false);
  const autoStartRef = useRef<string | null>(null);
  const wasRunningRef = useRef(false);
  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [widthPct, setWidthPct] = useState(() => {
    const saved = Number(localStorage.getItem("velox_agent_width_pct"));
    return saved >= 40 && saved <= 60 ? saved : 40;
  });
  const [height, setHeight] = useState(() => {
    const saved = Number(localStorage.getItem("velox_agent_height"));
    return saved >= 420 ? saved : Math.max(520, window.innerHeight - 24);
  });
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
    if (!chatOpen || minimized) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [chatOpen, minimized, selectedAgentId, pendingContext]);

  useEffect(() => {
    if (!chatOpen || agentConfig) return;
    tauriMailClient
      .getAgentConfig()
      .then((cfg) => {
        if (!useMailStore.getState().agentConfig) useMailStore.setState({ agentConfig: cfg });
      })
      .catch(() => {});
  }, [chatOpen, agentConfig]);

  const agent = agents.find((a) => a.id === selectedAgentId) ?? null;
  const ready = agent?.status === "ready";
  const historyNeedle = historyQuery.trim().toLowerCase();
  const filteredHistory = historyNeedle
    ? history.filter((record) => {
        const haystack = [
          record.title,
          ...record.messages.map((m) =>
            [m.text, m.toolInput, m.toolOutput].filter(Boolean).join(" "),
          ),
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(historyNeedle);
      })
    : history;

  useEffect(() => {
    if (mentionStart === null) return;
    if (!mentionAccountId) {
      setMentionItems([]);
      return;
    }
    const q = mentionQuery.trim();
    if (q.length === 1) {
      setMentionItems([]);
      setMentionLoading(false);
      return;
    }
    let cancelled = false;
    setMentionLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const [messages, contacts] = await Promise.all([
          q
            ? tauriMailClient.searchMessages(mentionAccountId, q)
            : tauriMailClient.listMessages({ accountId: mentionAccountId, limit: 8 }),
          tauriMailClient.listContacts(mentionAccountId).catch(() => []),
        ]);
        if (cancelled) return;
        const mailItems: MentionItem[] = messages.slice(0, 8).map((m) => ({
          kind: "mail",
          id: m.id,
          title: m.subject || "(no subject)",
          subtitle: `${m.from_name || m.from_addr}${m.from_name ? ` <${m.from_addr}>` : ""}`,
        }));
        const cq = q.toLowerCase();
        const contactItems: MentionItem[] = contacts
          .filter(
            (c) => !q || c.name.toLowerCase().includes(cq) || c.email.toLowerCase().includes(cq),
          )
          .slice(0, q ? 4 : 0)
          .map((c) => ({
            kind: "contact",
            id: c.email,
            title: c.name || c.email,
            subtitle: c.email,
          }));
        setMentionItems([...mailItems, ...contactItems]);
        setMentionIndex(0);
      } catch {
        if (!cancelled) setMentionItems([]);
      } finally {
        if (!cancelled) setMentionLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mentionStart, mentionQuery, mentionAccountId]);

  useEffect(() => {
    if (session) setNewChatMode(false);
  }, [session]);

  useEffect(() => {
    if (running) {
      if (!wasRunningRef.current) {
        wasRunningRef.current = true;
        setDetailsCollapsed(false);
      }
      return;
    }
    if (!wasRunningRef.current) return;
    wasRunningRef.current = false;
    const current = useAgentStore.getState().messages;
    const details = current.filter(
      (m) => m.role === "tool" || m.role === "thought" || (m.role === "system" && m.approval),
    );
    if (details.length === 0) return;
    setDetailOpen((prev) => {
      const updated = { ...prev };
      for (const m of details) updated[m.id] = false;
      return updated;
    });
    setDetailsCollapsed(true);
  }, [running]);

  useEffect(() => {
    if (session) autoStartRef.current = null;
  }, [session]);

  useEffect(() => {
    if (!chatOpen || !ready || session || starting || newChatMode || pendingContext || chatError) {
      return;
    }
    if (!selectedAgentId) return;
    const key = `${selectedAgentId}:${chatOpen}`;
    if (autoStartRef.current === key) return;
    autoStartRef.current = key;
    void startSession(selectedAgentId, { fresh: true });
  }, [
    chatOpen,
    ready,
    session,
    starting,
    newChatMode,
    selectedAgentId,
    pendingContext,
    chatError,
    startSession,
  ]);

  useEffect(() => {
    if (mentionStart === null) return;
    const el = mentionListRef.current?.querySelector<HTMLElement>(
      `[data-mention-idx="${mentionIndex}"]`,
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [mentionIndex, mentionStart]);

  useEffect(() => {
    if (mentionStart === null) return;
    const onDown = (e: MouseEvent) => {
      if (mentionRef.current?.contains(e.target as Node)) return;
      setMentionStart(null);
      setMentionLoading(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [mentionStart]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 52), 160)}px`;
  }, [draft]);

  useEffect(() => {
    if (autoScroll) {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [messages, permissions, chatError, autoScroll]);

  useEffect(() => {
    if (!policyOpen) return;
    const onDown = (e: MouseEvent) => {
      if (policyRef.current?.contains(e.target as Node)) return;
      setPolicyOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setPolicyOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [policyOpen]);

  useEffect(() => {
    if (!historyOpen) return;
    const onDown = (e: MouseEvent) => {
      if (historyRef.current?.contains(e.target as Node)) return;
      setHistoryOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setHistoryOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [historyOpen]);

  const startResize = (axis: "x" | "y" | "both", e: ReactPointerEvent<HTMLDivElement>) => {
    if (expanded) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const startPct = widthPct;
    const startH = height;
    const onMove = (ev: PointerEvent) => {
      if (axis !== "y") {
        const nextPct = Math.min(
          Math.max(startPct + ((startX - ev.clientX) / window.innerWidth) * 100, 40),
          60,
        );
        setWidthPct(nextPct);
        localStorage.setItem("velox_agent_width_pct", String(Math.round(nextPct)));
      }
      if (axis !== "x") {
        const nextH = Math.min(
          Math.max(startH + (startY - ev.clientY), 420),
          window.innerHeight - 24,
        );
        setHeight(nextH);
        localStorage.setItem("velox_agent_height", String(Math.round(nextH)));
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  if (!chatOpen) return null;

  if (minimized) {
    const lastMessage = [...messages]
      .reverse()
      .find((m) => m.role === "assistant" || m.role === "user" || m.role === "tool");
    return (
      <div
        style={{ zIndex: zIndex + 1 }}
        onPointerDownCapture={raise}
        className="fixed bottom-3 right-3 glass-float rounded-xl pl-2.5 pr-1.5 py-2 flex items-center gap-2.5"
      >
        <span className="w-8 h-8 rounded-full bg-[var(--espresso)] text-[var(--accent-fg)] flex items-center justify-center shrink-0">
          <Bot className="w-4 h-4" />
        </span>
        <div className="min-w-0">
          <div className="text-[11.5px] font-semibold text-[var(--espresso)] flex items-center gap-1.5">
            Mail Agent
            {running && (
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" />
            )}
          </div>
          <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[230px]">
            {running
              ? "Working…"
              : lastMessage
                ? lastMessage.text.replace(/\s+/g, " ").slice(0, 70)
                : (agent?.name ?? "Ready")}
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <Tooltip label="Restore chat panel" side="top">
            <button
              onClick={() => setMinimized(false)}
              aria-label="Expand agent chat"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          <Tooltip label="Close panel" side="top">
            <button
              onClick={() => closeChat()}
              aria-label="Close agent panel"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        </div>
      </div>
    );
  }

  const configOptions: AgentConfigOption[] = Array.isArray(session?.config_options)
    ? session.config_options
    : [];
  const selectableConfigs = configOptions.filter(
    (opt) => Array.isArray(opt.options) && opt.options.length > 0,
  );
  const modes = session?.modes?.availableModes ?? [];
  const hasConversation = messages.some((m) => m.role !== "system");
  const activePermission = permissions[0];
  const isDetailMessage = (m: AgentChatMessage) =>
    m.role === "tool" || m.role === "thought" || (m.role === "system" && Boolean(m.approval));
  const detailMessages = messages.filter(isDetailMessage);
  const thoughtCount = detailMessages.filter((m) => m.role === "thought").length;
  const approvalCount = detailMessages.filter((m) => m.role === "system").length;
  const toolCount = detailMessages.length - thoughtCount - approvalCount;
  const firstDetailId = detailMessages[0]?.id;
  const isDetailOpen = (message: AgentChatMessage) =>
    detailOpen[message.id] ?? (message.role === "tool" || Boolean(message.streaming));
  const toggleDetail = (message: AgentChatMessage) =>
    setDetailOpen((prev) => ({ ...prev, [message.id]: !isDetailOpen(message) }));
  const setAllDetails = (open: boolean) => {
    setDetailOpen((prev) => {
      const updated = { ...prev };
      for (const m of detailMessages) updated[m.id] = open;
      return updated;
    });
    setDetailsCollapsed(!open);
  };
  const toggleAllDetails = () => setAllDetails(detailsCollapsed);

  const setPolicy = async (next: "ask" | "auto") => {
    setPolicyOpen(false);
    let cfg = agentConfig;
    if (!cfg) {
      try {
        cfg = await tauriMailClient.getAgentConfig();
        useMailStore.setState({ agentConfig: cfg });
      } catch {
        return;
      }
    }
    if (next === (cfg.permission_policy === "auto" ? "auto" : "ask")) return;
    try {
      const saved = await tauriMailClient.updateAgentConfig({
        ...cfg,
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
    setHistoryOpen(false);
    setPolicyOpen(false);
    await resetChat();
    setNewChatMode(false);
    inputRef.current?.focus();
  };

  const ensureSession = async () => {
    if (session || starting || !selectedAgentId) return;
    setPolicyOpen(false);
    setNewChatMode(false);
    await startSession(selectedAgentId, { fresh: true });
  };

  const buildActiveMailContext = () => {
    const s = useMailStore.getState();
    const lines: string[] = [];
    const account = s.accounts.find((a) => a.id === s.activeAccountId);
    if (account) {
      lines.push(`Active account: ${account.name} <${account.email}> | account_id=${account.id}`);
    }
    const folder = s.folders.find((f) => f.id === s.activeFolderId);
    if (folder) {
      lines.push(
        `Active folder: ${folder.name} | folder_id=${folder.id}${folder.role ? ` | role=${folder.role}` : ""}`,
      );
    }
    const active = s.activeMessage;
    if (active) {
      lines.push(
        "Open message (use this directly unless the user asks for other mail; no need to search or call get_accounts/list_folders):",
      );
      lines.push(`- message_id: ${active.id}`);
      lines.push(`- account_id: ${active.account_id}`);
      lines.push(`- folder_id: ${active.folder_id}`);
      lines.push(`- thread_id: ${active.thread_id}`);
      if (active.message_id_header) {
        lines.push(`- message_id_header: ${active.message_id_header}`);
      }
      if (active.in_reply_to) lines.push(`- in_reply_to: ${active.in_reply_to}`);
      lines.push(`- from: ${active.from_name} <${active.from_addr}>`);
      if (active.to_addrs.length > 0) lines.push(`- to: ${active.to_addrs.join(", ")}`);
      if (active.cc_addrs.length > 0) lines.push(`- cc: ${active.cc_addrs.join(", ")}`);
      lines.push(`- subject: ${active.subject}`);
      lines.push(`- date: ${new Date(active.date_ts * 1000).toISOString()}`);
      if (active.labels?.length) lines.push(`- labels: ${active.labels.join(", ")}`);
      if (active.attachments?.length) {
        lines.push(
          `- attachments: ${active.attachments
            .map((a) => `${a.filename} (${a.content_type}, ${a.size_bytes} bytes)`)
            .join("; ")}`,
        );
      }
      const body = (active.body_text || "").trim();
      if (body) {
        lines.push(
          `- body_text:\n${body.slice(0, 6000)}${body.length > 6000 ? "\n...[truncated]" : ""}`,
        );
      }
    } else if (s.messages.length > 0) {
      lines.push("Currently visible messages in the active folder (newest first, up to 8):");
      for (const m of s.messages.slice(0, 8)) {
        lines.push(
          `- [${m.id}] ${m.subject || "(no subject)"} — ${m.from_name || m.from_addr} <${m.from_addr}> — ${new Date(m.date_ts * 1000).toISOString()} — unread=${!m.is_read} — ${m.snippet.slice(0, 200)}`,
        );
      }
    }
    if (s.selectedIds.size > 0) {
      const selected = s.messages.filter((m) => s.selectedIds.has(m.id)).slice(0, 10);
      if (selected.length > 0) {
        lines.push("Selected messages:");
        for (const m of selected) {
          lines.push(
            `- [${m.id}] ${m.subject || "(no subject)"} — ${m.from_name || m.from_addr} <${m.from_addr}> — ${new Date(m.date_ts * 1000).toISOString()}`,
          );
        }
      }
    }
    if (lines.length === 0) return "";
    return `VeloxMail active context (authoritative for the current selection; only look up other accounts/folders if the user explicitly asks for other mail):\n${lines.join("\n")}`;
  };

  const addFiles = (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    const accepted: PendingAttachment[] = [];
    for (const file of list) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        toast.error(`${file.name} is too large (max 25 MB).`);
        continue;
      }
      accepted.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name,
        mimeType: file.type || "application/octet-stream",
        size: file.size,
        file,
      });
    }
    if (accepted.length > 0) {
      setPendingAttachments((prev) => [...prev, ...accepted]);
    }
  };

  const removeAttachment = (id: string) => {
    setPendingAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const handleSend = async () => {
    const text = draft.trim();
    if ((!text && pendingAttachments.length === 0) || starting) return;
    const files = pendingAttachments;
    setDraft("");
    setPendingAttachments([]);
    setAutoScroll(true);
    try {
      const payload = await Promise.all(
        files.map(async (item) => ({
          name: item.name,
          mimeType: item.mimeType,
          dataBase64: await fileToBase64(item.file),
        })),
      );
      await sendPrompt(text, payload, buildActiveMailContext());
    } catch (err) {
      toast.error(`Could not attach files: ${String(err)}`);
    }
    inputRef.current?.focus();
  };

  const handleDraftChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const value = e.target.value;
    setDraft(value);
    const pos = e.target.selectionStart ?? value.length;
    const before = value.slice(0, pos);
    const match = before.match(/(^|\s)@([^\s@]*)$/);
    if (match) {
      setMentionStart(pos - match[2].length - 1);
      setMentionQuery(match[2]);
    } else {
      setMentionStart(null);
      setMentionLoading(false);
    }
  };

  const selectMention = (item: MentionItem) => {
    if (mentionStart === null) return;
    const textarea = inputRef.current;
    const pos = textarea?.selectionStart ?? draft.length;
    const insertion =
      item.kind === "mail" ? `@${item.title} [mail:${item.id}] ` : `@${item.title} <${item.id}> `;
    const next = draft.slice(0, mentionStart) + insertion + draft.slice(pos);
    const caret = mentionStart + insertion.length;
    setDraft(next);
    setMentionStart(null);
    setMentionQuery("");
    setMentionLoading(false);
    window.requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(caret, caret);
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionStart !== null && mentionItems.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionIndex((i) => Math.min(i + 1, mentionItems.length - 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const item = mentionItems[mentionIndex];
        if (item) selectMention(item);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionStart(null);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const agentOptions: ComboboxOption[] = [
    ...(selectedAgentId && !agents.some((a) => a.id === selectedAgentId)
      ? [
          {
            value: selectedAgentId,
            label: selectedAgentId,
            starred: favoriteAgentId === selectedAgentId,
            onToggleStar: () => toggleFavoriteAgent(selectedAgentId),
            starLabel:
              favoriteAgentId === selectedAgentId
                ? "Remove favorite agent"
                : "Pin as favorite agent",
            icon: <Bot className="w-3 h-3" />,
            iconClass: "combo-ico combo-ico-agent",
          },
        ]
      : []),
    ...agents.map((a) => ({
      value: a.id,
      label: `${a.name}${a.status === "ready" ? "" : " (not installed)"}`,
      starred: favoriteAgentId === a.id,
      onToggleStar: () => toggleFavoriteAgent(a.id),
      starLabel:
        favoriteAgentId === a.id ? `Remove ${a.name} from favorites` : `Pin ${a.name} as favorite`,
      icon: <Bot className="w-3 h-3" />,
      iconClass: "combo-ico combo-ico-agent",
    })),
  ];

  return (
    <>
      <div
        aria-hidden="true"
        style={{ zIndex }}
        className="fixed inset-0 bg-black/5 pointer-events-none"
      />
      <div
        style={
          expanded ? { zIndex: zIndex + 1 } : { zIndex: zIndex + 1, width: `${widthPct}vw`, height }
        }
        onPointerDownCapture={raise}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          if (!draggingFiles) setDraggingFiles(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setDraggingFiles(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDraggingFiles(false);
          if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
        }}
        className={`fixed bottom-3 right-3 glass-float rounded-2xl flex flex-col transition-[width,height] duration-150 ${
          expanded ? "left-3 top-3" : "max-w-[calc(100vw-24px)] max-h-[calc(100vh-24px)]"
        }`}
      >
        {draggingFiles && (
          <div className="pointer-events-none absolute inset-0 z-[60] rounded-2xl border-2 border-dashed border-[var(--mocha)] bg-[var(--bg-selected)]/80 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2 text-[11.5px] font-medium text-[var(--text-primary)]">
            <Plus className="w-5 h-5 text-[var(--mocha)]" />
            Drop files to attach
          </div>
        )}
        {!expanded && (
          <>
            <div
              onPointerDown={(e) => startResize("x", e)}
              title="Drag to resize width"
              className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize z-10"
            />
            <div
              onPointerDown={(e) => startResize("x", e)}
              title="Drag to resize width"
              className="absolute left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 z-30 h-14 w-4 rounded-full border border-[var(--border-ring)] bg-[var(--bg-surface-strong)] text-[var(--text-secondary)] shadow-sm flex items-center justify-center cursor-ew-resize hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <GripVertical className="w-3 h-3" />
            </div>
            <div
              onPointerDown={(e) => startResize("y", e)}
              title="Drag to resize height"
              className="absolute top-0 left-0 right-0 h-2 cursor-ns-resize z-10"
            />
            <div
              onPointerDown={(e) => startResize("y", e)}
              title="Drag to resize height"
              className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 h-4 w-14 rounded-full border border-[var(--border-ring)] bg-[var(--bg-surface-strong)] text-[var(--text-secondary)] shadow-sm flex items-center justify-center cursor-ns-resize hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <GripHorizontal className="w-3 h-3" />
            </div>
            <div
              onPointerDown={(e) => startResize("both", e)}
              title="Drag to resize"
              className="absolute left-0 top-0 -translate-x-1/2 -translate-y-1/2 w-4 h-4 cursor-nwse-resize z-30"
            />
          </>
        )}
        {/* Header */}
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-[var(--border-ring)] bg-[var(--bg-surface-strong)] rounded-t-2xl shrink-0">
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

          {detailMessages.length > 0 && (
            <Tooltip
              label={
                detailsCollapsed
                  ? "Expand all thoughts & tool calls"
                  : "Collapse all thoughts & tool calls"
              }
              side="bottom"
            >
              <button
                onClick={toggleAllDetails}
                className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-[10.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                aria-label={
                  detailsCollapsed
                    ? "Expand all thoughts and tool calls"
                    : "Collapse all thoughts and tool calls"
                }
              >
                {detailsCollapsed ? (
                  <ChevronsUpDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronsDownUp className="w-3.5 h-3.5" />
                )}
              </button>
            </Tooltip>
          )}
          <Tooltip label="New chat (starts a fresh conversation)" side="bottom">
            <button
              onClick={() => void handleNewChat()}
              disabled={starting || !selectedAgentId}
              className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-[10.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
              aria-label="New chat"
            >
              {starting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              New
            </button>
          </Tooltip>
          <Tooltip
            label={expanded ? "Restore panel size" : "Expand panel to fill the window"}
            side="bottom"
          >
            <button
              onClick={() => setExpanded((v) => !v)}
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              aria-label={expanded ? "Restore agent panel" : "Expand agent panel"}
            >
              {expanded ? <Shrink className="w-4 h-4" /> : <Expand className="w-4 h-4" />}
            </button>
          </Tooltip>
          <Tooltip label="Minimize to the corner" side="bottom">
            <button
              onClick={() => {
                setHistoryOpen(false);
                setMinimized(true);
              }}
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              aria-label="Minimize agent panel"
            >
              <Minus className="w-4 h-4" />
            </button>
          </Tooltip>
          <div ref={historyRef} className="relative">
            <Tooltip label="Past sessions" side="bottom">
              <button
                onClick={() => {
                  setHistoryOpen((v) => !v);
                  loadHistory();
                }}
                className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                aria-label="Chat history"
              >
                <History className="w-4 h-4" />
              </button>
            </Tooltip>
            {historyOpen && (
              <div className="popover-surface absolute right-0 top-9 z-50 w-72 max-h-80 overflow-y-auto rounded-xl p-1.5">
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Past sessions
                </div>
                {history.length > 0 && (
                  <div className="px-1 pb-1.5">
                    <div className="relative">
                      <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-[var(--text-muted)]" />
                      <input
                        value={historyQuery}
                        onChange={(e) => setHistoryQuery(e.target.value)}
                        placeholder="Search sessions..."
                        aria-label="Search past sessions"
                        className="h-8 w-full rounded-lg border border-[var(--border-ring)] bg-[var(--bg-surface)] py-0 pl-7 pr-2 text-[11px] leading-[1.2] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--mocha)]"
                      />
                    </div>
                  </div>
                )}
                {history.length === 0 ? (
                  <div className="px-2 py-3 text-[11px] text-[var(--text-secondary)]">
                    No saved sessions yet.
                  </div>
                ) : filteredHistory.length === 0 ? (
                  <div className="px-2 py-3 text-[11px] text-[var(--text-secondary)]">
                    No matching sessions.
                  </div>
                ) : (
                  filteredHistory.map((record) => (
                    <div
                      key={record.id}
                      className={`group flex items-center gap-1 rounded-lg hover:bg-[var(--bg-hover)] ${
                        session?.session_id === record.id ? "bg-[var(--bg-selected)]" : ""
                      }`}
                    >
                      <button
                        onClick={() => {
                          setHistoryOpen(false);
                          setNewChatMode(false);
                          void restoreHistory(record);
                        }}
                        className="flex-1 min-w-0 text-left px-2 py-1.5 flex flex-col gap-0.5"
                      >
                        <span className="text-[11.5px] text-[var(--text-primary)] truncate">
                          {record.title}
                        </span>
                        <span className="text-[9.5px] text-[var(--text-muted)]">
                          {new Date(record.updatedAt).toLocaleString()} · {record.messages.length}{" "}
                          messages
                        </span>
                      </button>
                      <Tooltip label="Delete session" side="left">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteHistory(record);
                          }}
                          aria-label="Delete session"
                          className="shrink-0 p-1.5 mr-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-surface)]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </Tooltip>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
          <Tooltip label="Close panel" side="left">
            <button
              onClick={() => closeChat()}
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              aria-label="Close agent panel"
            >
              <X className="w-4 h-4" />
            </button>
          </Tooltip>
        </div>

        {/* Messages */}
        <div className="relative flex-1 min-h-0">
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="h-full overflow-y-auto px-3.5 py-3 flex flex-col gap-2"
          >
            {!ready && !session && !starting && (
              <div className="shrink-0 rounded-xl p-3 bg-[var(--bg-selected)] border border-[var(--border-ring)] text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                {agent ? (
                  <>
                    <strong className="text-[var(--text-primary)]">{agent.name}</strong> is not
                    ready. Install it from Settings → Agents to start an ACP session.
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

            {messages.map((message) => {
              if (detailsCollapsed && detailMessages.length > 0) {
                if (message.id === firstDetailId) {
                  return (
                    <button
                      key="details-summary"
                      type="button"
                      onClick={() => setAllDetails(true)}
                      aria-label={`Expand ${thoughtCount} thought${thoughtCount === 1 ? "" : "s"}, ${toolCount} tool call${toolCount === 1 ? "" : "s"}, ${approvalCount} approval${approvalCount === 1 ? "" : "s"}`}
                      className={`shrink-0 self-start flex items-center gap-2 rounded-xl border bg-[var(--bg-surface-strong)] px-2.5 py-1.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] ${
                        running ? "velox-stream-glow" : "border-[var(--border-ring)]"
                      }`}
                    >
                      {thoughtCount > 0 && (
                        <span className="flex items-center gap-1">
                          <Brain
                            className={`w-3 h-3 shrink-0 ${running ? "text-[var(--mocha)]" : ""}`}
                          />
                          <span className={running ? "velox-shimmer" : undefined}>
                            {thoughtCount} Thought{thoughtCount > 1 ? "s" : ""}
                          </span>
                        </span>
                      )}
                      {thoughtCount > 0 && toolCount > 0 && (
                        <span className="text-[9px] text-[var(--text-muted)]">·</span>
                      )}
                      {toolCount > 0 && (
                        <span className="flex items-center gap-1">
                          <Wrench
                            className={`w-3 h-3 shrink-0 ${running ? "text-[var(--mocha)]" : ""}`}
                          />
                          <span className={running ? "velox-shimmer" : undefined}>
                            {toolCount} Tool Call{toolCount > 1 ? "s" : ""}
                          </span>
                        </span>
                      )}
                      {approvalCount > 0 && (thoughtCount > 0 || toolCount > 0) && (
                        <span className="text-[9px] text-[var(--text-muted)]">·</span>
                      )}
                      {approvalCount > 0 && (
                        <span className="flex items-center gap-1">
                          <ShieldCheck
                            className={`w-3 h-3 shrink-0 ${running ? "text-[var(--mocha)]" : ""}`}
                          />
                          <span className={running ? "velox-shimmer" : undefined}>
                            {approvalCount} Approval{approvalCount > 1 ? "s" : ""}
                          </span>
                        </span>
                      )}
                      {running && (
                        <Loader2 className="w-3 h-3 shrink-0 animate-spin text-[var(--mocha)]" />
                      )}
                      <ChevronDown className="w-3 h-3 shrink-0 text-[var(--text-muted)]" />
                    </button>
                  );
                }
                if (isDetailMessage(message)) return null;
              }
              if (message.role === "system") {
                if (message.approval) {
                  const rejected = message.approval === "rejected";
                  const auto = message.approval === "auto";
                  return (
                    <div
                      key={message.id}
                      className={`shrink-0 self-center flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium ${
                        rejected
                          ? "border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]"
                          : auto
                            ? "border-[var(--warning)]/40 bg-[var(--warning)]/10 text-[var(--warning)]"
                            : "border-[var(--success)]/40 bg-[var(--success)]/10 text-[var(--success)]"
                      }`}
                    >
                      {rejected ? (
                        <ShieldAlert className="w-3 h-3 shrink-0" />
                      ) : (
                        <ShieldCheck className="w-3 h-3 shrink-0" />
                      )}
                      <span>{message.text}</span>
                      {message.createdAt && (
                        <span className="opacity-70 flex items-center gap-1">
                          <Clock className="w-2.5 h-2.5" />
                          {formatTime(message.createdAt)}
                        </span>
                      )}
                    </div>
                  );
                }
                return (
                  <div
                    key={message.id}
                    className="shrink-0 self-center flex items-center gap-1 text-[10px] text-[var(--text-muted)] px-2 py-0.5 rounded-full bg-[var(--bg-surface-strong)]"
                  >
                    <Info className="w-2.5 h-2.5 shrink-0" />
                    <span>{message.text}</span>
                    {message.createdAt && (
                      <span className="opacity-70 flex items-center gap-1">
                        <Clock className="w-2.5 h-2.5" />
                        {formatTime(message.createdAt)}
                      </span>
                    )}
                  </div>
                );
              }
              if (message.role === "user") {
                return (
                  <div
                    key={message.id}
                    className="shrink-0 self-end flex flex-col items-end gap-0.5 max-w-[88%]"
                  >
                    <div className="rounded-2xl rounded-br-md px-3 py-2 text-[12.5px] leading-relaxed bg-[var(--espresso)] text-[var(--accent-fg)] whitespace-pre-wrap break-words">
                      {message.text}
                      {message.attachments && message.attachments.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {message.attachments.map((att, idx) => (
                            <span
                              key={`${att.name}-${idx}`}
                              className="inline-flex items-center gap-1 rounded-lg bg-black/10 px-1.5 py-0.5 text-[10px] font-normal"
                            >
                              <FileText className="w-3 h-3 shrink-0" />
                              <span className="max-w-[160px] truncate">{att.name}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className="flex items-center gap-1 text-[9px] text-[var(--text-muted)] pr-1">
                      {message.createdAt && (
                        <>
                          <Clock className="w-2.5 h-2.5" />
                          <span>{formatTime(message.createdAt)}</span>
                        </>
                      )}
                      <CopyButton text={message.text} label="Copy message" />
                    </span>
                  </div>
                );
              }
              if (message.role === "thought") {
                return (
                  <details
                    key={message.id}
                    open={isDetailOpen(message)}
                    className="shrink-0 rounded-xl bg-[var(--bg-surface-strong)]/60 border border-[var(--border-ring)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]"
                  >
                    <summary
                      onClick={(e) => {
                        e.preventDefault();
                        toggleDetail(message);
                      }}
                      className="cursor-pointer select-none flex items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]"
                    >
                      <Brain className="w-3 h-3 shrink-0" />
                      {message.streaming ? "Thinking…" : "Thought"}
                      <span className="ml-auto flex items-center gap-1 text-[9px] font-normal">
                        {message.createdAt && (
                          <>
                            <Clock className="w-2.5 h-2.5" />
                            <span>{formatTime(message.createdAt)}</span>
                          </>
                        )}
                        <CopyButton text={message.text} label="Copy thought" />
                      </span>
                    </summary>
                    <div className="mt-1.5 whitespace-pre-wrap break-words leading-relaxed">
                      {message.text}
                    </div>
                  </details>
                );
              }
              if (message.role === "tool") {
                return (
                  <ToolCallCard
                    key={message.id}
                    message={message}
                    open={isDetailOpen(message)}
                    onToggle={() => toggleDetail(message)}
                  />
                );
              }
              return (
                <div
                  key={message.id}
                  className="shrink-0 self-start max-w-[95%] rounded-2xl rounded-bl-md px-3 py-2 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)]"
                >
                  <Markdown text={message.text} />
                  {message.streaming && <span className="animate-pulse text-xs">▍</span>}
                  <div className="mt-1.5 flex items-center justify-end gap-1.5 text-[9px] text-[var(--text-muted)]">
                    {message.createdAt && (
                      <>
                        <Clock className="w-2.5 h-2.5" />
                        <span>{formatTime(message.createdAt)}</span>
                      </>
                    )}
                    <CopyButton text={message.text} label="Copy response" />
                  </div>
                  {message.meta && <MessageMetaFooter meta={message.meta} />}
                </div>
              );
            })}

            {!hasConversation && (ready || starting || session) && (
              <div className="shrink-0 flex flex-col items-center justify-center gap-3 py-8 px-4 text-center">
                <span className="w-10 h-10 rounded-2xl bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center">
                  <Bot className="w-5 h-5" />
                </span>
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    Ask about your mail
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--text-secondary)] leading-relaxed max-w-[270px]">
                    {session
                      ? "Session is active. Pick a suggestion or type your own question."
                      : "No active session yet — a fresh ACP session starts when you send your first message."}
                  </p>
                </div>
                <div className="w-full max-w-[320px] flex flex-col gap-1.5 text-left">
                  {[
                    {
                      icon: <Search className="w-3.5 h-3.5" />,
                      title: "Check recent mail",
                      hint: "Overview of the newest messages",
                      prompt: "Check my recent mail and summarize what's important.",
                    },
                    {
                      icon: <FileText className="w-3.5 h-3.5" />,
                      title: "Find a message",
                      hint: "Search by keyword, sender or date",
                      prompt: "Find the most recent invoices or receipts in my mail.",
                    },
                    {
                      icon: <Edit3 className="w-3.5 h-3.5" />,
                      title: "Draft a reply",
                      hint: "Creates a reviewable draft, never sends",
                      prompt: "Draft a reply to the latest personal email from a real person.",
                    },
                  ].map((suggestion) => (
                    <button
                      key={suggestion.title}
                      onClick={() => {
                        setAutoScroll(true);
                        void sendPrompt(suggestion.prompt, [], buildActiveMailContext());
                      }}
                      disabled={starting}
                      className="group w-full text-left rounded-xl border border-[var(--border-ring)] bg-[var(--bg-surface-strong)] px-3 py-2 flex items-start gap-2.5 hover:border-[var(--mocha)] transition-colors disabled:opacity-50"
                    >
                      <span className="mt-0.5 text-[var(--text-secondary)] group-hover:text-[var(--espresso)]">
                        {suggestion.icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[11.5px] font-medium text-[var(--text-primary)]">
                          {suggestion.title}
                        </span>
                        <span className="block text-[10px] text-[var(--text-secondary)]">
                          {suggestion.hint}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {chatError && (
              <div className="shrink-0 rounded-xl px-3 py-2 bg-[var(--bg-surface-strong)] border border-[var(--danger)] text-[11px] text-[var(--danger)] break-words">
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

        {/* Sticky permission step form */}
        {activePermission && (
          <div className="relative z-30 px-2.5 pt-2 shrink-0">
            <div className="rounded-2xl border border-[var(--mocha)]/50 bg-[var(--bg-elevated)] shadow-lg overflow-hidden">
              <div className="flex items-center gap-2 px-3 py-2 border-b border-[var(--border-ring)] bg-[var(--bg-selected)]/60">
                <ShieldAlert className="w-3.5 h-3.5 text-[var(--mocha)] shrink-0" />
                <span className="text-[10.5px] font-semibold text-[var(--text-primary)]">
                  Permission required
                </span>
                <span className="text-[9.5px] text-[var(--text-secondary)]">
                  Step 1 of {permissions.length}
                </span>
                <div className="ml-auto flex items-center gap-1">
                  {permissions.slice(0, 6).map((p, idx) => (
                    <span
                      key={p.requestId}
                      className={`h-1.5 w-4 rounded-full ${
                        idx === 0 ? "bg-[var(--mocha)]" : "bg-[var(--border-ring)]"
                      }`}
                    />
                  ))}
                  {permissions.length > 6 && (
                    <span className="text-[9px] text-[var(--text-muted)]">
                      +{permissions.length - 6}
                    </span>
                  )}
                </div>
              </div>
              <div className="px-3 py-2.5 flex flex-col gap-1">
                <div className="text-[11.5px] font-semibold text-[var(--text-primary)] break-words">
                  {activePermission.title}
                </div>
                <div className="text-[10.5px] text-[var(--text-secondary)]">
                  The agent is waiting for your approval to continue ({activePermission.toolKind}
                  ).
                </div>
                {permissions.length > 1 && (
                  <div className="text-[9.5px] text-[var(--text-muted)] truncate">
                    Up next: {permissions[1].title}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 px-3 pb-3">
                {activePermission.options.map((option) => {
                  const allow = option.kind === "allow_once" || option.kind === "allow_always";
                  return (
                    <Tooltip
                      key={option.optionId}
                      label={
                        allow
                          ? "Approve this action for this request only"
                          : `Respond with: ${option.name}`
                      }
                      side="top"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          void respondPermission(activePermission.requestId, option.optionId)
                        }
                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer ${
                          allow
                            ? "bg-[var(--espresso)] text-[var(--accent-fg)] hover:opacity-95"
                            : "bg-[var(--bg-surface)] border border-[var(--border-ring)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {allow ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />}
                        {option.name}
                      </button>
                    </Tooltip>
                  );
                })}
                <Tooltip label="Deny this request (agent continues without it)" side="top">
                  <button
                    type="button"
                    onClick={() => void respondPermission(activePermission.requestId, null)}
                    className="ml-auto flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-[var(--bg-surface)] border border-[var(--border-ring)] text-[var(--text-secondary)] hover:text-[var(--danger)] hover:border-[var(--danger)]/40"
                  >
                    <X className="w-3 h-3" /> Reject
                  </button>
                </Tooltip>
              </div>
            </div>
          </div>
        )}

        {/* Composer */}
        <div className="relative z-20 px-2.5 pb-2.5 pt-1 shrink-0">
          <div className="popover-surface rounded-2xl focus-within:border-[var(--mocha)] transition-colors">
            <div className="flex flex-wrap items-center gap-1.5 px-2 pt-1.5 pb-1.5 border-b border-[var(--border-ring)]/60">
              <Combobox
                value={selectedAgentId ?? ""}
                onChange={(v) => {
                  selectAgent(v);
                  setMentionStart(null);
                  setNewChatMode(false);
                  const next = agents.find((a) => a.id === v);
                  if (next?.status === "ready") void startSession(v, { fresh: true });
                }}
                ariaLabel="Agent"
                icon={<Bot className="w-3 h-3" />}
                searchable
                searchPlaceholder="Search agents..."
                className="max-w-[145px]"
                options={agentOptions}
              />
              {selectableConfigs.map((opt) => {
                const values = opt.options ?? [];
                const key = `${opt.category ?? ""} ${opt.name ?? ""} ${opt.id}`.toLowerCase();
                const isModel = key.includes("model");
                const isEffort =
                  key.includes("effort") || key.includes("thought") || key.includes("reasoning");
                const optionIcon = isModel ? (
                  <Cpu className="w-3 h-3" />
                ) : isEffort ? (
                  <Gauge className="w-3 h-3" />
                ) : (
                  <SlidersHorizontal className="w-3 h-3" />
                );
                const favoriteValue =
                  selectedAgentId != null
                    ? favoriteConfigValues[`${selectedAgentId}:${opt.id}`]
                    : undefined;
                const starFor = (optionValue: string) =>
                  selectedAgentId
                    ? () => toggleFavoriteConfigValue(selectedAgentId, opt.id, optionValue)
                    : undefined;
                const starLabelFor = (optionValue: string, label: string) =>
                  favoriteValue === optionValue
                    ? `Remove ${label} as default`
                    : `Use ${label} as default`;
                const options: ComboboxOption[] = values.map((o) => ({
                  value: o.value,
                  label: o.name ?? o.value,
                  ...(o.description ? { description: o.description } : {}),
                  starred: favoriteValue === o.value,
                  onToggleStar: starFor(o.value),
                  starLabel: starLabelFor(o.value, o.name ?? o.value),
                  icon: optionIcon,
                  iconClass: `combo-ico ${
                    isModel
                      ? providerTone(o.value)
                      : isEffort
                        ? "combo-ico-effort"
                        : "combo-ico-mode"
                  }`,
                }));
                if (opt.currentValue && !options.some((o) => o.value === opt.currentValue)) {
                  options.unshift({
                    value: opt.currentValue,
                    label: opt.currentValue,
                    starred: favoriteValue === opt.currentValue,
                    onToggleStar: starFor(opt.currentValue),
                    starLabel: starLabelFor(opt.currentValue, opt.currentValue),
                    icon: optionIcon,
                    iconClass: `combo-ico ${
                      isModel
                        ? providerTone(opt.currentValue)
                        : isEffort
                          ? "combo-ico-effort"
                          : "combo-ico-mode"
                    }`,
                  });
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
                    icon: <SlidersHorizontal className="w-3 h-3" />,
                    iconClass: "combo-ico combo-ico-mode",
                  }))}
                />
              )}
              {ready && !session && !starting && (
                <>
                  <button
                    type="button"
                    onClick={() => void ensureSession()}
                    aria-label="Model"
                    className="inline-flex items-center gap-1.5 h-7 rounded-xl border border-dashed border-[var(--border-ring)] bg-[var(--bg-surface-strong)] px-2.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--mocha)] hover:text-[var(--text-primary)]"
                  >
                    <Cpu className="w-3 h-3" /> Model
                  </button>
                  <button
                    type="button"
                    onClick={() => void ensureSession()}
                    aria-label="Effort"
                    className="inline-flex items-center gap-1.5 h-7 rounded-xl border border-dashed border-[var(--border-ring)] bg-[var(--bg-surface-strong)] px-2.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--mocha)] hover:text-[var(--text-primary)]"
                  >
                    <Gauge className="w-3 h-3" /> Effort
                  </button>
                  <button
                    type="button"
                    onClick={() => void ensureSession()}
                    aria-label="Mode"
                    className="inline-flex items-center gap-1.5 h-7 rounded-xl border border-dashed border-[var(--border-ring)] bg-[var(--bg-surface-strong)] px-2.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--mocha)] hover:text-[var(--text-primary)]"
                  >
                    <SlidersHorizontal className="w-3 h-3" /> Mode
                  </button>
                  <span className="text-[9.5px] text-[var(--text-muted)] px-1">
                    Click to load model & mode options
                  </span>
                </>
              )}
              {starting && !session && (
                <span className="flex items-center gap-1.5 text-[10px] text-[var(--text-secondary)] px-1">
                  <Loader2 className="w-3 h-3 animate-spin" /> Loading model & mode options...
                </span>
              )}
            </div>

            {pendingContext && (
              <div className="flex items-center justify-between gap-2 px-2.5 pt-2">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-ring)] bg-[var(--bg-selected)] px-2 py-1 text-[10px] font-medium text-[var(--espresso)]">
                  <Mail className="w-3 h-3 shrink-0" /> Email context attached
                </span>
                <button
                  type="button"
                  onClick={clearPendingContext}
                  aria-label="Remove attached email context"
                  className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)]"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
            {pendingAttachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5 px-2.5 pt-2">
                {pendingAttachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1.5 max-w-[220px] rounded-lg border border-[var(--border-ring)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--text-primary)]"
                  >
                    <FileText className="w-3 h-3 shrink-0 text-[var(--text-secondary)]" />
                    <span className="min-w-0 flex-1 truncate">{att.name}</span>
                    <span className="text-[9px] text-[var(--text-muted)] shrink-0">
                      {formatFileSize(att.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeAttachment(att.id)}
                      aria-label={`Remove ${att.name}`}
                      className="shrink-0 p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div ref={mentionRef} className="relative">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              {mentionStart !== null && (
                <div className="popover-surface absolute bottom-full left-0 right-0 mb-1.5 z-50 rounded-xl overflow-hidden">
                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 border-b border-[var(--border-ring)] text-[9.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    <AtSign className="w-3 h-3" />
                    Reference mail or contact
                    {mentionLoading && (
                      <span className="ml-auto flex items-center gap-1 text-[9px] font-medium normal-case tracking-normal text-[var(--text-secondary)]">
                        <Loader2 className="w-3 h-3 animate-spin" /> Searching…
                      </span>
                    )}
                  </div>
                  <div
                    ref={mentionListRef}
                    className={`max-h-56 overflow-y-auto p-1 transition-opacity ${
                      mentionLoading && mentionItems.length > 0 ? "opacity-50" : ""
                    }`}
                  >
                    {mentionLoading && mentionItems.length === 0 ? (
                      <div className="px-2 py-2 text-[11px] text-[var(--text-secondary)] flex items-center gap-1.5">
                        <Loader2 className="w-3 h-3 animate-spin" /> Searching mail...
                      </div>
                    ) : mentionQuery.trim().length === 1 ? (
                      <div className="px-2 py-2 text-[11px] text-[var(--text-secondary)]">
                        Type at least 2 characters to search…
                      </div>
                    ) : mentionItems.length === 0 ? (
                      <div className="px-2 py-2 text-[11px] text-[var(--text-secondary)]">
                        No matching mail or contacts.
                      </div>
                    ) : (
                      mentionItems.map((item, idx) => (
                        <button
                          key={`${item.kind}-${item.id}`}
                          type="button"
                          data-mention-idx={idx}
                          onMouseEnter={() => setMentionIndex(idx)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            selectMention(item);
                          }}
                          className={`w-full text-left flex items-center gap-2 px-2 py-1.5 rounded-lg border transition-colors ${
                            idx === mentionIndex
                              ? "bg-[var(--bg-selected)] border-[var(--mocha)]"
                              : "border-transparent hover:bg-[var(--bg-hover)]"
                          }`}
                        >
                          <span className="mt-0.5 text-[var(--text-secondary)] shrink-0">
                            {item.kind === "mail" ? (
                              <Mail className="w-3.5 h-3.5" />
                            ) : (
                              <User className="w-3.5 h-3.5" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[11.5px] text-[var(--text-primary)] truncate">
                              {item.title}
                            </span>
                            <span className="block text-[10px] text-[var(--text-secondary)] truncate">
                              {item.subtitle}
                            </span>
                          </span>
                          {idx === mentionIndex && (
                            <span className="text-[9px] text-[var(--mocha)] shrink-0">↵</span>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
              <textarea
                ref={inputRef}
                value={draft}
                onChange={handleDraftChange}
                onKeyDown={handleKeyDown}
                rows={2}
                placeholder={
                  ready
                    ? pendingContext
                      ? "Ask about this email..."
                      : "Ask about your mail... type @ to reference a mail"
                    : "Install an agent to start chatting..."
                }
                disabled={starting}
                className="w-full resize-none bg-transparent pl-3 pr-24 pt-2 pb-9 text-[11.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none border-0 focus:outline-none disabled:opacity-60 min-h-[52px] max-h-40 overflow-y-auto"
              />
              <div className="absolute left-2 bottom-2">
                <Tooltip label="Attach files (or drop them here)" side="top">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={starting}
                    aria-label="Attach files"
                    className="w-8 h-8 rounded-full flex items-center justify-center border border-[var(--border-ring)] bg-[var(--bg-surface-strong)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </Tooltip>
              </div>
              <div ref={policyRef} className="absolute right-12 bottom-2">
                <button
                  onClick={() => setPolicyOpen((v) => !v)}
                  aria-haspopup="listbox"
                  aria-expanded={policyOpen}
                  className={`flex items-center gap-1 h-8 px-2.5 rounded-full text-[10px] font-semibold border disabled:opacity-40 ${
                    policy === "auto" ? "policy-pill-auto" : "policy-pill-ask"
                  }`}
                >
                  <ShieldAlert className="w-3 h-3" />
                  {policy === "auto" ? "Auto" : "Ask"}
                  <ChevronDown
                    className={`w-3 h-3 opacity-70 transition-transform ${policyOpen ? "rotate-180" : ""}`}
                  />
                </button>

                {policyOpen && (
                  <div className="popover-surface absolute bottom-10 right-0 z-50 w-80 rounded-2xl p-2 flex flex-col gap-1">
                    <div className="flex items-center gap-1.5 px-2 pt-1 pb-1.5 text-[9.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      <ShieldAlert className="w-3 h-3 shrink-0" />
                      Permission guardrails
                    </div>

                    <button
                      onClick={() => void setPolicy("ask")}
                      className={`w-full text-left rounded-xl px-2.5 py-2.5 flex items-start gap-2.5 border transition-colors ${
                        policy === "ask"
                          ? "policy-pill-ask"
                          : "border-transparent hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-[var(--success)]/15 text-[var(--success)]">
                        <ShieldCheck className="w-4 h-4" />
                      </span>
                      <span className="min-w-0 flex-1 text-left">
                        <span className="flex items-center gap-1.5 text-[11.5px] font-semibold leading-none text-[var(--text-primary)]">
                          Ask
                          <span className="text-[8.5px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                            Recommended
                          </span>
                          {policy === "ask" && (
                            <Check className="w-3.5 h-3.5 text-[var(--success)] ml-auto shrink-0" />
                          )}
                        </span>
                        <span className="block mt-1.5 text-[10px] leading-[1.5] text-[var(--text-secondary)]">
                          Approve every tool call and permission request in chat before the agent
                          can act on your mail.
                        </span>
                      </span>
                    </button>

                    <button
                      onClick={() => void setPolicy("auto")}
                      className={`w-full text-left rounded-xl px-2.5 py-2.5 flex items-start gap-2.5 border transition-colors ${
                        policy === "auto"
                          ? "policy-pill-auto"
                          : "border-transparent hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-[var(--warning)]/15 text-[var(--warning)]">
                        <Zap className="w-4 h-4" />
                      </span>
                      <span className="min-w-0 flex-1 text-left">
                        <span className="flex items-center gap-1.5 text-[11.5px] font-semibold leading-none text-[var(--text-primary)]">
                          Auto
                          <span className="text-[8.5px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                            Hands-off
                          </span>
                          {policy === "auto" && (
                            <Check className="w-3.5 h-3.5 text-[var(--warning)] ml-auto shrink-0" />
                          )}
                        </span>
                        <span className="block mt-1.5 text-[10px] leading-[1.5] text-[var(--text-secondary)]">
                          Auto-approves allow_once actions and writes them to the audit log.
                          Questions and plan approvals still ask you.
                        </span>
                      </span>
                    </button>

                    <div className="mx-1 mt-0.5 pt-1.5 border-t border-[var(--border-ring)] flex items-start gap-1.5 text-[9.5px] leading-relaxed text-[var(--text-muted)]">
                      <Lock className="w-3 h-3 shrink-0 mt-px" />
                      <span>
                        Mutating mail tools (draft, move, rule, memory) always respect this policy
                        and every decision is recorded in the audit log.
                      </span>
                    </div>
                  </div>
                )}
              </div>
              {running ? (
                <button
                  onClick={() => void cancel()}
                  className="absolute right-2 bottom-2 w-8 h-8 rounded-full flex items-center justify-center bg-[var(--danger)] text-white shadow-sm hover:opacity-90"
                  aria-label="Stop generating"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              ) : (
                <button
                  onClick={() => void handleSend()}
                  disabled={
                    (!draft.trim() && pendingAttachments.length === 0) ||
                    starting ||
                    !selectedAgentId
                  }
                  className="absolute right-2 bottom-2 w-8 h-8 rounded-full flex items-center justify-center bg-[var(--espresso)] text-[var(--accent-fg)] shadow-sm hover:opacity-95 disabled:opacity-35 disabled:cursor-not-allowed"
                  aria-label="Send message"
                >
                  {starting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
            </div>
            {(tokenUsage || contextUsage) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5 border-t border-[var(--border-ring)]/60 text-[9.5px] text-[var(--text-muted)]">
                {contextUsage && (
                  <span className="flex items-center gap-1">
                    <Activity className="w-2.5 h-2.5" />
                    Context {formatTokens(contextUsage.used)} / {formatTokens(contextUsage.size)}
                    {contextUsage.cost?.amount
                      ? ` · $${contextUsage.cost.amount.toFixed(4)} ${contextUsage.cost.currency ?? ""}`
                      : ""}
                  </span>
                )}
                {tokenUsage && (
                  <span className="flex items-center gap-1">
                    <Cpu className="w-2.5 h-2.5" />
                    Last turn: in {formatTokens(tokenUsage.inputTokens)} · out{" "}
                    {formatTokens(tokenUsage.outputTokens)}
                    {tokenUsage.thoughtTokens
                      ? ` · thought ${formatTokens(tokenUsage.thoughtTokens)}`
                      : ""}
                    {tokenUsage.cachedReadTokens
                      ? ` · cached ${formatTokens(tokenUsage.cachedReadTokens)}`
                      : ""}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
