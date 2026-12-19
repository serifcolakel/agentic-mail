import { toast } from "sonner";
import { create } from "zustand";
import { tauriMailClient } from "../providers/TauriMailClient";
import type { AgentEvent, AgentInfo, AgentPermissionOption, AgentSessionStart } from "../types";

export interface AgentChatMessage {
  id: string;
  role: "user" | "assistant" | "thought" | "tool" | "system";
  text: string;
  streaming?: boolean;
  toolCallId?: string;
  toolKind?: string;
  toolStatus?: string;
}

export interface AgentPermissionRequest {
  requestId: string;
  sessionId: string;
  title: string;
  toolKind: string;
  options: AgentPermissionOption[];
}

let sequence = 0;
const nextId = (prefix: string) => `${prefix}-${++sequence}`;
let activeAssistantId: string | null = null;
let activeThoughtId: string | null = null;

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

  loadAgents: () => Promise<void>;
  checkAgent: (id: string) => Promise<void>;
  installAgent: (id: string) => Promise<void>;
  selectAgent: (id: string) => void;
  openChat: (agentId?: string) => void;
  closeChat: () => void;
  startSession: (agentId: string, fresh?: boolean) => Promise<boolean>;
  sendPrompt: (text: string) => Promise<void>;
  cancel: () => Promise<void>;
  respondPermission: (requestId: string, optionId: string | null) => Promise<void>;
  stopSession: () => Promise<void>;
  handleEvent: (event: AgentEvent) => void;
  clearMessages: () => void;
}

export const useAgentStore = create<AgentStore>((set, get) => ({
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

  loadAgents: async () => {
    set({ loadingAgents: true, agentsError: null });
    try {
      const agents = await tauriMailClient.listAgents();
      const current = get().selectedAgentId;
      const selected =
        current ?? agents.find((a) => a.status === "ready")?.id ?? agents[0]?.id ?? null;
      set({ agents, selectedAgentId: selected, loadingAgents: false });
    } catch (err) {
      set({ agentsError: String(err), loadingAgents: false });
    }
  },

  checkAgent: async (id) => {
    try {
      const updated = await tauriMailClient.checkAgent(id);
      set((s) => ({
        agents: s.agents.map((a) => (a.id === id ? updated : a)),
      }));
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
      void tauriMailClient.agentStopSession(current.session_id).catch(() => {});
    }
    activeAssistantId = null;
    activeThoughtId = null;
    set({ selectedAgentId: id, session: null, running: false, permissions: [], chatError: null });
  },

  openChat: (agentId) => {
    set((s) => ({
      chatOpen: true,
      selectedAgentId: agentId ?? s.selectedAgentId,
    }));
    if (get().agents.length === 0) void get().loadAgents();
  },

  closeChat: () => set({ chatOpen: false }),

  startSession: async (agentId, fresh = false) => {
    const existing = get().session;
    if (existing) {
      await tauriMailClient.agentStopSession(existing.session_id).catch(() => {});
    }
    activeAssistantId = null;
    activeThoughtId = null;
    set({
      starting: true,
      chatError: null,
      session: null,
      running: false,
      permissions: [],
      messages: [],
    });
    const storageKey = `velox_agent_session_${agentId}`;
    const resumeId = fresh ? null : localStorage.getItem(storageKey);
    try {
      const session = await tauriMailClient.startAgentSession(
        agentId,
        undefined,
        resumeId ?? undefined,
      );
      localStorage.setItem(storageKey, session.session_id);
      const agent = get().agents.find((a) => a.id === agentId);
      set((s) => ({
        starting: false,
        session,
        selectedAgentId: agentId,
        agentsError: null,
        messages: [
          ...s.messages,
          {
            id: nextId("sys"),
            role: "system",
            text: `${session.resumed ? "Resumed" : "Connected to"} ${agent?.name ?? agentId}.${session.mcp_enabled ? " Mail tools are enabled." : ""}`,
          },
        ],
      }));
      return true;
    } catch (err) {
      set({ starting: false, chatError: String(err) });
      return false;
    }
  },

  sendPrompt: async (text) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const agentId = get().selectedAgentId;
    if (!agentId) {
      set({ chatError: "Select an agent first in Settings → Agents." });
      return;
    }
    if (!get().session) {
      const ok = await get().startSession(agentId);
      if (!ok) return;
    }
    const session = get().session;
    if (!session) return;

    activeAssistantId = null;
    activeThoughtId = null;
    set((s) => ({
      running: true,
      chatError: null,
      messages: [...s.messages, { id: nextId("user"), role: "user", text: trimmed }],
    }));
    try {
      await tauriMailClient.agentPrompt(session.session_id, trimmed);
      set({ running: false });
    } catch (err) {
      set((s) => ({
        running: false,
        chatError: String(err),
        messages: [
          ...s.messages,
          { id: nextId("sys"), role: "system", text: `Agent error: ${String(err)}` },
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
    try {
      await tauriMailClient.agentRespondPermission(requestId, optionId);
    } catch (err) {
      toast.error(`Could not answer permission: ${err}`);
    }
    set((s) => ({
      permissions: s.permissions.filter((p) => p.requestId !== requestId),
    }));
  },

  stopSession: async () => {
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
      messages: [...s.messages, { id: nextId("sys"), role: "system", text: "Session stopped." }],
    }));
  },

  handleEvent: (event) => {
    const state = get();
    const sid = state.session?.session_id;

    if (event.type === "error") {
      set({ chatError: event.message });
      return;
    }

    const eventSessionId = "session_id" in event ? event.session_id : undefined;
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
            text: `Auto-approved ${title} (${event.option_id})`,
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
      return;
    }

    if (event.type === "exited") {
      activeAssistantId = null;
      activeThoughtId = null;
      set((s) => ({
        running: false,
        session: null,
        permissions: [],
        chatError: event.message,
        messages: [...s.messages, { id: nextId("sys"), role: "system", text: event.message }],
      }));
      return;
    }

    if (event.type !== "update") return;
    const update = event.update;
    const kind = typeof update.sessionUpdate === "string" ? update.sessionUpdate : "";

    if (kind === "agent_message_chunk") {
      const content = update.content as { type?: string; text?: string } | undefined;
      const text = content?.type === "text" ? (content.text ?? "") : "";
      if (!text) return;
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
          messages: [...s.messages, { id, role: "assistant", text, streaming: true }],
        };
      });
      return;
    }

    if (kind === "agent_thought_chunk") {
      const content = update.content as { type?: string; text?: string } | undefined;
      const text = content?.type === "text" ? (content.text ?? "") : "";
      if (!text) return;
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
          messages: [...s.messages, { id, role: "thought", text, streaming: true }],
        };
      });
      return;
    }

    if (kind === "tool_call" || kind === "tool_call_update") {
      const toolCallId =
        (typeof update.toolCallId === "string" && update.toolCallId) || nextId("tool");
      const title =
        (typeof update.title === "string" && update.title) ||
        (typeof update.kind === "string" && update.kind) ||
        "Tool call";
      const status = typeof update.status === "string" ? update.status : "in_progress";
      set((s) => {
        const existing = s.messages.find((m) => m.role === "tool" && m.toolCallId === toolCallId);
        if (existing) {
          return {
            messages: s.messages.map((m) =>
              m.toolCallId === toolCallId
                ? {
                    ...m,
                    text: title !== "Tool call" ? title : m.text,
                    toolStatus: status,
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
              text: title,
              toolCallId,
              toolKind: typeof update.kind === "string" ? update.kind : undefined,
              toolStatus: status,
            },
          ],
        };
      });
    }
  },

  clearMessages: () => set({ messages: [], chatError: null }),
}));
