import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Archive,
  ArrowUp,
  Check,
  CheckCheck,
  ChevronDown,
  Clock,
  Inbox,
  Loader2,
  Mail,
  MailOpen,
  Paperclip,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import {
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { AppLogo } from "../../components/AppLogo";
import { Tooltip } from "../../components/Tooltip";
import {
  MAIL_AI_ACTIONS,
  type MailAiActionId,
  askAboutMail,
  runMailAiAction,
} from "../../lib/mailAi";
import { tauriMailClient } from "../../providers/TauriMailClient";
import { type FilterTab, useMailStore } from "../../store/useMailStore";
import type { Contact, MessageSummary } from "../../types";

function formatShortTime(ts: number): string {
  const d = new Date(ts * 1000);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase() || "?";
}

interface ContextMenuState {
  x: number;
  y: number;
  message: MessageSummary;
}

type DateGroupKey = "today" | "yesterday" | "week" | "month" | "older";

const GROUP_LABELS: Record<DateGroupKey, string> = {
  today: "Today",
  yesterday: "Yesterday",
  week: "This Week",
  month: "This Month",
  older: "Older",
};

const GROUP_ORDER: DateGroupKey[] = ["today", "yesterday", "week", "month", "older"];

function dateGroupOf(ts: number, now: Date): DateGroupKey {
  const day = new Date(ts * 1000);
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOfDay(now) - startOfDay(day)) / 86_400_000);
  if (diffDays <= 0) return "today";
  if (diffDays === 1) return "yesterday";
  if (diffDays < 7) return "week";
  if (diffDays < 31) return "month";
  return "older";
}

type ListItem =
  | { type: "header"; key: DateGroupKey; label: string; count: number }
  | { type: "message"; message: MessageSummary };

const SEARCH_OPERATORS: { label: string; token: string }[] = [
  { label: "From sender", token: "from:" },
  { label: "To recipient", token: "to:" },
  { label: "Subject", token: "subject:" },
  { label: "Folder", token: "in:" },
  { label: "Unread", token: "is:unread" },
  { label: "Starred", token: "is:starred" },
  { label: "Has attachment", token: "has:attachment" },
  { label: "After date", token: "after:2024-01-01" },
  { label: "Before date", token: "before:2024-12-31" },
];

export function MessageList() {
  const {
    messages,
    activeAccountId,
    selectedIds,
    activeMessage,
    filterTab,
    searchQuery,
    loadingMessages,
    loadingMore,
    hasMoreMessages,
    loadMoreMessages,
    density,
    folders,
    virtualView,
    snoozedUntil,
    setFilterTab,
    setSearchQuery,
    openMessage,
    toggleSelect,
    setSelection,
    clearSelection,
    markRead,
    markFolderAllRead,
    toggleStar,
    archiveMessages,
    deleteMessages,
    moveMessages,
    snoozeMessage,
    syncActiveAccount,
    syncProgress,
  } = useMailStore(
    useShallow((s) => ({
      messages: s.messages,
      activeAccountId: s.activeAccountId,
      selectedIds: s.selectedIds,
      activeMessage: s.activeMessage,
      filterTab: s.filterTab,
      searchQuery: s.searchQuery,
      loadingMessages: s.loadingMessages,
      loadingMore: s.loadingMore,
      hasMoreMessages: s.hasMoreMessages,
      loadMoreMessages: s.loadMoreMessages,
      density: s.density,
      folders: s.folders,
      virtualView: s.virtualView,
      snoozedUntil: s.snoozedUntil,
      setFilterTab: s.setFilterTab,
      setSearchQuery: s.setSearchQuery,
      openMessage: s.openMessage,
      toggleSelect: s.toggleSelect,
      setSelection: s.setSelection,
      clearSelection: s.clearSelection,
      markRead: s.markRead,
      markFolderAllRead: s.markFolderAllRead,
      toggleStar: s.toggleStar,
      archiveMessages: s.archiveMessages,
      deleteMessages: s.deleteMessages,
      moveMessages: s.moveMessages,
      snoozeMessage: s.snoozeMessage,
      syncActiveAccount: s.syncActiveAccount,
      syncProgress: s.syncProgress,
    })),
  );
  const parentRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [showSearchHelp, setShowSearchHelp] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<DateGroupKey>>(new Set());
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const searchHelpRef = useRef<HTMLDivElement>(null);

  // Contacts for search-operator autocomplete (works across every filter tab).
  useEffect(() => {
    if (!activeAccountId) return;
    tauriMailClient
      .listContacts(activeAccountId)
      .then(setContacts)
      .catch(() => {});
  }, [activeAccountId]);

  const toggleGroup = (key: DateGroupKey) =>
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const searchSuggestions = useMemo(() => {
    if (!searchFocused) return [] as Contact[];
    const m = searchQuery.match(/(?:^|\s)(from|to):([^\s]*)$/i);
    if (!m) return [] as Contact[];
    const q = m[2].trim().toLowerCase();
    if (q.length === 0) return [] as Contact[];
    return contacts
      .filter((c) => c.email.toLowerCase().includes(q) || (c.name || "").toLowerCase().includes(q))
      .slice(0, 6);
  }, [searchQuery, searchFocused, contacts]);

  const pickSearchSuggestion = (email: string) => {
    setSearchQuery(searchQuery.replace(/(from:|to:)[^\s]*$/i, `$1${email}`));
    setSearchFocused(false);
  };

  const operatorChips = useMemo(
    () => searchQuery.split(/\s+/).filter((t) => t.includes(":")),
    [searchQuery],
  );

  const removeSearchToken = (token: string) => {
    const next = searchQuery
      .split(/\s+/)
      .filter((t) => t !== token)
      .join(" ")
      .trim();
    setSearchQuery(next);
  };

  useEffect(() => {
    if (!showSearchHelp) return;
    const onDown = (e: MouseEvent) => {
      if (searchHelpRef.current && !searchHelpRef.current.contains(e.target as Node)) {
        setShowSearchHelp(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [showSearchHelp]);

  const activeSync = activeAccountId ? syncProgress[activeAccountId] : undefined;
  const isSyncing = syncing || activeSync?.status === "syncing";

  const handleSync = async () => {
    setSyncing(true);
    try {
      await syncActiveAccount();
    } finally {
      // keep the spin visible briefly so the action feels responsive
      window.setTimeout(() => setSyncing(false), 700);
    }
  };

  const scrollToTop = () => {
    const el = parentRef.current;
    if (!el) return;
    el.scrollTo({ top: 0, behavior: "smooth" });
    // Smooth scrolling can be interrupted by virtualizer re-measurement when a
    // long list (after pagination) is involved; force the final position.
    window.setTimeout(() => {
      if (parentRef.current && parentRef.current.scrollTop > 0) {
        parentRef.current.scrollTop = 0;
      }
    }, 700);
  };

  const filteredMessages = useMemo(() => {
    let list = messages;
    if (virtualView === "snoozed") {
      list = list.filter((m) => Boolean(snoozedUntil[m.id]));
    }
    if (filterTab === "unread") list = list.filter((m) => !m.is_read);
    else if (filterTab === "starred") list = list.filter((m) => m.is_starred);
    else if (filterTab === "attachments") list = list.filter((m) => m.has_attachments);
    return list;
  }, [messages, filterTab, virtualView, snoozedUntil]);

  const unreadCount = useMemo(() => messages.filter((m) => !m.is_read).length, [messages]);

  const rowHeight = density === "compact" ? 64 : 84;

  const listItems = useMemo<ListItem[]>(() => {
    const now = new Date();
    const buckets = new Map<DateGroupKey, MessageSummary[]>();
    for (const m of filteredMessages) {
      const key = dateGroupOf(m.date_ts, now);
      const arr = buckets.get(key);
      if (arr) arr.push(m);
      else buckets.set(key, [m]);
    }
    const items: ListItem[] = [];
    for (const key of GROUP_ORDER) {
      const group = buckets.get(key);
      if (!group || group.length === 0) continue;
      items.push({ type: "header", key, label: GROUP_LABELS[key], count: group.length });
      if (!collapsedGroups.has(key)) {
        for (const message of group) items.push({ type: "message", message });
      }
    }
    return items;
  }, [filteredMessages, collapsedGroups]);

  const virtualizer = useVirtualizer({
    count: listItems.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) => (listItems[index]?.type === "header" ? 34 : rowHeight),
    // Key measurements by identity, not index. Without this, collapsing a
    // group / reloading mail shifts indices and leaves stale row heights,
    // which shows up as a phantom ~one-card gap under a group header.
    getItemKey: (index) => {
      const item = listItems[index];
      if (!item) return index;
      return item.type === "header" ? `h:${item.key}` : `m:${item.message.id}`;
    },
    overscan: 8,
  });

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [contextMenu]);

  // Escape clears the current selection.
  useEffect(() => {
    if (selectedIds.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") clearSelection();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selectedIds.size, clearSelection]);

  const allSelected = filteredMessages.length > 0 && selectedIds.size === filteredMessages.length;

  const toggleSelectAll = () => {
    if (allSelected) clearSelection();
    else setSelection(filteredMessages.map((m) => m.id));
  };

  const selectRangeTo = (id: string) => {
    const anchor = anchorRef.current;
    if (!anchor) {
      setSelection([id]);
      anchorRef.current = id;
      return;
    }
    const a = filteredMessages.findIndex((m) => m.id === anchor);
    const b = filteredMessages.findIndex((m) => m.id === id);
    if (a < 0 || b < 0) {
      setSelection([id]);
      anchorRef.current = id;
      return;
    }
    const [start, end] = a < b ? [a, b] : [b, a];
    setSelection(filteredMessages.slice(start, end + 1).map((m) => m.id));
  };

  const handleRowClick = (e: ReactMouseEvent, m: MessageSummary) => {
    if (e.shiftKey) {
      e.preventDefault();
      selectRangeTo(m.id);
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      toggleSelect(m.id);
      anchorRef.current = m.id;
      return;
    }
    openMessage(m.id);
    anchorRef.current = m.id;
  };

  const handleContextMenu = (e: ReactMouseEvent, m: MessageSummary) => {
    e.preventDefault();
    if (!selectedIds.has(m.id)) setSelection([m.id]);
    anchorRef.current = m.id;
    const menuWidth = 232;
    const menuHeight = 440;
    const x = Math.min(e.clientX, Math.max(8, window.innerWidth - menuWidth - 8));
    const y = Math.min(e.clientY, Math.max(8, window.innerHeight - menuHeight - 8));
    setContextMenu({ x, y, message: m });
  };

  const handleContextAiAction = (actionId: MailAiActionId) => {
    const message = contextMenu?.message;
    if (!message) return;
    void runMailAiAction(message.id, actionId).then((result) => {
      if (!result.ok) toast.error(result.error ?? "AI action failed");
    });
  };

  const handleContextAskAi = () => {
    const message = contextMenu?.message;
    if (!message) return;
    void askAboutMail(message.id).then((result) => {
      if (!result.ok) toast.error(result.error ?? "Could not open agent chat");
    });
  };

  const contextTargets = contextMenu
    ? selectedIds.has(contextMenu.message.id) && selectedIds.size > 1
      ? [...selectedIds]
      : [contextMenu.message.id]
    : [];

  const runContextAction = (fn: () => void) => {
    fn();
    setContextMenu(null);
    clearSelection();
  };

  const tabs: { id: FilterTab; label: string; count?: number; icon: ReactNode }[] = [
    { id: "all", label: "All", icon: <Inbox className="w-3 h-3" /> },
    { id: "unread", label: "Unread", count: unreadCount, icon: <Mail className="w-3 h-3" /> },
    { id: "starred", label: "Starred", icon: <Star className="w-3 h-3" /> },
    { id: "attachments", label: "Files", icon: <Paperclip className="w-3 h-3" /> },
  ];

  return (
    <section className="relative glass-panel h-full rounded-2xl flex flex-col overflow-hidden select-none">
      {/* Top Search & Sync */}
      <div className="p-3 border-b border-[var(--border-ring)] flex flex-col gap-2.5">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="velox-search-input"
              type="search"
              value={searchQuery}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => window.setTimeout(() => setSearchFocused(false), 120)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setSearchQuery("");
                if (e.key === "Enter" && searchSuggestions.length > 0) {
                  e.preventDefault();
                  pickSearchSuggestion(searchSuggestions[0].email);
                }
              }}
              placeholder="Search mail… (try from:, is:unread, has:attachment)"
              className="w-full pl-8 pr-8 py-1.5 rounded-xl text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                <X className="w-3 h-3" />
              </button>
            )}
            {searchFocused && searchSuggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1 z-50 glass-float rounded-xl p-1 shadow-xl max-h-56 overflow-y-auto">
                {searchSuggestions.map((c) => (
                  <button
                    key={c.email}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickSearchSuggestion(c.email);
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                  >
                    <span className="w-6 h-6 rounded-full bg-[var(--latte)] text-[var(--espresso)] text-[9.5px] font-semibold flex items-center justify-center shrink-0">
                      {getInitials(c.name || c.email)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[11px] font-medium text-[var(--espresso)] truncate">
                        {c.name || c.email}
                      </span>
                      <span className="block text-[10px] text-[var(--text-muted)] truncate">
                        {c.email}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div ref={searchHelpRef} className="relative">
            <Tooltip label="Search filters">
              <button
                onClick={() => setShowSearchHelp((v) => !v)}
                aria-label="Search filters"
                className={`p-2 rounded-xl border transition-colors ${
                  showSearchHelp
                    ? "bg-[var(--bg-selected)] border-[var(--accent)] text-[var(--espresso)]"
                    : "bg-[var(--bg-surface-strong)] border-[var(--border-ring)] text-[var(--text-secondary)] hover:text-[var(--espresso)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            </Tooltip>

            {showSearchHelp && (
              <div className="absolute right-0 top-full mt-1.5 w-60 glass-modal rounded-xl p-1.5 z-50 shadow-xl">
                <div className="px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Search filters
                </div>
                {SEARCH_OPERATORS.map((op) => (
                  <button
                    key={op.token}
                    onClick={() => {
                      setSearchQuery(`${searchQuery} ${op.token}`.trim());
                      setShowSearchHelp(false);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-1.5 py-1 rounded-lg hover:bg-[var(--bg-hover)] text-left"
                  >
                    <span className="text-[11px] text-[var(--text-primary)]">{op.label}</span>
                    <code className="text-[10px] text-[var(--mocha)]">{op.token}</code>
                  </button>
                ))}
                <div className="px-1.5 py-1.5 mt-0.5 border-t border-[var(--border-ring)] text-[10px] text-[var(--text-muted)] leading-snug">
                  Combine filters with free text, e.g.{" "}
                  <code className="text-[var(--espresso)]">from:github is:unread</code>
                </div>
              </div>
            )}
          </div>

          <Tooltip label={isSyncing ? (activeSync?.detail ?? "Syncing…") : "Sync now"}>
            <button
              onClick={handleSync}
              aria-label="Sync IMAP"
              className="p-2 rounded-xl bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-secondary)] hover:text-[var(--espresso)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin" : ""}`} />
            </button>
          </Tooltip>
        </div>

        {operatorChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {operatorChips.map((tok) => (
              <span
                key={tok}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--sand)] text-[var(--espresso)] pl-2 pr-1 py-0.5 text-[10.5px] font-medium"
              >
                {tok}
                <button
                  type="button"
                  onClick={() => removeSearchToken(tok)}
                  aria-label={`Remove filter ${tok}`}
                  className="rounded-full p-0.5 hover:bg-[var(--bg-hover)]"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Filter Tabs */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 bg-[var(--sand)]/55 p-0.5 rounded-xl border border-[var(--border-ring)]">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setFilterTab(t.id)}
                className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium transition-all flex items-center gap-1.5 ${
                  filterTab === t.id
                    ? "bg-[var(--bg-surface-strong)] text-[var(--espresso)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
                {typeof t.count === "number" && t.count > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-[var(--accent)] text-[var(--accent-fg)]">
                    {t.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 min-w-0">
            {activeSync?.status === "syncing" && (
              <Tooltip label={activeSync.detail ?? "Syncing…"}>
                <span className="flex items-center gap-1.5 text-[10.5px] leading-tight text-[var(--text-muted)] max-w-[160px]">
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  <span className="truncate leading-tight">{activeSync.detail ?? "Syncing…"}</span>
                </span>
              </Tooltip>
            )}
            <button
              onClick={toggleSelectAll}
              className="text-[11px] px-2 py-1 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] whitespace-nowrap"
            >
              {allSelected ? "Unselect" : "Select all"}
            </button>
          </div>
        </div>

        {unreadCount > 0 && (
          <div className="flex justify-end">
            <button
              onClick={markFolderAllRead}
              className="text-[11px] text-[var(--mocha)] hover:underline flex items-center gap-1"
            >
              <CheckCheck className="w-3.5 h-3.5" /> Mark all {unreadCount} unread as read
            </button>
          </div>
        )}
      </div>

      {/* Virtualized Message List */}
      <div
        ref={parentRef}
        className="flex-1 overflow-y-auto p-2"
        onScroll={(e) => {
          if (contextMenu) setContextMenu(null);
          const el = e.currentTarget;
          setShowScrollTop(el.scrollTop > el.clientHeight * 0.2);
          if (
            hasMoreMessages &&
            !loadingMore &&
            el.scrollHeight - el.scrollTop - el.clientHeight < 320
          ) {
            loadMoreMessages();
          }
        }}
        onClick={(e) => {
          if (selectedIds.size === 0) return;
          const target = e.target as HTMLElement;
          if (!target.closest("[data-mail-row]")) clearSelection();
        }}
      >
        {loadingMessages && filteredMessages.length === 0 ? (
          <div className="flex flex-col gap-2 p-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-20 rounded-xl bg-[var(--sand)]/50 animate-pulse" />
            ))}
          </div>
        ) : filteredMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 text-[var(--text-secondary)]">
            <div className="opacity-80 mb-2">
              <AppLogo size={44} />
            </div>
            <p className="text-sm font-medium text-[var(--espresso)]">No messages here</p>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              {filterTab === "unread"
                ? "Inbox zero! Everything is read."
                : "Try switching folders or clearing your search."}
            </p>
          </div>
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {virtualizer.getVirtualItems().map((vRow) => {
              const item = listItems[vRow.index];
              if (!item) return null;

              if (item.type === "header") {
                const collapsed = collapsedGroups.has(item.key);
                return (
                  <div
                    key={`group-${item.key}`}
                    data-index={vRow.index}
                    ref={virtualizer.measureElement}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      transform: `translateY(${vRow.start}px)`,
                    }}
                  >
                    <button
                      onClick={() => toggleGroup(item.key)}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <span className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider">
                        <ChevronDown
                          className={`w-3 h-3 transition-transform ${collapsed ? "-rotate-90" : ""}`}
                        />
                        {item.label}
                      </span>
                      <span className="text-[10px] font-medium">{item.count}</span>
                    </button>
                  </div>
                );
              }

              const m = item.message;
              const isSelected = selectedIds.has(m.id);
              const isActive = activeMessage?.id === m.id;
              const display = m.from_name || m.from_addr;

              return (
                <div
                  key={m.id}
                  data-index={vRow.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${vRow.start}px)`,
                    paddingBottom: "4px",
                  }}
                >
                  <div
                    data-mail-row="1"
                    onClick={(e) => handleRowClick(e, m)}
                    onContextMenu={(e) => handleContextMenu(e, m)}
                    className={`group relative rounded-xl px-3 py-2 flex items-start gap-2.5 cursor-pointer overflow-hidden transition-colors duration-150 ${
                      isActive
                        ? "bg-[var(--bg-selected)] before:content-[''] before:absolute before:left-0 before:top-1/2 before:-translate-y-1/2 before:h-9 before:w-1.5 before:rounded-r-full before:bg-gradient-to-b before:from-[var(--mocha)] before:to-[var(--accent-strong)] before:shadow-[0_0_10px_rgba(164,124,91,0.45)]"
                        : isSelected
                          ? "bg-[var(--bg-selected)] ring-1 ring-inset ring-[var(--mocha)]/40 before:content-[''] before:absolute before:left-0 before:top-1/2 before:-translate-y-1/2 before:h-7 before:w-1 before:rounded-r-full before:bg-[var(--accent)]/60"
                          : !m.is_read
                            ? "bg-[var(--bg-unread)] hover:bg-[var(--bg-hover)]"
                            : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    {/* Avatar with selection check */}
                    <div className="relative shrink-0 mt-0.5">
                      <div className="w-8 h-8 rounded-full bg-[var(--latte)] text-[var(--espresso)] font-semibold text-xs flex items-center justify-center border border-white/40">
                        {getInitials(display)}
                      </div>
                      {isSelected && (
                        <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] flex items-center justify-center ring-2 ring-[var(--bg-surface)]">
                          <Check className="w-2.5 h-2.5" />
                        </span>
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 h-5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {!m.is_read && (
                            <span
                              title="Unread"
                              className="w-2 h-2 rounded-full bg-[var(--accent)] shrink-0"
                            />
                          )}
                          <span
                            className={`text-xs truncate ${
                              !m.is_read
                                ? "font-semibold text-[var(--espresso)]"
                                : "font-medium text-[var(--text-secondary)]"
                            }`}
                          >
                            {display}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {m.is_starred && (
                            <Star className="w-3 h-3 fill-[var(--accent)] text-[var(--accent)]" />
                          )}
                          {m.has_attachments && (
                            <Paperclip className="w-3 h-3 text-[var(--text-muted)]" />
                          )}
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {formatShortTime(m.date_ts)}
                          </span>
                        </div>
                      </div>

                      <div
                        className={`text-xs truncate mt-0.5 ${
                          !m.is_read
                            ? "font-semibold text-[var(--text-primary)]"
                            : "text-[var(--text-primary)]/85"
                        }`}
                      >
                        {m.subject}
                      </div>

                      {density === "comfortable" && (
                        <div className="text-[11.5px] text-[var(--text-secondary)] truncate mt-0.5">
                          {m.snippet}
                        </div>
                      )}

                      {m.labels.length > 0 && (
                        <div className="flex items-center gap-1.5 mt-1 overflow-hidden">
                          {m.labels.slice(0, 3).map((l) => (
                            <span
                              key={l}
                              className="px-1.5 py-0.2 rounded-md text-[10px] bg-[var(--sand)] text-[var(--espresso)] truncate"
                            >
                              {l}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Quick hover actions — absolutely positioned so hovering
                        never reflows the row (no layout shift). */}
                    <div
                      onClick={(e) => e.stopPropagation()}
                      onContextMenu={(e) => e.stopPropagation()}
                      className="absolute right-2 top-2 z-10 hidden group-hover:flex items-center gap-0.5 bg-[var(--bg-surface-strong)] rounded-lg px-1 py-0.5 border border-[var(--border-ring)] shadow-sm"
                    >
                      <Tooltip label={m.is_read ? "Mark as unread" : "Mark as read"} side="top">
                        <button
                          onClick={() => markRead([m.id], !m.is_read)}
                          aria-label={m.is_read ? "Mark as unread" : "Mark as read"}
                          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                        >
                          {m.is_read ? (
                            <Mail className="w-3 h-3" />
                          ) : (
                            <MailOpen className="w-3 h-3" />
                          )}
                        </button>
                      </Tooltip>
                      <Tooltip label={m.is_starred ? "Remove star" : "Star"} side="top">
                        <button
                          onClick={() => toggleStar([m.id], !m.is_starred)}
                          aria-label={m.is_starred ? "Remove star" : "Star"}
                          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                        >
                          <Star
                            className={`w-3 h-3 ${
                              m.is_starred ? "fill-[var(--accent)] text-[var(--accent)]" : ""
                            }`}
                          />
                        </button>
                      </Tooltip>
                      <Tooltip label="Archive" side="top">
                        <button
                          onClick={() => archiveMessages([m.id])}
                          aria-label="Archive"
                          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                        >
                          <Archive className="w-3 h-3" />
                        </button>
                      </Tooltip>
                      <Tooltip label="Snooze 4h" side="top">
                        <button
                          onClick={() =>
                            snoozeMessage(
                              m.id,
                              Math.floor(Date.now() / 1000) + 3600 * 4,
                              "Later today",
                            )
                          }
                          aria-label="Snooze 4 hours"
                          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                        >
                          <Clock className="w-3 h-3" />
                        </button>
                      </Tooltip>
                      <Tooltip label="Delete" side="top">
                        <button
                          onClick={() => deleteMessages([m.id])}
                          aria-label="Delete"
                          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--danger)]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </Tooltip>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Blurred scrim so floating controls stand out over the list */}
      {(selectedIds.size > 0 || showScrollTop || loadingMore) && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-24 z-20"
          style={{
            backdropFilter: "blur(10px)",
            WebkitBackdropFilter: "blur(10px)",
            background:
              "linear-gradient(to top, color-mix(in srgb, var(--bg-canvas) 82%, transparent), transparent)",
            maskImage: "linear-gradient(to top, #000 35%, transparent)",
            WebkitMaskImage: "linear-gradient(to top, #000 35%, transparent)",
          }}
        />
      )}

      {/* Loading older mail indicator */}
      {loadingMore && selectedIds.size === 0 && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 rounded-full glass-float px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
          <Loader2 className="w-3 h-3 animate-spin" /> Loading older mail…
        </div>
      )}

      {/* Scroll to top (appears after ~20% scroll) */}
      {showScrollTop && (
        <div className="absolute bottom-4 right-4 z-30">
          <Tooltip label="Back to top" side="top">
            <button
              onClick={scrollToTop}
              aria-label="Scroll to top"
              className="w-9 h-9 rounded-full glass-float flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--espresso)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </Tooltip>
        </div>
      )}

      {/* Floating bulk-actions bar (overlay, no layout shift) */}
      {selectedIds.size > 0 && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1 rounded-2xl glass-float px-2 py-1.5">
          <span className="px-1.5 text-[11px] font-semibold text-[var(--espresso)] whitespace-nowrap">
            {selectedIds.size} selected
          </span>
          <span className="w-px h-5 bg-[var(--border-ring)] mx-0.5" />
          <Tooltip label="Mark as read" side="top">
            <button
              onClick={() => markRead([...selectedIds], true)}
              aria-label="Mark as read"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <MailOpen className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          <Tooltip label="Mark as unread" side="top">
            <button
              onClick={() => markRead([...selectedIds], false)}
              aria-label="Mark as unread"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Mail className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          <Tooltip label="Star" side="top">
            <button
              onClick={() => toggleStar([...selectedIds], true)}
              aria-label="Star"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Star className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          <Tooltip label="Archive" side="top">
            <button
              onClick={() => archiveMessages([...selectedIds])}
              aria-label="Archive"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Archive className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          <select
            aria-label="Move selected messages"
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) moveMessages([...selectedIds], e.target.value);
            }}
            className="px-1.5 py-1 rounded-lg text-[10.5px] bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-secondary)]"
          >
            <option value="">Move to…</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <Tooltip label="Delete" side="top">
            <button
              onClick={() => deleteMessages([...selectedIds])}
              aria-label="Delete"
              className="p-1.5 rounded-lg text-[var(--danger)] hover:bg-[var(--bg-hover)]"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          <span className="w-px h-5 bg-[var(--border-ring)] mx-0.5" />
          <Tooltip label="Clear selection (Esc)" side="top">
            <button
              onClick={clearSelection}
              aria-label="Clear selection"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        </div>
      )}

      {/* Right-click context menu (portaled to body so glass panels can't clip/stack over it) */}
      {contextMenu &&
        createPortal(
          <div
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed z-[9999] w-56 glass-modal rounded-xl p-1 shadow-xl text-xs"
          >
            {contextTargets.length > 1 && (
              <div className="px-2 py-1 text-[10px] uppercase tracking-wide text-[var(--text-muted)]">
                {contextTargets.length} selected
              </div>
            )}
            <button
              onClick={() =>
                runContextAction(() => markRead(contextTargets, !contextMenu.message.is_read))
              }
              className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              {contextMenu.message.is_read ? (
                <Mail className="w-3.5 h-3.5" />
              ) : (
                <MailOpen className="w-3.5 h-3.5" />
              )}
              {contextMenu.message.is_read ? "Mark as unread" : "Mark as read"}
            </button>
            <button
              onClick={() =>
                runContextAction(() => toggleStar(contextTargets, !contextMenu.message.is_starred))
              }
              className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Star className="w-3.5 h-3.5" />
              {contextMenu.message.is_starred ? "Remove star" : "Star"}
            </button>
            <button
              onClick={() => runContextAction(() => archiveMessages(contextTargets))}
              className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Archive className="w-3.5 h-3.5" /> Archive
            </button>
            <div className="my-1 h-px bg-[var(--border-ring)]" />
            <div className="px-2 py-1 text-[9.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
              <Sparkles className="w-3 h-3" /> Ask Mail Agent
            </div>
            {MAIL_AI_ACTIONS.map((action) => (
              <button
                key={action.id}
                onClick={() => runContextAction(() => handleContextAiAction(action.id))}
                className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--mocha)]" />
                {action.label}
              </button>
            ))}
            <button
              onClick={() => runContextAction(() => handleContextAskAi())}
              className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--mocha)]" />
              Ask about this email…
            </button>
            <div className="my-1 h-px bg-[var(--border-ring)]" />
            <button
              onClick={() => runContextAction(() => deleteMessages(contextTargets))}
              className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--danger)] hover:bg-[var(--bg-hover)]"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete
            </button>
          </div>,
          document.body,
        )}
    </section>
  );
}
