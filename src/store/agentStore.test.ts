import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../providers/TauriMailClient", () => ({
  tauriMailClient: {
    agentStopSession: vi.fn(async () => {}),
    agentPrompt: vi.fn(async () => ({})),
    agentCancel: vi.fn(async () => {}),
    agentRespondPermission: vi.fn(async () => {}),
    agentSetMode: vi.fn(async () => ({})),
    agentSetConfigOption: vi.fn(async () => ({})),
    listAgents: vi.fn(async () => []),
    checkAgent: vi.fn(),
    installAgent: vi.fn(),
    startAgentSession: vi.fn(),
    updateAgentConfig: vi.fn(),
    getAgentConfig: vi.fn(),
    listAgentAudit: vi.fn(),
  },
}));

import { tauriMailClient } from "../providers/TauriMailClient";
import { useAgentStore } from "./agentStore";

describe("agentStore stream events", () => {
  beforeEach(() => {
    localStorage.clear();
    useAgentStore.setState({
      selectedAgentId: "opencode",
      session: {
        session_id: "s1",
        resumed: false,
        modes: null,
        config_options: null,
        agent_capabilities: null,
        session_meta: null,
        mcp_enabled: true,
      },
      messages: [],
      running: true,
      permissions: [],
      chatError: null,
      pendingContext: null,
      favoriteAgentId: null,
      favoriteConfigValues: {},
      tokenUsage: null,
      contextUsage: null,
      history: [],
      newChatMode: false,
    } as never);
  });

  it("keeps multiple tool calls interleaved with thoughts after final result", () => {
    const handle = useAgentStore.getState().handleEvent;
    for (const id of ["call-a", "call-b"]) {
      handle({
        type: "update",
        session_id: "s1",
        update: {
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: `thinking ${id}` },
        },
      });
      handle({
        type: "update",
        session_id: "s1",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: id,
          kind: "other",
          title: "execute",
          status: "pending",
          rawInput: {},
        },
      });
      handle({
        type: "update",
        session_id: "s1",
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: id,
          status: "completed",
          rawInput: { code: `code ${id}` },
          content: [{ type: "content", content: { type: "text", text: `out ${id}` } }],
        },
      });
    }
    handle({
      type: "update",
      session_id: "s1",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Final answer" },
      },
    });
    handle({ type: "prompt_done", session_id: "s1", stop_reason: "end_turn" });

    const msgs = useAgentStore.getState().messages;
    const tools = msgs.filter((m) => m.role === "tool");
    expect(tools).toHaveLength(2);
    expect(tools.map((t) => t.toolCallId)).toEqual(["call-a", "call-b"]);
    expect(tools.every((t) => t.toolStatus === "completed")).toBe(true);
    const roles = msgs.map((m) => m.role);
    expect(roles).toEqual(["thought", "tool", "thought", "tool", "assistant"]);
  });

  it("attaches pending mail context to the next prompt and clears it", async () => {
    vi.mocked(tauriMailClient.agentPrompt).mockClear();
    useAgentStore.setState({
      agents: [
        {
          id: "opencode",
          name: "OpenCode",
          description: "",
          installed: true,
          status: "ready",
          version: null,
          command: "opencode",
          args: [],
          install_method: "npm",
          install_url: null,
          custom: false,
          error: null,
        },
      ],
      selectedAgentId: "opencode",
      pendingContext: "EMAIL CONTEXT",
      messages: [],
      running: false,
      starting: false,
      chatError: null,
    } as never);

    await useAgentStore.getState().sendPrompt("Summarize this");
    expect(tauriMailClient.agentPrompt).toHaveBeenCalledWith(
      "s1",
      "Summarize this\n\nEMAIL CONTEXT",
      [],
    );
    expect(useAgentStore.getState().pendingContext).toBeNull();
  });

  it("opens chat and rejects AI actions when no ready agent exists", async () => {
    useAgentStore.setState({
      agents: [],
      selectedAgentId: null,
      chatOpen: false,
      pendingContext: null,
      chatError: null,
    } as never);
    const ok = await useAgentStore.getState().attachMailContext("EMAIL CONTEXT");
    expect(ok).toBe(false);
    expect(useAgentStore.getState().chatOpen).toBe(true);
    expect(useAgentStore.getState().pendingContext).toBe("EMAIL CONTEXT");
    expect(useAgentStore.getState().chatError).toContain("ACP agent");
  });

  it("persists favorite agent and favorite config values", () => {
    useAgentStore.getState().toggleFavoriteAgent("deepseek");
    expect(useAgentStore.getState().favoriteAgentId).toBe("deepseek");
    expect(localStorage.getItem("velox_favorite_agent")).toBe("deepseek");
    useAgentStore.getState().toggleFavoriteConfigValue("opencode", "model", "deepseek-chat");
    expect(useAgentStore.getState().favoriteConfigValues["opencode:model"]).toBe("deepseek-chat");
    expect(localStorage.getItem("velox_favorite_config_values")).toContain("deepseek-chat");
    useAgentStore.getState().toggleFavoriteAgent("deepseek");
    expect(useAgentStore.getState().favoriteAgentId).toBeNull();
  });

  it("auto-applies favorite model once per session", async () => {
    vi.mocked(tauriMailClient.agentSetConfigOption).mockClear();
    useAgentStore.setState({
      selectedAgentId: "opencode",
      favoriteConfigValues: { "opencode:model": "deepseek" },
      session: {
        session_id: "s-fav",
        resumed: false,
        modes: null,
        config_options: [
          {
            id: "model",
            name: "Model",
            currentValue: "default",
            options: [
              { value: "default", name: "Default" },
              { value: "deepseek", name: "DeepSeek" },
            ],
          },
        ],
        agent_capabilities: null,
        session_meta: null,
        mcp_enabled: true,
      },
    } as never);

    await useAgentStore.getState().applyFavoriteConfigs();
    expect(tauriMailClient.agentSetConfigOption).toHaveBeenCalledWith("s-fav", "model", "deepseek");
    expect(useAgentStore.getState().session?.config_options?.[0]?.currentValue).toBe("deepseek");
  });

  const readyAgent = {
    id: "opencode",
    name: "OpenCode",
    description: "",
    installed: true,
    status: "ready",
    version: null,
    command: "opencode",
    args: [],
    install_method: "npm",
    install_url: null,
    custom: false,
    error: null,
  };

  it("captures agent, model, provider, reasoning and mode on assistant messages", async () => {
    await useAgentStore.getState().resetChat();
    useAgentStore.setState({
      agents: [readyAgent],
      selectedAgentId: "opencode",
      session: {
        session_id: "s-meta",
        resumed: false,
        modes: {
          currentModeId: "build",
          availableModes: [{ id: "build", name: "Build" }],
        },
        config_options: [
          {
            id: "model",
            name: "Model",
            currentValue: "deepseek/deepseek-chat",
            options: [{ value: "deepseek/deepseek-chat", name: "DeepSeek Chat" }],
          },
          {
            id: "reasoning",
            name: "Reasoning",
            currentValue: "high",
            options: [{ value: "high", name: "High" }],
          },
        ],
        agent_capabilities: null,
        session_meta: null,
        mcp_enabled: true,
      },
      messages: [],
      running: true,
      chatError: null,
    } as never);

    useAgentStore.getState().handleEvent({
      type: "update",
      session_id: "s-meta",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Hello" },
      },
    });
    const msg = useAgentStore.getState().messages.find((m) => m.role === "assistant");
    expect(msg?.meta?.agentName).toBe("OpenCode");
    expect(msg?.meta?.provider).toBe("deepseek");
    expect(msg?.meta?.model).toBe("DeepSeek Chat");
    expect(msg?.meta?.details).toEqual([
      { label: "Reasoning", value: "High" },
      { label: "Mode", value: "Build" },
    ]);
  });

  it("resumes the saved session for the same email thread", async () => {
    vi.mocked(tauriMailClient.startAgentSession).mockReset();
    vi.mocked(tauriMailClient.startAgentSession).mockResolvedValue({
      session_id: "s-resumed",
      resumed: true,
      modes: null,
      config_options: null,
      agent_capabilities: null,
      session_meta: null,
      mcp_enabled: true,
    });
    localStorage.setItem(
      "velox_agent_history_opencode",
      JSON.stringify([
        {
          id: "old-mail-session",
          agentId: "opencode",
          title: "Invoice",
          updatedAt: 10,
          messages: [{ id: "m1", role: "user", text: "Summarize" }],
          mailKey: "thread-1",
          messageId: "msg-1",
          threadId: "thread-1",
          subject: "Invoice",
        },
      ]),
    );
    useAgentStore.setState({
      agents: [readyAgent],
      selectedAgentId: "opencode",
      session: null,
      activeMailSession: null,
      history: [],
      chatOpen: false,
      pendingContext: null,
      chatError: null,
      starting: false,
      running: false,
      favoriteAgentId: null,
      favoriteConfigValues: {},
    } as never);

    const ok = await useAgentStore
      .getState()
      .attachMailContext(
        "EMAIL CTX",
        { key: "thread-1", messageId: "msg-1", threadId: "thread-1", subject: "Invoice" },
        { continueExisting: true },
      );
    expect(ok).toBe(true);
    expect(tauriMailClient.startAgentSession).toHaveBeenCalledWith(
      "opencode",
      undefined,
      "old-mail-session",
    );
    expect(useAgentStore.getState().activeMailSession?.key).toBe("thread-1");
    expect(useAgentStore.getState().pendingContext).toBe("EMAIL CTX");
  });

  it("keeps per-email sessions separate but reuses the active one", async () => {
    vi.mocked(tauriMailClient.startAgentSession).mockReset();
    vi.mocked(tauriMailClient.startAgentSession).mockResolvedValue({
      session_id: "s-new",
      resumed: false,
      modes: null,
      config_options: null,
      agent_capabilities: null,
      session_meta: null,
      mcp_enabled: true,
    });
    const mail = { key: "thread-1", messageId: "msg-1", threadId: "thread-1", subject: "Invoice" };
    useAgentStore.setState({
      agents: [readyAgent],
      selectedAgentId: "opencode",
      session: {
        session_id: "s-active",
        resumed: false,
        modes: null,
        config_options: null,
        agent_capabilities: null,
        session_meta: null,
        mcp_enabled: true,
      },
      activeMailSession: mail,
      history: [],
      messages: [],
      chatOpen: true,
      pendingContext: null,
      chatError: null,
      starting: false,
      running: false,
      favoriteAgentId: null,
      favoriteConfigValues: {},
    } as never);

    await useAgentStore.getState().attachMailContext("ctx", mail, { continueExisting: true });
    expect(tauriMailClient.startAgentSession).not.toHaveBeenCalled();

    await useAgentStore.getState().attachMailContext("ctx", mail, { continueExisting: false });
    expect(tauriMailClient.startAgentSession).toHaveBeenCalledWith(
      "opencode",
      undefined,
      undefined,
    );
  });

  it("records manual permission decisions in the transcript", async () => {
    useAgentStore.setState({
      permissions: [
        {
          requestId: "req-1",
          sessionId: "s1",
          title: "Create draft: Invoice",
          toolKind: "other",
          options: [{ optionId: "allow", name: "Approve once", kind: "allow_once" }],
        },
      ],
    } as never);
    await useAgentStore.getState().respondPermission("req-1", "allow");
    const state = useAgentStore.getState();
    expect(state.permissions).toHaveLength(0);
    const last = state.messages[state.messages.length - 1];
    expect(last.role).toBe("system");
    expect(last.approval).toBe("approved");
    expect(last.text).toContain("Create draft: Invoice");
  });

  it("keeps tool calls after prompt_done with input/output captured", () => {
    const handle = useAgentStore.getState().handleEvent;
    handle({
      type: "update",
      session_id: "s1",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call-1",
        kind: "other",
        title: "execute",
        status: "pending",
        rawInput: {},
      },
    });
    handle({
      type: "update",
      session_id: "s1",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "call-1",
        kind: "other",
        status: "in_progress",
        title: "execute",
        rawInput: { code: "return 1;" },
      },
    });
    handle({
      type: "update",
      session_id: "s1",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "call-1",
        status: "completed",
        content: [{ type: "content", content: { type: "text", text: "done" } }],
      },
    });
    handle({ type: "prompt_done", session_id: "s1", stop_reason: "end_turn" });

    const msgs = useAgentStore.getState().messages;
    const tool = msgs.find((m) => m.role === "tool");
    expect(tool).toBeTruthy();
    expect(tool?.toolStatus).toBe("completed");
    expect(tool?.toolInput).toContain("return 1;");
    expect(tool?.toolOutput).toBe("done");
  });
});
