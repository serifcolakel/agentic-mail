import {
  Bot,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  MessageSquare,
  RefreshCw,
  Star,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAgentStore } from "../../store/agentStore";
import { useMailStore } from "../../store/useMailStore";
import { tauriMailClient } from "../../providers/TauriMailClient";
import type { AgentAuditEntry, AgentInfo } from "../../types";

function statusLabel(agent: AgentInfo) {
  if (agent.status === "ready") return "Ready";
  if (agent.status === "not_installed") return "Not installed";
  return agent.status;
}

function AgentCard({ agent }: { agent: AgentInfo }) {
  const {
    installing,
    selectedAgentId,
    favoriteAgentId,
    selectAgent,
    toggleFavoriteAgent,
    checkAgent,
    installAgent,
    openChat,
  } = useAgentStore(
    useShallow((s) => ({
      installing: s.installing,
      selectedAgentId: s.selectedAgentId,
      favoriteAgentId: s.favoriteAgentId,
      selectAgent: s.selectAgent,
      toggleFavoriteAgent: s.toggleFavoriteAgent,
      checkAgent: s.checkAgent,
      installAgent: s.installAgent,
      openChat: s.openChat,
    })),
  );
  const isFavorite = favoriteAgentId === agent.id;
  const busy = installing[agent.id] === true;
  const isSelected = selectedAgentId === agent.id;
  const canAutoInstall = agent.install_method === "npm";

  return (
    <div
      className={`rounded-2xl p-3.5 border flex flex-col gap-2.5 bg-[var(--bg-surface-strong)] ${
        isSelected ? "border-[var(--mocha)]" : "border-[var(--border-ring)]"
      }`}
    >
      <div className="flex items-start gap-2.5">
        <span className="w-8 h-8 rounded-xl bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center shrink-0">
          <Bot className="w-4 h-4" />
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-[var(--text-primary)]">{agent.name}</span>
            <span
              className={`text-[9.5px] px-1.5 py-0.5 rounded-full flex items-center gap-1 ${
                agent.status === "ready"
                  ? "bg-[var(--bg-selected)] text-[var(--success)]"
                  : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
              }`}
            >
              {agent.status === "ready" ? <CheckCircle2 className="w-2.5 h-2.5" /> : null}
              {statusLabel(agent)}
              {agent.version ? ` · ${agent.version}` : ""}
            </span>
            {isSelected && (
              <span className="text-[9.5px] px-1.5 py-0.5 rounded-full bg-[var(--espresso)] text-[var(--accent-fg)]">
                Selected
              </span>
            )}
          </div>
          <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
            {agent.description}
          </p>
          <div className="text-[10px] text-[var(--text-muted)] mt-1 break-all font-mono">
            {agent.command}
            {agent.args.length ? ` ${agent.args.join(" ")}` : ""}
          </div>
        </div>
        <button
          type="button"
          onClick={() => toggleFavoriteAgent(agent.id)}
          aria-label={
            isFavorite ? `Remove ${agent.name} from favorites` : `Pin ${agent.name} as favorite`
          }
          title={isFavorite ? "Favorite agent (auto-selected)" : "Pin as favorite agent"}
          className="shrink-0 p-1.5 rounded-lg hover:bg-[var(--bg-hover)]"
        >
          <Star
            className={`w-3.5 h-3.5 ${
              isFavorite ? "fill-[var(--accent)] text-[var(--accent)]" : "text-[var(--text-muted)]"
            }`}
          />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {agent.status === "ready" ? (
          <button
            onClick={() => {
              selectAgent(agent.id);
              useMailStore.getState().closeSettings();
              openChat(agent.id);
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--espresso)] text-[var(--accent-fg)] text-[11px] font-medium"
          >
            <MessageSquare className="w-3 h-3" /> Chat
          </button>
        ) : null}

        {canAutoInstall && (
          <button
            onClick={() => void installAgent(agent.id)}
            disabled={busy}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--espresso)] text-[var(--accent-fg)] text-[11px] font-medium disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
            {busy ? "Installing..." : agent.installed ? "Update to latest" : "Install"}
          </button>
        )}

        <button
          onClick={() => void checkAgent(agent.id)}
          disabled={busy}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-ring)] text-[var(--text-primary)] text-[11px] font-medium disabled:opacity-50"
        >
          <RefreshCw className="w-3 h-3" /> Check
        </button>

        {agent.install_url && (
          <button
            onClick={() => void tauriMailClient.openExternalUrl(agent.install_url as string)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-ring)] text-[var(--text-secondary)] text-[11px] font-medium"
          >
            <ExternalLink className="w-3 h-3" /> Docs
          </button>
        )}

        {!isSelected && (
          <button
            onClick={() => selectAgent(agent.id)}
            className="ml-auto px-2.5 py-1.5 rounded-lg text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            Use
          </button>
        )}
      </div>

      {!canAutoInstall && agent.status !== "ready" && (
        <p className="text-[10.5px] text-[var(--text-muted)] leading-relaxed">
          This agent installs through its own installer. Use <strong>Docs</strong> to install it,
          then press <strong>Check</strong>.
        </p>
      )}
    </div>
  );
}

export function AgentsSettings() {
  const { agents, loadingAgents, agentsError, loadAgents } = useAgentStore(
    useShallow((s) => ({
      agents: s.agents,
      loadingAgents: s.loadingAgents,
      agentsError: s.agentsError,
      loadAgents: s.loadAgents,
    })),
  );
  const [audit, setAudit] = useState<AgentAuditEntry[]>([]);
  const agentActivity = useMailStore((s) => s.agentActivity);

  const refreshAudit = () => {
    tauriMailClient
      .listAgentAudit(8)
      .then(setAudit)
      .catch(() => {});
  };

  useEffect(() => {
    void loadAgents();
    refreshAudit();
  }, [loadAgents]);

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl p-3.5 bg-[var(--bg-selected)] border border-[var(--border-ring)] flex items-start gap-3">
        <span className="w-8 h-8 rounded-xl bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center shrink-0">
          <Bot className="w-4 h-4" />
        </span>
        <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
          VeloxMail talks to coding agents over the <strong>Agent Client Protocol (ACP)</strong>{" "}
          using their own login. npm-backed agents install into VeloxMail&apos;s app data folder;
          others are detected on your PATH. Custom agents can be added in{" "}
          <code className="text-[var(--espresso)]">agents.json</code> (Zed{" "}
          <code className="text-[var(--espresso)]">agent_servers</code> format).
        </p>
      </div>

      {agentsError && (
        <div className="rounded-xl px-3 py-2 bg-[var(--bg-surface-strong)] border border-[var(--danger)] text-[11px] text-[var(--danger)]">
          {agentsError}
        </div>
      )}

      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-[var(--text-secondary)]">
          {loadingAgents ? "Checking installed agents..." : `${agents.length} agents`}
        </span>
        <button
          onClick={() => void loadAgents()}
          disabled={loadingAgents}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-ring)] text-[var(--text-primary)] text-[11px] font-medium disabled:opacity-50"
        >
          {loadingAgents ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <RefreshCw className="w-3 h-3" />
          )}
          Check all
        </button>
      </div>

      <div className="flex flex-col gap-2.5">
        {agents.map((agent) => (
          <AgentCard key={agent.id} agent={agent} />
        ))}
      </div>

      {agentActivity.length > 0 && (
        <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex flex-col gap-2">
          <span className="text-[11px] font-medium text-[var(--text-secondary)]">
            Agent activity feed
          </span>
          {agentActivity.map((item, idx) => (
            <div
              key={`${item.messageId}-${item.ts}-${idx}`}
              className="text-[10.5px] text-[var(--text-secondary)] flex items-center gap-2 border-t border-[var(--border-ring)] pt-1.5"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0" />
              <span className="flex-1 min-w-0">{item.summary}</span>
              <span className="text-[9.5px] text-[var(--text-muted)]">
                {new Date(item.ts * 1000).toLocaleTimeString()}
              </span>
            </div>
          ))}
        </div>
      )}

      {audit.length > 0 && (
        <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              Recent agent activity (audit log)
            </span>
            <button
              onClick={refreshAudit}
              className="text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              Refresh
            </button>
          </div>
          {audit.map((entry) => (
            <div
              key={entry.id}
              className="text-[10.5px] text-[var(--text-secondary)] flex items-start gap-2 border-t border-[var(--border-ring)] pt-1.5"
            >
              <span className="font-medium text-[var(--text-primary)]">{entry.tool_name}</span>
              <span className="px-1.5 rounded-full bg-[var(--bg-surface)] text-[9.5px]">
                {entry.approved_by}
              </span>
              <span className="flex-1 min-w-0 truncate">{entry.result_summary}</span>
              <span className="text-[9.5px] text-[var(--text-muted)]">
                {new Date(entry.created_at * 1000).toLocaleTimeString()}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
