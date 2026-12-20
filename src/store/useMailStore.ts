import { toast } from "sonner";
import { create } from "zustand";
import { applyPalette } from "../lib/palette";
import { tauriMailClient } from "../providers/TauriMailClient";
import type {
  Account,
  AgentActivityItem,
  CreateScheduledInput,
  Folder,
  IntegrationItem,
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
  loadAccountData: () => Promise<void>;
  loadMessages: () => Promise<void>;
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
  simulateIncoming: () => Promise<void>;

  setTheme: (theme: "light" | "dark") => void;
  setDensity: (density: "comfortable" | "compact") => void;
  setPalette: (palette: string) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setDesktopNotifications: (enabled: boolean) => void;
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
  toggleIntegration: (id: string) => void;
  refreshRules: () => Promise<void>;
}

const DEFAULT_INTEGRATIONS: IntegrationItem[] = [
  {
    id: "gcal",
    name: "Google Calendar",
    description: "Sync invites, RSVP inline, and check availability.",
    connected: true,
    scopes: ["calendar.events.readonly", "calendar.events"],
  },
  {
    id: "gdrive",
    name: "Google Drive",
    description: "Attach large files and preview Drive links.",
    connected: false,
    scopes: ["drive.readonly", "drive.file"],
  },
  {
    id: "slack",
    name: "Slack",
    description: "Forward threads to channels and get urgent alerts.",
    connected: false,
    scopes: ["chat:write", "channels:read"],
  },
  {
    id: "notion",
    name: "Notion",
    description: "Clip emails directly into Notion databases.",
    connected: false,
    scopes: ["insert_content", "read_content"],
  },
  {
    id: "linear",
    name: "Linear",
    description: "Turn bug reports & emails into Linear issues.",
    connected: true,
    scopes: ["issues:create", "read"],
  },
  {
    id: "github",
    name: "GitHub",
    description: "Link PR notifications and review statuses.",
    connected: true,
    scopes: ["notifications", "repo:status"],
  },
  {
    id: "zoom",
    name: "Zoom",
    description: "Insert instant meeting links inside Compose.",
    connected: false,
    scopes: ["meeting:write"],
  },
  {
    id: "webhook",
    name: "Custom Webhook",
    description: "POST incoming mail events to your own endpoint.",
    connected: false,
    scopes: ["events:mail.received", "events:rule.matched"],
  },
];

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
          ws.onmessage = async (ev) => {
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
                  pendingNewTimer = window.setTimeout(async () => {
                    const count = pendingNewCount;
                    const from = pendingNewFirstFrom;
                    const subject = pendingNewFirstSubject;
                    const firstId = pendingNewFirstId;
                    pendingNewCount = 0;
                    pendingNewTimer = null;
                    if (count <= 0) return;

                    const openLatest = () => {
                      if (firstId) void get().openMessage(firstId);
                    };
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
                    if (get().desktopNotifications) {
                      const title = count === 1 ? `New mail from ${from}` : `${count} new messages`;
                      const body = count === 1 ? subject : "You have new mail";
                      tauriMailClient
                        .sendDesktopNotification(title, body, firstId || undefined)
                        .catch(() => {});
                    }
                    await get().loadAccountData();
                  }, 700);
                }
              } else if (event.type === "messages_updated" || event.type === "folder_updated") {
                await get().loadAccountData();
              } else if (event.type === "rule_executed") {
                await get().loadAccountData();
              } else if (event.type === "agent_event") {
                toast.info(event.payload.summary, { duration: 7000 });
                set((s) => ({
                  agentActivity: [
                    {
                      messageId: event.payload.message_id,
                      accountId: event.payload.account_id,
                      summary: event.payload.summary,
                      ts: Math.floor(Date.now() / 1000),
                    },
                    ...s.agentActivity,
                  ].slice(0, 50),
                }));
                await get().loadAccountData();
              } else if (event.type === "scheduled_updated") {
                if (get().scheduledModalOpen) await get().loadScheduled();
              } else if (event.type === "sync_status") {
                set((s) => ({
                  syncProgress: {
                    ...s.syncProgress,
                    [event.payload.account_id]: {
                      status: event.payload.status,
                      detail: event.payload.detail ?? null,
                    },
                  },
                }));
                if (event.payload.status === "error") {
                  toast.error(event.payload.detail ?? "Mail sync failed");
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
      connectWs();
      set({ initialized: true });

      // Kick off an initial sync for IMAP accounts so the first launch shows
      // fresh mail even if it was missed before the WebSocket connected.
      const activeAcc = accounts.find((a) => a.id === activeAccountId);
      if (activeAcc && activeAcc.kind === "imap_smtp") {
        tauriMailClient
          .syncAccount(activeAcc.id)
          .then(() => get().loadAccountData())
          .catch(() => {});
      }
    } catch (err) {
      toast.error(`Failed to initialize mail store: ${err}`);
      initStarted = false;
      set({ initialized: true });
    }
  },

  loadAccountData: async () => {
    const { activeAccountId, activeFolderId, virtualView } = get();
    if (!activeAccountId) return;
    const folders = await tauriMailClient.listFolders(activeAccountId);
    let nextFolderId = activeFolderId;
    if (virtualView === "none" && (!nextFolderId || !folders.some((f) => f.id === nextFolderId))) {
      const inbox = folders.find((f) => f.role === "inbox") ?? folders[0];
      nextFolderId = inbox?.id ?? null;
    }
    set({ folders, activeFolderId: nextFolderId });
    await get().loadMessages();
  },

  loadMessages: async () => {
    const { activeAccountId, activeFolderId, virtualView, searchQuery } = get();
    if (!activeAccountId) return;
    set({ loadingMessages: true });
    try {
      if (searchQuery.trim().length > 0) {
        // Backend understands operators (from:, is:unread, has:attachment, ...).
        const messages = await tauriMailClient.searchMessages(activeAccountId, searchQuery.trim());
        set({ messages, loadingMessages: false, hasMoreMessages: false });
      } else {
        const messages = await tauriMailClient.listMessages({
          accountId: activeAccountId,
          folderId: virtualView === "none" ? activeFolderId : null,
          starredOnly: virtualView === "starred",
          unreadOnly: false,
          limit: MESSAGE_PAGE_SIZE,
          offset: 0,
        });
        set({
          messages,
          loadingMessages: false,
          hasMoreMessages: messages.length === MESSAGE_PAGE_SIZE,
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

  toggleIntegration: (id) =>
    set((s) => ({
      integrations: s.integrations.map((it) =>
        it.id === id ? { ...it, connected: !it.connected } : it,
      ),
    })),

  refreshRules: async () => {
    const { activeAccountId } = get();
    if (!activeAccountId) return;
    const rules = await tauriMailClient.listRules(activeAccountId);
    set({ rules });
  },
}));
