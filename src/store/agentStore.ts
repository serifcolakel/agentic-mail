import { toast } from "sonner";
import { create } from "zustand";
import { tauriMailClient } from "../providers/TauriMailClient";
import type {
  AgentAttachmentInput,
  AgentConfigOption,
  AgentContextUsage,
  AgentEvent,
  AgentInfo,
  AgentModes,
  AgentPermissionOption,
  AgentSessionStart,
  AgentTokenUsage,
} from "../types";

export interface AgentMessageMetaItem {
  label: string;
  value: string;
}

export interface AgentMessageMeta {
  agentId: string;
  agentName: string;
  provider?: string;
  model?: string;
  details: AgentMessageMetaItem[];
}

export interface AgentChatMessage {
  id: string;
  role: "user" | "assistant" | "thought" | "tool" | "system";
  text: string;
  createdAt?: number;
  streaming?: boolean;
  meta?: AgentMessageMeta;
  toolCallId?: string;
  toolKind?: string;
  toolStatus?: string;
  toolInput?: string;
  toolOutput?: string;
  attachments?: { name: string; mimeType?: string; size?: number }[];
  approval?: "approved" | "rejected" | "auto";
}

export interface AgentPermissionRequest {
  requestId: string;
  sessionId: string;
  title: string;
  toolKind: string;
  options: AgentPermissionOption[];
}

export interface MailSessionMeta {
  /** Stable key for the email conversation (thread id). */
  key: string;
  messageId: string;
  threadId: string;
  subject: string;
}

export interface ChatSessionRecord {
  id: string;
  agentId: string;
  title: string;
  updatedAt: number;
  messages: AgentChatMessage[];
  mailKey?: string;
  messageId?: string;
  threadId?: string;
  subject?: string;
}

let sequence = 0;
const nextId = (prefix: string) => `${prefix}-${++sequence}`;
let activeAssistantId: string | null = null;
let activeThoughtId: string | null = null;

const historyKey = (agentId: string) => `velox_agent_history_${agentId}`;
const FAVORITE_AGENT_KEY = "velox_favorite_agent";
const FAVORITE_CONFIG_KEY = "velox_favorite_config_values";

function readFavoriteAgent(): string | null {
  try {
    return localStorage.getItem(FAVORITE_AGENT_KEY);
  } catch {
    return null;
  }
}

function readFavoriteConfigValues(): Record<string, string> {
  try {
    const raw = localStorage.getItem(FAVORITE_CONFIG_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        ([, value]) => typeof value === "string",
      ),
    ) as Record<string, string>;
  } catch {
    return {};
  }
}

function readHistory(agentId: string): ChatSessionRecord[] {
  try {
    const raw = localStorage.getItem(historyKey(agentId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatSessionRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistoryRecord(agentId: string, record: ChatSessionRecord) {
  const list = readHistory(agentId).filter((r) => r.id !== record.id);
  list.unshift(record);
  try {
    localStorage.setItem(historyKey(agentId), JSON.stringify(list.slice(0, 30)));
  } catch {
    // storage full or unavailable
  }
}

function titleFromMessages(messages: AgentChatMessage[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  const text = firstUser?.text.trim().replace(/\s+/g, " ") ?? "New chat";
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

function prettyValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function toolContentText(content: unknown): string | undefined {
  if (!content) return undefined;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts = content
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const rec = item as Record<string, unknown>;
          if (typeof rec.text === "string") return rec.text;
          if (rec.type === "diff") {
            return [rec.path, rec.oldText, rec.newText].filter(Boolean).join("\n");
          }
          if (typeof rec.content === "string") return rec.content;
          if (rec.content && typeof rec.content === "object") {
            const inner = rec.content as Record<string, unknown>;
            if (typeof inner.text === "string") return inner.text;
          }
          return prettyValue(rec) ?? "";
        }
        return "";
      })
      .filter(Boolean);
    return parts.length ? parts.join("\n\n") : undefined;
  }
  if (typeof content === "object") {
    const rec = content as Record<string, unknown>;
    if (typeof rec.text === "string") return rec.text;
    return prettyValue(content);
  }
  return undefined;
}

interface AgentStore {
  agents: AgentInfo[];
  loadingAgents: boolean;
  installing: Record<string, boolean>;
  agentsError: string | null;
  selectedAgentId: string | null;

  chatOpen: boolean;
  session: AgentSessionStart | null;
  starting: boolean;
  running: boolean;
  messages: AgentChatMessage[];
  permissions: AgentPermissionRequest[];
  chatError: string | null;
  pendingContext: string | null;
  activeMailSession: MailSessionMeta | null;
  history: ChatSessionRecord[];
  tokenUsage: AgentTokenUsage | null;
  contextUsage: AgentContextUsage | null;
  favoriteAgentId: string | null;
  favoriteConfigValues: Record<string, string>;

  loadAgents: () => Promise<void>;
  checkAgent: (id: string) => Promise<void>;
  installAgent: (id: string) => Promise<void>;
  selectAgent: (id: string) => void;
  openChat: (agentId?: string) => void;
  closeChat: () => void;
  attachMailContext: (
    context: string,
    mail?: MailSessionMeta,
    options?: { continueExisting?: boolean },
  ) => Promise<boolean>;
  sendMailAction: (
    prompt: string,
    context: string,
    mail?: MailSessionMeta,
    options?: { continueExisting?: boolean },
  ) => Promise<boolean>;
  hasMailSession: (mailKey: string) => boolean;
  clearPendingContext: () => void;
  toggleFavoriteAgent: (id: string) => void;
  toggleFavoriteConfigValue: (agentId: string, configId: string, value: string) => void;
  applyFavoriteConfigs: () => Promise<void>;
  loadHistory: (agentId?: string) => void;
  restoreHistory: (record: ChatSessionRecord) => Promise<void>;
  deleteHistory: (record: ChatSessionRecord) => Promise<void>;
  resetChat: () => Promise<void>;
  startSession: (
    agentId: string,
    opts?: {
      fresh?: boolean;
      resumeId?: string;
      prefill?: AgentChatMessage[];
      mail?: MailSessionMeta | null;
    },
  ) => Promise<boolean>;
  sendPrompt: (
    text: string,
    attachments?: AgentAttachmentInput[],
    context?: string,
  ) => Promise<void>;
  cancel: () => Promise<void>;
  respondPermission: (requestId: string, optionId: string | null) => Promise<void>;
  stopSession: () => Promise<void>;
  setMode: (modeId: string) => Promise<void>;
  setConfigOption: (configId: string, value: string) => Promise<void>;
  handleEvent: (event: AgentEvent) => void;
  clearMessages: () => void;
}

export const useAgentStore = create<AgentStore>((set, get) => {
  let applyingFavorites = false;
  let favoritesAppliedSessionId: string | null = null;
  let currentTurnMeta: AgentMessageMeta | null = null;

  const waitUntilNotStarting = async () => {
    for (let i = 0; i < 300 && get().starting; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };

  const saveCurrent = () => {
    const s = get();
    if (!s.session || !s.selectedAgentId) return;
    const mail = s.activeMailSession;
    saveHistoryRecord(s.selectedAgentId, {
      id: s.session.session_id,
      agentId: s.selectedAgentId,
      title: mail?.subject?.trim() || titleFromMessages(s.messages),
      updatedAt: Date.now(),
      messages: s.messages,
      ...(mail
        ? {
            mailKey: mail.key,
            messageId: mail.messageId,
            threadId: mail.threadId,
            subject: mail.subject,
          }
        : {}),
    });
    set({ history: readHistory(s.selectedAgentId) });
  };

  const buildMessageMeta = (): AgentMessageMeta => {
    const s = get();
    const agentId = s.selectedAgentId ?? "";
    const agent = s.agents.find((a) => a.id === agentId);
    const options = Array.isArray(s.session?.config_options) ? s.session.config_options : [];
    let provider: string | undefined;
    let model: string | undefined;
    const details: AgentMessageMetaItem[] = [];

    for (const opt of options) {
      const raw = opt.currentValue?.trim();
      if (!raw) continue;
      const key = `${opt.category ?? ""} ${opt.name ?? ""} ${opt.id}`.toLowerCase();
      const label = opt.name ?? opt.id;
      const selected = (opt.options ?? []).find((o) => o.value === raw);
      const display = selected?.name ?? raw;
      if (key.includes("model")) {
        if (raw.includes("/")) {
          const [prefix, ...rest] = raw.split("/");
          if (prefix && rest.length > 0) provider = prefix;
        }
        model = display;
      } else if (key.includes("provider")) {
        provider = display;
      } else {
        details.push({ label, value: display });
      }
    }

    const modes = s.session?.modes;
    if (modes?.currentModeId) {
      const current = modes.availableModes?.find((m) => m.id === modes.currentModeId);
      details.push({ label: "Mode", value: current?.name ?? modes.currentModeId });
    }

    return {
      agentId,
      agentName: agent?.name ?? (agentId || "Agent"),
      provider,
      model,
      details,
    };
  };

  return {
    agents: [],
    loadingAgents: false,
    installing: {},
    agentsError: null,
    selectedAgentId: null,

    chatOpen: false,
    session: null,
    starting: false,
    running: false,
    messages: [],
    permissions: [],
    chatError: null,
    pendingContext: null,
    activeMailSession: null,
    history: [],
    tokenUsage: null,
    contextUsage: null,
    favoriteAgentId: readFavoriteAgent(),
    favoriteConfigValues: readFavoriteConfigValues(),

    loadAgents: async () => {
      set({ loadingAgents: true, agentsError: null });
      try {
        const agents = await tauriMailClient.listAgents();
        const current = get().selectedAgentId;
        const currentAgent = current ? agents.find((a) => a.id === current) : undefined;
        const favorite = get().favoriteAgentId;
        const favoriteAgent = agents.find((a) => a.id === favorite && a.status === "ready");
        const readyAgent = agents.find((a) => a.status === "ready");
        const selected =
          (currentAgent?.status === "ready" ? currentAgent.id : null) ??
          favoriteAgent?.id ??
          readyAgent?.id ??
          currentAgent?.id ??
          agents[0]?.id ??
          null;
        set({
          agents,
          selectedAgentId: selected,
          loadingAgents: false,
          history: selected ? readHistory(selected) : [],
        });
      } catch (err) {
        set({ agentsError: String(err), loadingAgents: false });
      }
    },

    checkAgent: async (id) => {
      try {
        const updated = await tauriMailClient.checkAgent(id);
        set((s) => ({ agents: s.agents.map((a) => (a.id === id ? updated : a)) }));
      } catch (err) {
        toast.error(`Check failed: ${err}`);
      }
    },

    installAgent: async (id) => {
      set((s) => ({ installing: { ...s.installing, [id]: true }, agentsError: null }));
      try {
        const updated = await tauriMailClient.installAgent(id);
        set((s) => ({
          agents: s.agents.map((a) => (a.id === id ? updated : a)),
          installing: { ...s.installing, [id]: false },
        }));
        toast.success(
          updated.installed
            ? `${updated.name} is ready${updated.version ? ` (${updated.version})` : ""}`
            : `${updated.name} installed, but the command was not found`,
        );
      } catch (err) {
        set((s) => ({ installing: { ...s.installing, [id]: false } }));
        toast.error(`${String(err)}`);
      }
    },

    selectAgent: (id) => {
      const current = get().session;
      if (current) {
        saveCurrent();
        void tauriMailClient.agentStopSession(current.session_id).catch(() => {});
      }
      activeAssistantId = null;
      activeThoughtId = null;
      currentTurnMeta = null;
      try {
        localStorage.setItem(FAVORITE_AGENT_KEY, id);
      } catch {
        // storage unavailable
      }
      set({
        selectedAgentId: id,
        favoriteAgentId: id,
        session: null,
        activeMailSession: null,
        running: false,
        permissions: [],
        chatError: null,
        history: readHistory(id),
        tokenUsage: null,
        contextUsage: null,
      });
    },

    openChat: (agentId) => {
      const selected = agentId ?? get().selectedAgentId ?? get().favoriteAgentId;
      set({ chatOpen: true, selectedAgentId: selected });
      if (get().agents.length === 0) void get().loadAgents();
      if (selected) set({ history: readHistory(selected) });
    },

    closeChat: () => set({ chatOpen: false, pendingContext: null }),

    attachMailContext: async (context, mail, options) => {
      set({ chatOpen: true, chatError: null, pendingContext: context });
      if (get().agents.length === 0) await get().loadAgents();
      const agentId = get().selectedAgentId;
      const agent = get().agents.find((a) => a.id === agentId);
      if (!agentId || agent?.status !== "ready") {
        set({
          chatError: agentId
            ? `${agent?.name ?? "The selected agent"} is not ready. Install it from Settings → Agents.`
            : "Select or install an ACP agent in Settings → Agents to use AI actions.",
        });
        return false;
      }
      if (get().starting) await waitUntilNotStarting();
      const continueExisting = options?.continueExisting ?? true;
      const s = get();

      if (!mail) {
        if (!s.session) {
          const started = await get().startSession(agentId, { fresh: true });
          if (!started) return false;
        }
        return true;
      }

      const activeMatches = Boolean(
        s.session && s.selectedAgentId === agentId && s.activeMailSession?.key === mail.key,
      );
      if (continueExisting && activeMatches) return true;

      if (continueExisting) {
        const record = readHistory(agentId)
          .filter((r) => r.mailKey === mail.key)
          .sort((a, b) => b.updatedAt - a.updatedAt)[0];
        if (record) {
          const resumed = await get().startSession(agentId, {
            resumeId: record.id,
            prefill: record.messages,
            mail,
          });
          if (resumed) return true;
          // Resume failed (agent may not support session resume): keep the
          // transcript visible in a fresh session bound to the same mail.
          return get().startSession(agentId, {
            fresh: true,
            prefill: record.messages,
            mail,
          });
        }
      }

      return get().startSession(agentId, { fresh: true, mail });
    },

    sendMailAction: async (prompt, context, mail, options) => {
      const attached = await get().attachMailContext(context, mail, options);
      if (!attached) return false;
      if (get().running) {
        set({
          chatError:
            "Agent is busy with another task. Wait for it to finish or press Stop, then try again.",
        });
        return false;
      }
      await get().sendPrompt(prompt);
      return !get().chatError;
    },

    hasMailSession: (mailKey) => {
      const s = get();
      if (s.session && s.activeMailSession?.key === mailKey) return true;
      const agentId = s.selectedAgentId;
      if (!agentId) return false;
      return (
        s.history.some((r) => r.mailKey === mailKey) ||
        readHistory(agentId).some((r) => r.mailKey === mailKey)
      );
    },

    clearPendingContext: () => set({ pendingContext: null }),

    toggleFavoriteAgent: (id) =>
      set((s) => {
        const next = s.favoriteAgentId === id ? null : id;
        try {
          if (next) localStorage.setItem(FAVORITE_AGENT_KEY, next);
          else localStorage.removeItem(FAVORITE_AGENT_KEY);
        } catch {
          // storage unavailable
        }
        return { favoriteAgentId: next };
      }),

    toggleFavoriteConfigValue: (agentId, configId, value) =>
      set((s) => {
        const key = `${agentId}:${configId}`;
        const next = { ...s.favoriteConfigValues };
        if (next[key] === value) delete next[key];
        else next[key] = value;
        try {
          localStorage.setItem(FAVORITE_CONFIG_KEY, JSON.stringify(next));
        } catch {
          // storage unavailable
        }
        return { favoriteConfigValues: next };
      }),

    applyFavoriteConfigs: async () => {
      if (applyingFavorites) return;
      const s = get();
      const session = s.session;
      const agentId = s.selectedAgentId;
      if (!session || !agentId) return;
      if (favoritesAppliedSessionId === session.session_id) return;
      const options = Array.isArray(session.config_options) ? session.config_options : [];
      if (options.length === 0) return;
      favoritesAppliedSessionId = session.session_id;
      const targets = options.filter((opt) => {
        const favorite = s.favoriteConfigValues[`${agentId}:${opt.id}`];
        if (!favorite || opt.currentValue === favorite) return false;
        const values = opt.options ?? [];
        return values.length === 0 || values.some((v) => v.value === favorite);
      });
      if (targets.length === 0) return;
      applyingFavorites = true;
      try {
        for (const opt of targets) {
          const favorite = s.favoriteConfigValues[`${agentId}:${opt.id}`];
          if (!favorite) continue;
          try {
            const resp = await tauriMailClient.agentSetConfigOption(
              session.session_id,
              opt.id,
              favorite,
            );
            const updated = (resp as { configOptions?: AgentConfigOption[] } | null)?.configOptions;
            set((state) => {
              if (!state.session || state.session.session_id !== session.session_id) return {};
              const nextOptions =
                Array.isArray(updated) && updated.length > 0
                  ? updated
                  : (state.session.config_options ?? []).map((o) =>
                      o.id === opt.id ? { ...o, currentValue: favorite } : o,
                    );
              return { session: { ...state.session, config_options: nextOptions } };
            });
          } catch {
            // ignore favorite apply failures; user can still choose manually
          }
        }
      } finally {
        applyingFavorites = false;
      }
    },

    loadHistory: (agentId) => {
      const id = agentId ?? get().selectedAgentId;
      if (id) set({ history: readHistory(id) });
    },

    restoreHistory: async (record) => {
      const mail = record.mailKey
        ? {
            key: record.mailKey,
            messageId: record.messageId ?? "",
            threadId: record.threadId ?? record.mailKey,
            subject: record.subject ?? record.title,
          }
        : null;
      set({
        selectedAgentId: record.agentId,
        permissions: [],
        chatError: null,
        activeMailSession: mail,
      });
      const ok = await get().startSession(record.agentId, {
        resumeId: record.id,
        prefill: record.messages,
        mail,
      });
      if (!ok) {
        set({
          messages: record.messages,
          activeMailSession: mail,
          chatError: get().chatError ?? "Could not resume session; showing saved transcript.",
        });
      }
    },

    deleteHistory: async (record) => {
      const list = readHistory(record.agentId).filter((r) => r.id !== record.id);
      localStorage.setItem(historyKey(record.agentId), JSON.stringify(list));
      const s = get();
      if (s.session?.session_id === record.id) {
        await tauriMailClient.agentStopSession(s.session.session_id).catch(() => {});
        activeAssistantId = null;
        activeThoughtId = null;
        set({
          history: list,
          session: null,
          activeMailSession: null,
          running: false,
          permissions: [],
          messages: [],
          chatError: null,
        });
      } else {
        set({ history: list });
      }
    },

    resetChat: async () => {
      const s = get();
      if (s.session) saveCurrent();
      if (s.selectedAgentId) {
        localStorage.removeItem(`velox_agent_session_${s.selectedAgentId}`);
      }
      if (s.session) {
        await tauriMailClient.agentStopSession(s.session.session_id).catch(() => {});
      }
      activeAssistantId = null;
      activeThoughtId = null;
      currentTurnMeta = null;
      set({
        session: null,
        running: false,
        permissions: [],
        messages: [],
        chatError: null,
        pendingContext: null,
        activeMailSession: null,
        tokenUsage: null,
        contextUsage: null,
      });
    },

    startSession: async (agentId, opts = {}) => {
      favoritesAppliedSessionId = null;
      currentTurnMeta = null;
      const existing = get().session;
      if (existing) {
        saveCurrent();
        await tauriMailClient.agentStopSession(existing.session_id).catch(() => {});
      }
      activeAssistantId = null;
      activeThoughtId = null;
      set({
        starting: true,
        chatError: null,
        session: null,
        activeMailSession: opts.mail ?? null,
        running: false,
        permissions: [],
        messages: [],
        tokenUsage: null,
        contextUsage: null,
      });
      const storageKey = `velox_agent_session_${agentId}`;
      const resumeId = opts.fresh ? null : (opts.resumeId ?? localStorage.getItem(storageKey));
      try {
        const session = await tauriMailClient.startAgentSession(
          agentId,
          undefined,
          resumeId ?? undefined,
        );
        localStorage.setItem(storageKey, session.session_id);
        const agent = get().agents.find((a) => a.id === agentId);
        set({
          starting: false,
          session,
          selectedAgentId: agentId,
          activeMailSession: opts.mail ?? null,
          agentsError: null,
          messages: [
            ...(opts.prefill ?? []),
            {
              id: nextId("sys"),
              role: "system",
              text: `${session.resumed ? "Resumed" : "Connected to"} ${agent?.name ?? agentId}.${session.mcp_enabled ? " Mail tools are enabled." : ""}`,
              createdAt: Date.now(),
            },
          ],
        });
        await get().applyFavoriteConfigs();
        return true;
      } catch (err) {
        set({ starting: false, chatError: String(err) });
        return false;
      }
    },

    sendPrompt: async (text, attachments, context) => {
      const trimmed = text.trim();
      const files = attachments ?? [];
      if (!trimmed && files.length === 0) return;
      if (get().starting) await waitUntilNotStarting();
      const effectiveContext = context?.trim() || get().pendingContext?.trim();
      const promptText = [trimmed, effectiveContext].filter(Boolean).join("\n\n");
      const agentId = get().selectedAgentId;
      if (!agentId) {
        set({ chatError: "Select an agent first in Settings → Agents." });
        return;
      }
      if (!get().session) {
        const ok = await get().startSession(agentId, { fresh: true });
        if (!ok) return;
      }
      const session = get().session;
      if (!session) return;

      activeAssistantId = null;
      activeThoughtId = null;
      currentTurnMeta = buildMessageMeta();
      set((s) => ({
        running: true,
        chatError: null,
        pendingContext: null,
        messages: [
          ...s.messages,
          {
            id: nextId("user"),
            role: "user",
            text: trimmed,
            createdAt: Date.now(),
            ...(files.length > 0
              ? {
                  attachments: files.map((f) => ({
                    name: f.name,
                    mimeType: f.mimeType,
                  })),
                }
              : {}),
          },
        ],
      }));
      saveCurrent();
      try {
        const result = (await tauriMailClient.agentPrompt(
          session.session_id,
          promptText,
          files,
        )) as {
          usage?: AgentTokenUsage;
        } | null;
        const usage = result && typeof result === "object" ? result.usage : null;
        set({
          running: false,
          ...(usage && typeof usage === "object" ? { tokenUsage: usage } : {}),
        });
      } catch (err) {
        set((s) => ({
          running: false,
          chatError: String(err),
          messages: [
            ...s.messages,
            {
              id: nextId("sys"),
              role: "system",
              text: `Agent error: ${String(err)}`,
              createdAt: Date.now(),
            },
          ],
        }));
      }
    },

    cancel: async () => {
      const session = get().session;
      if (!session) return;
      await tauriMailClient.agentCancel(session.session_id).catch(() => {});
    },

    respondPermission: async (requestId, optionId) => {
      const request = get().permissions.find((p) => p.requestId === requestId);
      const option = request?.options.find((o) => o.optionId === optionId);
      try {
        await tauriMailClient.agentRespondPermission(requestId, optionId);
      } catch (err) {
        toast.error(`Could not answer permission: ${err}`);
      }
      const title = request?.title ?? "permission request";
      const isRejected =
        !optionId ||
        option?.kind === "reject_once" ||
        option?.kind === "reject_always" ||
        optionId === "reject";
      const text = isRejected
        ? `You rejected "${title}"${option ? ` (${option.name})` : ""}`
        : `You approved "${title}"${option ? ` (${option.name})` : ""}`;
      set((s) => ({
        permissions: s.permissions.filter((p) => p.requestId !== requestId),
        messages: [
          ...s.messages,
          {
            id: nextId("sys"),
            role: "system",
            text,
            createdAt: Date.now(),
            approval: isRejected ? "rejected" : "approved",
          },
        ],
      }));
      saveCurrent();
    },

    stopSession: async () => {
      saveCurrent();
      const session = get().session;
      if (session) {
        await tauriMailClient.agentStopSession(session.session_id).catch(() => {});
      }
      activeAssistantId = null;
      activeThoughtId = null;
      set((s) => ({
        session: null,
        running: false,
        permissions: [],
        messages: [
          ...s.messages,
          { id: nextId("sys"), role: "system", text: "Session stopped.", createdAt: Date.now() },
        ],
      }));
    },

    setMode: async (modeId) => {
      const session = get().session;
      if (!session) return;
      try {
        await tauriMailClient.agentSetMode(session.session_id, modeId);
        const modes: AgentModes = {
          ...(session.modes ?? {}),
          currentModeId: modeId,
        };
        set((s) =>
          s.session?.session_id === session.session_id ? { session: { ...s.session, modes } } : {},
        );
      } catch (err) {
        toast.error(`Could not change mode: ${err}`);
      }
    },

    setConfigOption: async (configId, value) => {
      const session = get().session;
      if (!session) return;
      try {
        const resp = await tauriMailClient.agentSetConfigOption(
          session.session_id,
          configId,
          value,
        );
        const options = (resp as { configOptions?: AgentConfigOption[] } | null)?.configOptions;
        const nextOptions: AgentConfigOption[] = Array.isArray(options)
          ? options
          : (session.config_options ?? []).map((opt) =>
              opt.id === configId ? { ...opt, currentValue: value } : opt,
            );
        const agentId = get().selectedAgentId;
        set((s) => {
          const base =
            s.session?.session_id === session.session_id
              ? { session: { ...s.session, config_options: nextOptions } }
              : {};
          if (!agentId) return base;
          const favoriteConfigValues = {
            ...s.favoriteConfigValues,
            [`${agentId}:${configId}`]: value,
          };
          try {
            localStorage.setItem(FAVORITE_CONFIG_KEY, JSON.stringify(favoriteConfigValues));
          } catch {
            // storage unavailable
          }
          return { ...base, favoriteConfigValues };
        });
      } catch (err) {
        toast.error(`Could not change setting: ${err}`);
      }
    },

    handleEvent: (event) => {
      const state = get();
      const sid = state.session?.session_id;

      if (event.type === "error") {
        set({ chatError: event.message });
        return;
      }

      const eventSessionId =
        "session_id" in event ? (event as { session_id?: string }).session_id : undefined;
      if (event.type !== "permission" && sid && eventSessionId && eventSessionId !== sid) return;

      if (event.type === "permission") {
        const toolCall = event.tool_call ?? {};
        const title =
          (typeof toolCall.title === "string" && toolCall.title) ||
          (typeof toolCall.kind === "string" && `Permission: ${toolCall.kind}`) ||
          "Permission request";
        const toolKind = typeof toolCall.kind === "string" ? toolCall.kind : "other";
        set((s) => ({
          chatOpen: true,
          permissions: [
            ...s.permissions,
            {
              requestId: event.request_id,
              sessionId: event.session_id,
              title,
              toolKind,
              options: event.options ?? [],
            },
          ],
        }));
        return;
      }

      if (event.type === "permission_auto") {
        const toolCall = event.tool_call ?? {};
        const title =
          (typeof toolCall.title === "string" && toolCall.title) ||
          (typeof toolCall.kind === "string" && toolCall.kind) ||
          "action";
        set((s) => ({
          messages: [
            ...s.messages,
            {
              id: nextId("sys"),
              role: "system",
              text: `Auto-approved "${title}" (${event.option_id})`,
              createdAt: Date.now(),
              approval: "auto",
            },
          ],
        }));
        return;
      }

      if (event.type === "prompt_done") {
        set((s) => ({
          running: false,
          messages: s.messages.map((m) =>
            m.streaming && (m.role === "assistant" || m.role === "thought")
              ? { ...m, streaming: false }
              : m,
          ),
        }));
        activeAssistantId = null;
        activeThoughtId = null;
        saveCurrent();
        return;
      }

      if (event.type === "exited") {
        saveCurrent();
        activeAssistantId = null;
        activeThoughtId = null;
        set((s) => ({
          running: false,
          session: null,
          permissions: [],
          chatError: event.message,
          messages: [
            ...s.messages,
            { id: nextId("sys"), role: "system", text: event.message, createdAt: Date.now() },
          ],
        }));
        return;
      }

      if (event.type !== "update") return;
      const update = event.update;
      const kind = typeof update.sessionUpdate === "string" ? update.sessionUpdate : "";

      if (kind === "config_option_update") {
        const options = update.configOptions;
        if (Array.isArray(options)) {
          set((s) =>
            s.session
              ? { session: { ...s.session, config_options: options as AgentConfigOption[] } }
              : {},
          );
          void get().applyFavoriteConfigs();
        }
        return;
      }
      if (kind === "current_mode_update") {
        const modeId = update.currentModeId;
        if (typeof modeId === "string") {
          set((s) =>
            s.session
              ? {
                  session: {
                    ...s.session,
                    modes: { ...(s.session.modes ?? {}), currentModeId: modeId },
                  },
                }
              : {},
          );
        }
        return;
      }

      if (kind === "usage_update") {
        const used = typeof update.used === "number" ? update.used : null;
        const size = typeof update.size === "number" ? update.size : null;
        if (used !== null && size !== null) {
          const cost = update.cost as { amount?: number; currency?: string } | undefined;
          set({ contextUsage: { used, size, cost: cost ?? null } });
        }
        return;
      }

      if (kind === "agent_message_chunk") {
        const content = update.content as { type?: string; text?: string } | undefined;
        const text = content?.type === "text" ? (content.text ?? "") : "";
        if (!text) return;
        activeThoughtId = null;
        set((s) => {
          if (activeAssistantId) {
            const exists = s.messages.some((m) => m.id === activeAssistantId);
            if (exists) {
              return {
                messages: s.messages.map((m) =>
                  m.id === activeAssistantId ? { ...m, text: m.text + text } : m,
                ),
              };
            }
          }
          const id = nextId("assistant");
          activeAssistantId = id;
          return {
            messages: [
              ...s.messages,
              {
                id,
                role: "assistant",
                text,
                streaming: true,
                createdAt: Date.now(),
                meta: currentTurnMeta ?? buildMessageMeta(),
              },
            ],
          };
        });
        return;
      }

      if (kind === "agent_thought_chunk") {
        const content = update.content as { type?: string; text?: string } | undefined;
        const text = content?.type === "text" ? (content.text ?? "") : "";
        if (!text) return;
        activeAssistantId = null;
        set((s) => {
          if (activeThoughtId) {
            const exists = s.messages.some((m) => m.id === activeThoughtId);
            if (exists) {
              return {
                messages: s.messages.map((m) =>
                  m.id === activeThoughtId ? { ...m, text: m.text + text } : m,
                ),
              };
            }
          }
          const id = nextId("thought");
          activeThoughtId = id;
          return {
            messages: [
              ...s.messages,
              { id, role: "thought", text, streaming: true, createdAt: Date.now() },
            ],
          };
        });
        return;
      }

      if (kind === "tool_call" || kind === "tool_call_update") {
        const toolCallId =
          (typeof update.toolCallId === "string" && update.toolCallId) || nextId("tool");
        const hasTitle = typeof update.title === "string" && update.title.trim().length > 0;
        const fallbackTitle = (typeof update.kind === "string" && update.kind) || "Tool call";
        const status = typeof update.status === "string" ? update.status : undefined;
        const input = prettyValue(update.rawInput);
        const output = toolContentText(update.content) ?? prettyValue(update.rawOutput);
        const isNewToolCall = !get().messages.some(
          (m) => m.role === "tool" && m.toolCallId === toolCallId,
        );
        if (isNewToolCall) {
          activeAssistantId = null;
          activeThoughtId = null;
        }
        set((s) => {
          const existing = s.messages.find((m) => m.role === "tool" && m.toolCallId === toolCallId);
          if (existing) {
            return {
              messages: s.messages.map((m) =>
                m.toolCallId === toolCallId
                  ? {
                      ...m,
                      text: hasTitle ? (update.title as string) : m.text,
                      toolStatus: status ?? m.toolStatus,
                      toolKind: typeof update.kind === "string" ? update.kind : m.toolKind,
                      toolInput: input ?? m.toolInput,
                      toolOutput: output ?? m.toolOutput,
                    }
                  : m,
              ),
            };
          }
          return {
            messages: [
              ...s.messages,
              {
                id: nextId("toolmsg"),
                role: "tool",
                text: hasTitle ? (update.title as string) : fallbackTitle,
                createdAt: Date.now(),
                toolCallId,
                toolKind: typeof update.kind === "string" ? update.kind : undefined,
                toolStatus: status ?? "in_progress",
                toolInput: input,
                toolOutput: output,
              },
            ],
          };
        });
      }
    },

    clearMessages: () => set({ messages: [], chatError: null }),
  };
});
