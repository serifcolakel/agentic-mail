import { toast } from "sonner";
import { create } from "zustand";
import { applyPalette } from "../lib/palette";
import { tauriMailClient } from "../providers/TauriMailClient";
import type {
  Account,
  AgentActivityItem,
  CreateScheduledInput,
  Folder,
  IntegrationActionResult,
  IntegrationItem,
  IntegrationTestResult,
  MailEvent,
  MailRule,
  MessageDetail,
  MessageSummary,
  ScheduledMessage,
  SystemPromptConfig,
  UpdateScheduledInput,
} from "../types";

export type FilterTab = "all" | "unread" | "starred" | "attachments";
export type SettingsTab =
  | "accounts"
  | "integrations"
  | "rules"
  | "agents"
  | "appearance"
  | "storage"
  | "updates"
  | "shortcuts"
  | "agent";

interface ComposeState {
  open: boolean;
  minimized: boolean;
  replyTo?: MessageDetail;
  replyAll?: boolean;
  forward?: MessageDetail;
}

interface MailStore {
  accounts: Account[];
  activeAccountId: string | null;
  folders: Folder[];
  activeFolderId: string | null;
  virtualView: "none" | "starred" | "snoozed";
  filterTab: FilterTab;
  searchQuery: string;
  messages: MessageSummary[];
  selectedIds: Set<string>;
  activeMessage: MessageDetail | null;
  loadingMessages: boolean;
  loadingMore: boolean;
  hasMoreMessages: boolean;
  rules: MailRule[];
  snoozedUntil: Record<string, number>;
  wsConnected: boolean;
  initialized: boolean;
  syncProgress: Record<string, { status: string; detail: string | null }>;

  // UI preferences (persisted in localStorage)
  theme: "light" | "dark";
  density: "comfortable" | "compact";
  palette: string;
  sidebarCollapsed: boolean;
  desktopNotifications: boolean;
  mailToasts: boolean;

  // Modals / Palettes
  compose: ComposeState;
  settingsModal: { open: boolean; tab: SettingsTab };
  commandPaletteOpen: boolean;
  agentConfig: SystemPromptConfig | null;
  agentActivity: AgentActivityItem[];
  integrations: IntegrationItem[];
  signature: string;
  scheduledMessages: ScheduledMessage[];
  scheduledModalOpen: boolean;

  // Actions
  init: () => Promise<void>;
  loadAccountData: (opts?: { silent?: boolean }) => Promise<void>;
  loadMessages: (opts?: { silent?: boolean }) => Promise<void>;
  loadMoreMessages: () => Promise<void>;
  setActiveAccount: (accountId: string) => Promise<void>;
  setActiveFolder: (folderId: string) => Promise<void>;
  setVirtualView: (view: "starred" | "snoozed") => Promise<void>;
  setFilterTab: (tab: FilterTab) => void;
  setSearchQuery: (q: string) => Promise<void>;
  openMessage: (messageId: string) => Promise<void>;
  toggleSelect: (id: string) => void;
  toggleSelectAll: () => void;
  setSelection: (ids: string[]) => void;
  clearSelection: () => void;
  markRead: (ids: string[], isRead: boolean) => Promise<void>;
  markFolderAllRead: () => Promise<void>;
  toggleStar: (ids: string[], isStarred: boolean) => Promise<void>;
  archiveMessages: (ids: string[]) => Promise<void>;
  deleteMessages: (ids: string[]) => Promise<void>;
  moveMessages: (ids: string[], targetFolderId: string) => Promise<void>;
  snoozeMessage: (id: string, untilTs: number, label: string) => void;
  syncActiveAccount: () => Promise<void>;
  syncFullActive: () => Promise<void>;
  syncFullAll: () => Promise<void>;
  syncFolder: (folderId: string) => Promise<void>;
  syncAccountFolders: () => Promise<void>;
  retrySync: (accountId?: string) => Promise<void>;
  retryWebSocket: () => void;
  simulateIncoming: () => Promise<void>;

  setTheme: (theme: "light" | "dark") => void;
  setDensity: (density: "comfortable" | "compact") => void;
  setPalette: (palette: string) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setDesktopNotifications: (enabled: boolean) => void;
  setMailToasts: (enabled: boolean) => void;
  setSignature: (signature: string) => void;

  openCompose: (opts?: Partial<ComposeState>) => void;
  closeCompose: () => void;
  openSettings: (tab?: SettingsTab) => Promise<void>;
  closeSettings: () => void;
  openScheduled: () => Promise<void>;
  closeScheduled: () => void;
  loadScheduled: () => Promise<void>;
  createScheduled: (input: CreateScheduledInput) => Promise<void>;
  updateScheduled: (input: UpdateScheduledInput) => Promise<void>;
  deleteScheduled: (id: string) => Promise<void>;
  setCommandPaletteOpen: (open: boolean) => void;
  loadIntegrations: () => Promise<void>;
  saveIntegration: (
    id: string,
    connected: boolean,
    config: Record<string, string>,
  ) => Promise<void>;
  testIntegration: (id: string, config: Record<string, string>) => Promise<IntegrationTestResult>;
  runIntegrationAction: (
    id: string,
    action: string,
    payload: Record<string, unknown>,
  ) => Promise<IntegrationActionResult>;
  refreshRules: () => Promise<void>;
}

const DEFAULT_INTEGRATIONS: IntegrationItem[] = [
  {
    id: "gcal",
    name: "Google Calendar",
    description: "Verify your Google Calendar account and credentials.",
    connected: false,
    scopes: ["calendar.events.readonly", "calendar.events"],
    config: {},
  },
  {
    id: "gdrive",
    name: "Google Drive",
    description: "Verify your Google Drive account and credentials.",
    connected: false,
    scopes: ["drive.readonly", "drive.file"],
    config: {},
  },
  {
    id: "slack",
    name: "Slack",
    description: "Forward new mail alerts to a Slack channel via Incoming Webhook.",
    connected: false,
    scopes: ["chat:write", "channels:read"],
    config: {},
  },
  {
    id: "notion",
    name: "Notion",
    description: "Save emails directly into a Notion database as pages.",
    connected: false,
    scopes: ["insert_content", "read_content"],
    config: {},
  },
  {
    id: "linear",
    name: "Linear",
    description: "Turn emails into Linear issues in a chosen team.",
    connected: false,
    scopes: ["issues:create", "read"],
    config: {},
  },
  {
    id: "github",
    name: "GitHub",
    description: "Create GitHub issues from emails in a repository.",
    connected: false,
    scopes: ["issues:write", "repo:status"],
    config: {},
  },
  {
    id: "zoom",
    name: "Zoom",
    description: "Create instant Zoom meetings and insert the link into Compose.",
    connected: false,
    scopes: ["meeting:write"],
    config: {},
  },
  {
    id: "webhook",
    name: "Custom Webhook",
    description: "POST mail events to your own endpoint with optional secret header.",
    connected: false,
    scopes: ["events:mail.received", "events:rule.matched"],
    config: {},
  },
];

function normalizeIntegrationConfig(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .filter(([, value]) => typeof value === "string")
      .map(([key, value]) => [key, value as string]),
  );
}

function applyThemeClass(theme: "light" | "dark") {
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }
}

const savedTheme = (localStorage.getItem("velox_theme") as "light" | "dark") || "light";
applyThemeClass(savedTheme);

const savedPalette = localStorage.getItem("velox_palette") || "coffee";
applyPalette(savedPalette, savedTheme);

// Module-level singletons so React StrictMode double-invocation (or HMR)
// never opens duplicate WebSocket connections or runs init twice.
let initStarted = false;
let wsSingleton: WebSocket | null = null;
let wsReconnectTimer: number | null = null;
let wsReconnectAttempts = 0;

// Burst batching for incoming-mail notifications.
let pendingNewCount = 0;
let pendingNewFirstFrom = "";
let pendingNewFirstSubject = "";
let pendingNewFirstId = "";
let pendingNewTimer: number | null = null;
const notifiedMessageIds = new Set<string>();

const MESSAGE_PAGE_SIZE = 100;

// WebSocket reconnect is defined inside init; expose it for the retry banner.
let triggerWsReconnect: (() => void) | null = null;

// Coalesce bursts of sync/update events into a single refresh so a full sync
// pushing hundreds of events does not reload the list hundreds of times.
let dataRefreshTimer: number | null = null;
let dataRefreshRunning = false;
let dataRefreshQueued = false;

function scheduleAccountRefresh(delay = 250) {
  if (dataRefreshTimer != null) return;
  dataRefreshTimer = window.setTimeout(async () => {
    dataRefreshTimer = null;
    if (dataRefreshRunning) {
      dataRefreshQueued = true;
      return;
    }
    dataRefreshRunning = true;
    try {
      await useMailStore.getState().loadAccountData({ silent: true });
    } finally {
      dataRefreshRunning = false;
      if (dataRefreshQueued) {
        dataRefreshQueued = false;
        scheduleAccountRefresh(100);
      }
    }
  }, delay);
}

function sameFolders(a: Folder[], b: Folder[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      x.name !== y.name ||
      x.role !== y.role ||
      x.remote_name !== y.remote_name ||
      x.unread_count !== y.unread_count ||
      x.total_count !== y.total_count
    ) {
      return false;
    }
  }
  return true;
}

function sameMessages(a: MessageSummary[], b: MessageSummary[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      x.folder_id !== y.folder_id ||
      x.is_read !== y.is_read ||
      x.is_starred !== y.is_starred ||
      x.has_attachments !== y.has_attachments ||
      x.subject !== y.subject ||
      x.snippet !== y.snippet ||
      x.date_ts !== y.date_ts ||
      x.labels.length !== y.labels.length ||
      x.labels.some((label, idx) => label !== y.labels[idx])
    ) {
      return false;
    }
  }
  return true;
}

export const useMailStore = create<MailStore>((set, get) => ({
  accounts: [],
  activeAccountId: null,
  folders: [],
  activeFolderId: null,
  virtualView: "none",
  filterTab: "all",
  searchQuery: "",
  messages: [],
  selectedIds: new Set(),
  activeMessage: null,
  loadingMessages: false,
  loadingMore: false,
  hasMoreMessages: false,
  rules: [],
  snoozedUntil: JSON.parse(localStorage.getItem("velox_snoozed") || "{}"),
  wsConnected: false,
  initialized: false,
  syncProgress: {},

  theme: savedTheme,
  density: (localStorage.getItem("velox_density") as "comfortable" | "compact") || "comfortable",
  palette: savedPalette,
  sidebarCollapsed: localStorage.getItem("velox_sidebar_collapsed") !== "false",
  desktopNotifications: localStorage.getItem("velox_desktop_notif") === "true",
  mailToasts: localStorage.getItem("velox_mail_toasts") !== "false",

  compose: { open: false, minimized: false },
  settingsModal: { open: false, tab: "accounts" },
  commandPaletteOpen: false,
  agentConfig: null,
  agentActivity: [],
  integrations: DEFAULT_INTEGRATIONS,
  signature: localStorage.getItem("velox_signature") ?? "",
  scheduledMessages: [],
  scheduledModalOpen: false,

  init: async () => {
    if (initStarted) return;
    initStarted = true;
    try {
      const accounts = await tauriMailClient.listAccounts();
      const activeAccountId = accounts[0]?.id ?? null;
      set({ accounts, activeAccountId });
      void get().loadIntegrations();
      if (activeAccountId) {
        await get().loadAccountData();
      }
      // Connect WebSocket real-time hub
      const connectWs = async () => {
        // Never open a second socket while one is still connecting/open.
        if (
          wsSingleton &&
          (wsSingleton.readyState === WebSocket.OPEN ||
            wsSingleton.readyState === WebSocket.CONNECTING)
        ) {
          return;
        }
        try {
          const wsUrl = await tauriMailClient.getWsUrl();
          const ws = new WebSocket(wsUrl);
          wsSingleton = ws;
          ws.onopen = () => {
            wsReconnectAttempts = 0;
            set({ wsConnected: true });
            // Catch up on anything missed while the socket was down.
            scheduleAccountRefresh(50);
          };
          ws.onclose = () => {
            if (wsSingleton === ws) wsSingleton = null;
            set({ wsConnected: false });
            if (wsReconnectTimer != null) {
              window.clearTimeout(wsReconnectTimer);
            }
            const delay = Math.min(3000 * 2 ** wsReconnectAttempts, 30000);
            wsReconnectAttempts += 1;
            wsReconnectTimer = window.setTimeout(connectWs, delay);
          };
          ws.onmessage = (ev) => {
            try {
              const event = JSON.parse(ev.data) as MailEvent;
              if (event.type === "new_message") {
                const id = event.payload.message_id;
                if (!notifiedMessageIds.has(id)) {
                  notifiedMessageIds.add(id);
                  if (notifiedMessageIds.size > 500) notifiedMessageIds.clear();
                  if (pendingNewCount === 0) {
                    pendingNewFirstFrom = event.payload.from_addr;
                    pendingNewFirstSubject = event.payload.subject;
                    pendingNewFirstId = id;
                  }
                  pendingNewCount += 1;
                }
                if (pendingNewTimer == null) {
                  pendingNewTimer = window.setTimeout(() => {
                    const count = pendingNewCount;
                    const from = pendingNewFirstFrom;
                    const subject = pendingNewFirstSubject;
                    const firstId = pendingNewFirstId;
                    pendingNewCount = 0;
                    pendingNewTimer = null;
                    if (count <= 0) return;

                    const openLatest = () => {
                      if (firstId) void useMailStore.getState().openMessage(firstId);
                    };
                    if (useMailStore.getState().mailToasts) {
                      if (count === 1) {
                        toast.success(`New mail from ${from}`, {
                          description: subject,
                          duration: 8000,
                          action: { label: "Open", onClick: openLatest },
                        });
                      } else {
                        toast.success(`${count} new messages`, {
                          duration: 8000,
                          action: { label: "Open latest", onClick: openLatest },
                        });
                      }
                    }
                    if (useMailStore.getState().desktopNotifications) {
                      const title = count === 1 ? `New mail from ${from}` : `${count} new messages`;
                      const body = count === 1 ? subject : "You have new mail";
                      tauriMailClient
                        .sendDesktopNotification(title, body, firstId || undefined)
                        .catch(() => {});
                    }
                    scheduleAccountRefresh(50);
                  }, 700);
                }
              } else if (event.type === "messages_updated" || event.type === "folder_updated") {
                if (event.payload.account_id === get().activeAccountId) {
                  scheduleAccountRefresh();
                }
              } else if (event.type === "rule_executed") {
                if (event.payload.account_id === get().activeAccountId) {
                  scheduleAccountRefresh();
                }
              } else if (event.type === "agent_event") {
                const summary = event.payload.summary;
                if (!summary.startsWith("Agent skipped")) {
                  if (summary.includes("failed") || summary.includes("Auto-reply failed")) {
                    toast.error(summary, { duration: 8000 });
                  } else {
                    toast.info(summary, { duration: 7000 });
                  }
                }
                set((s) => ({
                  agentActivity: [
                    {
                      messageId: event.payload.message_id,
                      accountId: event.payload.account_id,
                      summary,
                      ts: Math.floor(Date.now() / 1000),
                    },
                    ...s.agentActivity,
                  ].slice(0, 50),
                }));
                if (event.payload.account_id === get().activeAccountId) {
                  scheduleAccountRefresh();
                }
              } else if (event.type === "scheduled_updated") {
                if (get().scheduledModalOpen) void get().loadScheduled();
              } else if (event.type === "sync_status") {
                const accountId = event.payload.account_id;
                const status = event.payload.status;
                const detail = event.payload.detail ?? null;
                const prev = get().syncProgress[accountId];
                if (!prev || prev.status !== status || prev.detail !== detail) {
                  set((s) => ({
                    syncProgress: {
                      ...s.syncProgress,
                      [accountId]: { status, detail },
                    },
                  }));
                }
                if (status === "error" && prev?.status !== "error") {
                  toast.error(detail ?? "Mail sync failed");
                }
              }
            } catch {
              // ignore
            }
          };
        } catch {
          set({ wsConnected: false });
        }
      };
      triggerWsReconnect = () => {
        wsReconnectAttempts = 0;
        if (wsReconnectTimer != null) {
          window.clearTimeout(wsReconnectTimer);
          wsReconnectTimer = null;
        }
        try {
          wsSingleton?.close();
        } catch {
          // ignore
        }
        wsSingleton = null;
        void connectWs();
      };
      connectWs();
      set({ initialized: true });
    } catch (err) {
      toast.error(`Failed to initialize mail store: ${err}`);
      initStarted = false;
      set({ initialized: true });
    }
  },

  loadAccountData: async (opts) => {
    const { activeAccountId, activeFolderId, virtualView } = get();
    if (!activeAccountId) return;
    const folders = await tauriMailClient.listFolders(activeAccountId);
    let nextFolderId = activeFolderId;
    if (virtualView === "none" && (!nextFolderId || !folders.some((f) => f.id === nextFolderId))) {
      const inbox = folders.find((f) => f.role === "inbox") ?? folders[0];
      nextFolderId = inbox?.id ?? null;
    }
    const prev = get();
    const foldersChanged = !sameFolders(prev.folders, folders);
    if (foldersChanged || prev.activeFolderId !== nextFolderId) {
      set({
        ...(foldersChanged ? { folders } : {}),
        ...(prev.activeFolderId !== nextFolderId ? { activeFolderId: nextFolderId } : {}),
      });
    }
    await get().loadMessages(opts);
  },

  loadMessages: async (opts) => {
    const { activeAccountId, activeFolderId, virtualView, searchQuery } = get();
    if (!activeAccountId) return;
    const silent = opts?.silent === true;
    if (!silent) set({ loadingMessages: true });
    try {
      let messages: MessageSummary[];
      let hasMoreMessages: boolean;
      if (searchQuery.trim().length > 0) {
        // Backend understands operators (from:, is:unread, has:attachment, ...).
        messages = await tauriMailClient.searchMessages(activeAccountId, searchQuery.trim());
        hasMoreMessages = false;
      } else {
        messages = await tauriMailClient.listMessages({
          accountId: activeAccountId,
          folderId: virtualView === "none" ? activeFolderId : null,
          starredOnly: virtualView === "starred",
          unreadOnly: false,
          limit: MESSAGE_PAGE_SIZE,
          offset: 0,
        });
        hasMoreMessages = messages.length === MESSAGE_PAGE_SIZE;
      }
      const prev = get();
      const changed = !sameMessages(prev.messages, messages);
      const hasMoreChanged = prev.hasMoreMessages !== hasMoreMessages;
      if (changed || hasMoreChanged || prev.loadingMessages) {
        set({
          ...(changed ? { messages } : {}),
          ...(hasMoreChanged ? { hasMoreMessages } : {}),
          loadingMessages: false,
        });
      }
    } catch (err) {
      set({ loadingMessages: false });
      toast.error(`Failed to load messages: ${err}`);
    }
  },

  loadMoreMessages: async () => {
    const {
      activeAccountId,
      activeFolderId,
      virtualView,
      searchQuery,
      loadingMore,
      hasMoreMessages,
      messages,
    } = get();
    if (!activeAccountId || loadingMore || !hasMoreMessages || searchQuery.trim().length > 0) {
      return;
    }
    set({ loadingMore: true });
    try {
      const page = await tauriMailClient.listMessages({
        accountId: activeAccountId,
        folderId: virtualView === "none" ? activeFolderId : null,
        starredOnly: virtualView === "starred",
        unreadOnly: false,
        limit: MESSAGE_PAGE_SIZE,
        offset: messages.length,
      });
      const existing = new Set(messages.map((m) => m.id));
      const fresh = page.filter((m) => !existing.has(m.id));
      set({
        messages: [...messages, ...fresh],
        hasMoreMessages: page.length === MESSAGE_PAGE_SIZE,
        loadingMore: false,
      });
    } catch (err) {
      set({ loadingMore: false });
      toast.error(`Failed to load more messages: ${err}`);
    }
  },

  setActiveAccount: async (accountId) => {
    set({
      activeAccountId: accountId,
      activeFolderId: null,
      activeMessage: null,
      selectedIds: new Set(),
      virtualView: "none",
    });
    await get().loadAccountData();
  },

  setActiveFolder: async (folderId) => {
    set({ activeFolderId: folderId, virtualView: "none", selectedIds: new Set() });
    await get().loadMessages();
  },

  setVirtualView: async (view) => {
    set({ virtualView: view, selectedIds: new Set() });
    await get().loadMessages();
  },

  setFilterTab: (tab) => set({ filterTab: tab }),

  setSearchQuery: async (q) => {
    set({ searchQuery: q });
    await get().loadMessages();
  },

  openMessage: async (messageId) => {
    const { activeAccountId } = get();
    const detail = await tauriMailClient.getMessage(messageId);
    set({ activeMessage: detail });
    if (!detail.is_read && activeAccountId) {
      await tauriMailClient.setMessagesRead(activeAccountId, [messageId], true);
      set((s) => ({
        activeMessage:
          s.activeMessage?.id === messageId
            ? { ...s.activeMessage, is_read: true }
            : s.activeMessage,
        messages: s.messages.map((m) => (m.id === messageId ? { ...m, is_read: true } : m)),
      }));
    }
  },

  toggleSelect: (id) =>
    set((s) => {
      const next = new Set(s.selectedIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { selectedIds: next };
    }),

  toggleSelectAll: () =>
    set((s) => {
      if (s.selectedIds.size === s.messages.length && s.messages.length > 0) {
        return { selectedIds: new Set() };
      }
      return { selectedIds: new Set(s.messages.map((m) => m.id)) };
    }),

  setSelection: (ids) => set({ selectedIds: new Set(ids) }),

  clearSelection: () => set({ selectedIds: new Set() }),

  markRead: async (ids, isRead) => {
    const { activeAccountId } = get();
    if (!activeAccountId || ids.length === 0) return;
    await tauriMailClient.setMessagesRead(activeAccountId, ids, isRead);
    set((s) => ({
      messages: s.messages.map((m) => (ids.includes(m.id) ? { ...m, is_read: isRead } : m)),
      activeMessage:
        s.activeMessage && ids.includes(s.activeMessage.id)
          ? { ...s.activeMessage, is_read: isRead }
          : s.activeMessage,
    }));
    await get().loadAccountData();
  },

  markFolderAllRead: async () => {
    const { activeAccountId, activeFolderId } = get();
    if (!activeAccountId || !activeFolderId) return;
    await tauriMailClient.markFolderAllRead(activeAccountId, activeFolderId);
    await get().loadAccountData();
  },

  toggleStar: async (ids, isStarred) => {
    const { activeAccountId } = get();
    if (!activeAccountId || ids.length === 0) return;
    await tauriMailClient.setMessagesStarred(activeAccountId, ids, isStarred);
    set((s) => ({
      messages: s.messages.map((m) => (ids.includes(m.id) ? { ...m, is_starred: isStarred } : m)),
      activeMessage:
        s.activeMessage && ids.includes(s.activeMessage.id)
          ? { ...s.activeMessage, is_starred: isStarred }
          : s.activeMessage,
    }));
  },

  archiveMessages: async (ids) => {
    const { activeAccountId, folders, activeFolderId } = get();
    if (!activeAccountId || ids.length === 0) return;
    const archive = folders.find((f) => f.role === "archive");
    if (!archive) return;
    const prevFolder = activeFolderId;
    await tauriMailClient.moveMessages(activeAccountId, ids, archive.id);
    set({ selectedIds: new Set(), activeMessage: null });
    await get().loadAccountData();
    toast("Archived", {
      action: prevFolder
        ? {
            label: "Undo",
            onClick: async () => {
              await tauriMailClient.moveMessages(activeAccountId, ids, prevFolder);
              await get().loadAccountData();
            },
          }
        : undefined,
    });
  },

  deleteMessages: async (ids) => {
    const { activeAccountId, folders, activeFolderId } = get();
    if (!activeAccountId || ids.length === 0) return;
    const trash = folders.find((f) => f.role === "trash");
    const prevFolder = activeFolderId;
    await tauriMailClient.deleteMessages(activeAccountId, ids);
    set({ selectedIds: new Set(), activeMessage: null });
    await get().loadAccountData();
    if (prevFolder && trash && prevFolder !== trash.id) {
      toast("Moved to Trash", {
        action: {
          label: "Undo",
          onClick: async () => {
            await tauriMailClient.moveMessages(activeAccountId, ids, prevFolder);
            await get().loadAccountData();
          },
        },
      });
    } else {
      toast("Deleted permanently");
    }
  },

  moveMessages: async (ids, targetFolderId) => {
    const { activeAccountId } = get();
    if (!activeAccountId || ids.length === 0) return;
    await tauriMailClient.moveMessages(activeAccountId, ids, targetFolderId);
    set({ selectedIds: new Set() });
    await get().loadAccountData();
  },

  snoozeMessage: (id, untilTs, label) => {
    set((s) => {
      const next = { ...s.snoozedUntil, [id]: untilTs };
      localStorage.setItem("velox_snoozed", JSON.stringify(next));
      return { snoozedUntil: next };
    });
    toast.success(`Snoozed until ${label}`);
  },

  syncActiveAccount: async () => {
    const { activeAccountId } = get();
    if (!activeAccountId) return;
    try {
      await tauriMailClient.syncAccount(activeAccountId);
      await get().loadAccountData();
    } catch (err) {
      toast.error(`Sync error: ${err}`);
    }
  },

  syncFullActive: async () => {
    const { activeAccountId } = get();
    if (!activeAccountId) return;
    try {
      await tauriMailClient.syncFull(activeAccountId);
    } catch (err) {
      toast.error(`Full sync error: ${err}`);
    }
  },

  syncFullAll: async () => {
    try {
      const count = await tauriMailClient.syncAllFull();
      toast.success(`Full sync started for ${count} account${count === 1 ? "" : "s"}`);
    } catch (err) {
      toast.error(`Full sync error: ${err}`);
    }
  },

  syncFolder: async (folderId) => {
    const { activeAccountId } = get();
    if (!activeAccountId) return;
    try {
      await tauriMailClient.syncFolder(activeAccountId, folderId);
    } catch (err) {
      toast.error(`Folder sync error: ${err}`);
    }
  },

  syncAccountFolders: async () => {
    const { activeAccountId } = get();
    if (!activeAccountId) return;
    try {
      await tauriMailClient.syncAccountFolders(activeAccountId);
    } catch (err) {
      toast.error(`Sync error: ${err}`);
    }
  },

  retrySync: async (accountId) => {
    const target = accountId ?? get().activeAccountId;
    if (!target) return;
    try {
      await tauriMailClient.syncAccount(target);
      await get().loadAccountData({ silent: true });
    } catch (err) {
      toast.error(`Sync retry failed: ${err}`);
    }
  },

  retryWebSocket: () => {
    if (triggerWsReconnect) {
      triggerWsReconnect();
    } else if (!initStarted) {
      void get().init();
    }
  },

  simulateIncoming: async () => {
    const { activeAccountId } = get();
    if (!activeAccountId) return;
    await tauriMailClient.simulateIncoming({ accountId: activeAccountId });
  },

  setTheme: (theme) => {
    localStorage.setItem("velox_theme", theme);
    applyThemeClass(theme);
    applyPalette(get().palette, theme);
    set({ theme });
  },

  setDensity: (density) => {
    localStorage.setItem("velox_density", density);
    set({ density });
  },

  setPalette: (palette) => {
    localStorage.setItem("velox_palette", palette);
    applyPalette(palette, get().theme);
    set({ palette });
  },

  setSidebarCollapsed: (collapsed) => {
    localStorage.setItem("velox_sidebar_collapsed", String(collapsed));
    set({ sidebarCollapsed: collapsed });
  },

  setDesktopNotifications: (enabled) => {
    localStorage.setItem("velox_desktop_notif", String(enabled));
    set({ desktopNotifications: enabled });
  },

  setMailToasts: (enabled) => {
    localStorage.setItem("velox_mail_toasts", String(enabled));
    set({ mailToasts: enabled });
  },

  setSignature: (signature) => {
    localStorage.setItem("velox_signature", signature);
    set({ signature });
  },

  openCompose: (opts) =>
    set({
      compose: {
        open: true,
        minimized: false,
        replyTo: opts?.replyTo,
        replyAll: opts?.replyAll,
        forward: opts?.forward,
      },
    }),

  closeCompose: () => set({ compose: { open: false, minimized: false } }),

  openSettings: async (tab = "accounts") => {
    set({ settingsModal: { open: true, tab } });
    await get().refreshRules();
    try {
      const agentConfig = await tauriMailClient.getAgentConfig();
      set({ agentConfig });
    } catch {
      // ignore if outside Tauri
    }
  },

  closeSettings: () => set((s) => ({ settingsModal: { ...s.settingsModal, open: false } })),

  openScheduled: async () => {
    set({ scheduledModalOpen: true });
    await get().loadScheduled();
  },
  closeScheduled: () => set({ scheduledModalOpen: false }),
  loadScheduled: async () => {
    const { activeAccountId } = get();
    if (!activeAccountId) return;
    try {
      const scheduledMessages = await tauriMailClient.listScheduledMessages(activeAccountId);
      set({ scheduledMessages });
    } catch (err) {
      toast.error(`Failed to load scheduled mail: ${err}`);
    }
  },
  createScheduled: async (input) => {
    try {
      await tauriMailClient.createScheduledMessage(input);
      await get().loadScheduled();
    } catch (err) {
      toast.error(`Failed to schedule: ${err}`);
    }
  },
  updateScheduled: async (input) => {
    try {
      await tauriMailClient.updateScheduledMessage(input);
      await get().loadScheduled();
    } catch (err) {
      toast.error(`Failed to update scheduled mail: ${err}`);
    }
  },
  deleteScheduled: async (id) => {
    const { activeAccountId } = get();
    if (!activeAccountId) return;
    try {
      await tauriMailClient.deleteScheduledMessage(id, activeAccountId);
      await get().loadScheduled();
    } catch (err) {
      toast.error(`Failed to delete scheduled mail: ${err}`);
    }
  },

  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),

  loadIntegrations: async () => {
    try {
      const records = await tauriMailClient.listIntegrations();
      const byId = new Map(records.map((r) => [r.id, r]));
      set((s) => ({
        integrations: s.integrations.map((it) => {
          const record = byId.get(it.id);
          if (!record) return it;
          return {
            ...it,
            connected: record.connected,
            config: normalizeIntegrationConfig(record.config),
          };
        }),
      }));
    } catch {
      // ignore outside Tauri / transient DB errors
    }
  },

  saveIntegration: async (id, connected, config) => {
    const record = await tauriMailClient.saveIntegration(id, connected, config);
    set((s) => ({
      integrations: s.integrations.map((it) =>
        it.id === id
          ? {
              ...it,
              connected: record.connected,
              config: normalizeIntegrationConfig(record.config),
            }
          : it,
      ),
    }));
  },

  testIntegration: (id, config) => tauriMailClient.testIntegration(id, config),

  runIntegrationAction: (id, action, payload) =>
    tauriMailClient.runIntegrationAction(id, action, payload),

  refreshRules: async () => {
    const { activeAccountId } = get();
    if (!activeAccountId) return;
    const rules = await tauriMailClient.listRules(activeAccountId);
    set({ rules });
  },
}));
