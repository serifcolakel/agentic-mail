import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

vi.mock("../../providers/TauriMailClient", () => ({
  tauriMailClient: {
    listAgents: vi.fn(async () => []),
    checkAgent: vi.fn(),
    installAgent: vi.fn(),
    startAgentSession: vi.fn(),
    agentPrompt: vi.fn(async () => ({})),
    agentCancel: vi.fn(async () => {}),
    agentRespondPermission: vi.fn(async () => {}),
    agentStopSession: vi.fn(async () => {}),
    agentSetMode: vi.fn(async () => ({})),
    agentSetConfigOption: vi.fn(async () => ({})),
    listAgentAudit: vi.fn(async () => []),
    getAgentConfig: vi.fn(async () => ({
      enabled: false,
      persona: "p",
      tone: "t",
      system_prompt: "s",
      auto_send: false,
      require_approval_for_external: true,
      max_tokens: 800,
      agent_id: "opencode",
      permission_policy: "ask",
    })),
    updateAgentConfig: vi.fn(async (c: unknown) => c),
    searchMessages: vi.fn(async () => []),
    listMessages: vi.fn(async () => []),
    listContacts: vi.fn(async () => []),
  },
}));

import { useAgentStore } from "../../store/agentStore";
import { useMailStore } from "../../store/useMailStore";
import { AgentChatPanel } from "./AgentChatPanel";

beforeAll(() => {
  // jsdom lacks scrollIntoView
  Element.prototype.scrollIntoView = vi.fn();
});

describe("AgentChatPanel tool calls", () => {
  beforeEach(() => {
    useMailStore.setState({
      agentConfig: {
        enabled: false,
        persona: "p",
        tone: "t",
        system_prompt: "s",
        auto_send: false,
        require_approval_for_external: true,
        max_tokens: 800,
        agent_id: "opencode",
        permission_policy: "ask",
      },
      accounts: [],
      activeAccountId: null,
    } as never);
    useAgentStore.setState({
      chatOpen: true,
      selectedAgentId: "opencode",
      agents: [
        {
          id: "opencode",
          name: "OpenCode",
          description: "",
          installed: true,
          status: "ready",
          version: "1",
          command: "opencode",
          args: ["acp"],
          install_method: "npm",
          install_url: null,
          custom: false,
          error: null,
        },
      ],
      session: {
        session_id: "s1",
        resumed: false,
        modes: null,
        config_options: null,
        agent_capabilities: null,
        session_meta: null,
        mcp_enabled: true,
      },
      starting: false,
      running: true,
      messages: [
        { id: "th-1", role: "thought", text: "thinking", streaming: false, createdAt: 1 },
        {
          id: "tool-1",
          role: "tool",
          text: "execute",
          toolCallId: "call-a",
          toolKind: "other",
          toolStatus: "completed",
          toolInput: '{"code":"return 1;"}',
          toolOutput: "done",
          createdAt: 1000,
        },
        { id: "as-1", role: "assistant", text: "Final answer", streaming: true, createdAt: 2000 },
      ],
      permissions: [],
      chatError: null,
      tokenUsage: null,
      contextUsage: null,
      history: [],
    } as never);
  });

  it("renders tool call after exploring thinking collapse state", () => {
    render(<AgentChatPanel />);
    expect(screen.getByText("Run tool code")).toBeTruthy();
    expect(screen.getByText("Input")).toBeTruthy();
    expect(screen.getByText("Output")).toBeTruthy();

    const toolCard = document.querySelector('[data-tool-call="true"]');
    expect(toolCard?.className).toContain("shrink-0");

    act(() => {
      useAgentStore.getState().handleEvent({
        type: "prompt_done",
        session_id: "s1",
        stop_reason: "end_turn",
      });
    });
    expect(screen.getByText("Final answer")).toBeTruthy();
    expect(document.querySelector('[data-tool-call="true"]')).toBeNull();
    expect(screen.getByText(/1 Thought/)).toBeTruthy();
    expect(screen.getByText(/1 Tool Call/)).toBeTruthy();
  });

  it("merges thoughts and tool calls into one summary when collapsed", () => {
    render(<AgentChatPanel />);
    const collapse = screen.getByRole("button", {
      name: "Collapse all thoughts and tool calls",
    });
    fireEvent.click(collapse);
    expect(document.querySelector('[data-tool-call="true"]')).toBeNull();
    expect(screen.getByText(/1 Thought/)).toBeTruthy();
    expect(screen.getByText(/1 Tool Call/)).toBeTruthy();
    const summary = screen.getByRole("button", {
      name: /Expand 1 thought, 1 tool call/,
    });
    fireEvent.click(summary);
    expect(document.querySelector('[data-tool-call="true"]')).toBeTruthy();
  });

  it("shows pending permissions as a sticky step form and expands details when running", () => {
    const { rerender } = render(<AgentChatPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Collapse all thoughts and tool calls" }));
    expect(document.querySelector('[data-tool-call="true"]')).toBeNull();

    act(() => {
      useAgentStore.setState({ running: false } as never);
    });
    act(() => {
      useAgentStore.setState({
        running: true,
        permissions: [
          {
            requestId: "req-1",
            sessionId: "s1",
            title: "get_accounts",
            toolKind: "other",
            options: [{ optionId: "allow", name: "Approve once", kind: "allow_once" }],
          },
          {
            requestId: "req-2",
            sessionId: "s1",
            title: "list_folders",
            toolKind: "other",
            options: [{ optionId: "allow", name: "Approve once", kind: "allow_once" }],
          },
        ],
      } as never);
    });
    rerender(<AgentChatPanel />);
    expect(screen.getByText("Permission required")).toBeTruthy();
    expect(screen.getByText("Step 1 of 2")).toBeTruthy();
    expect(screen.getByText("get_accounts")).toBeTruthy();
    expect(screen.getByText(/Up next: list_folders/)).toBeTruthy();
    expect(document.querySelector('[data-tool-call="true"]')).toBeTruthy();
  });
});
