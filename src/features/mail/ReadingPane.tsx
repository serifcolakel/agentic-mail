import {
  Archive,
  ChevronDown,
  Clock,
  Forward,
  Loader2,
  Mail,
  MailOpen,
  MessageSquare,
  Paperclip,
  Printer,
  Reply,
  ReplyAll,
  Star,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { AppLogo } from "../../components/AppLogo";
import { BrandIcon } from "../../components/BrandIcon";
import { AiActionsMenu } from "../../components/MailAiActions";
import { Tooltip } from "../../components/Tooltip";
import { tauriMailClient } from "../../providers/TauriMailClient";
import { useMailStore } from "../../store/useMailStore";
import type { AttachmentMeta, MessageSummary } from "../../types";
import { AttachmentPreview } from "./AttachmentPreview";
import { EmailBody } from "./EmailBody";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ReadingPane() {
  const {
    activeMessage,
    markRead,
    toggleStar,
    archiveMessages,
    deleteMessages,
    snoozeMessage,
    openCompose,
    openMessage,
    loadAccountData,
    integrations,
    runIntegrationAction,
  } = useMailStore(
    useShallow((s) => ({
      activeMessage: s.activeMessage,
      markRead: s.markRead,
      toggleStar: s.toggleStar,
      archiveMessages: s.archiveMessages,
      deleteMessages: s.deleteMessages,
      snoozeMessage: s.snoozeMessage,
      openCompose: s.openCompose,
      openMessage: s.openMessage,
      loadAccountData: s.loadAccountData,
      integrations: s.integrations,
      runIntegrationAction: s.runIntegrationAction,
    })),
  );

  const [draftBusy, setDraftBusy] = useState(false);
  const [integrationBusy, setIntegrationBusy] = useState<string | null>(null);
  const isAiDraft = activeMessage?.labels?.includes("ai-draft") ?? false;

  const handleIntegrationAction = async (integrationId: string, action: string) => {
    if (!activeMessage || integrationBusy) return;
    setIntegrationBusy(integrationId);
    try {
      const result = await runIntegrationAction(integrationId, action, {
        message_id: activeMessage.id,
      });
      const url = result.url;
      toast.success(result.message, {
        action: url
          ? {
              label: "Open",
              onClick: () => void tauriMailClient.openExternalUrl(url),
            }
          : undefined,
      });
    } catch (err) {
      toast.error(`Action failed: ${err}`);
    } finally {
      setIntegrationBusy(null);
    }
  };

  const handleSendAiDraft = async () => {
    if (!activeMessage || draftBusy) return;
    setDraftBusy(true);
    try {
      await tauriMailClient.sendMessage({
        account_id: activeMessage.account_id,
        to_addrs: activeMessage.to_addrs,
        cc_addrs: activeMessage.cc_addrs,
        subject: activeMessage.subject,
        body_text: activeMessage.body_text,
        body_html: activeMessage.body_html ?? null,
        in_reply_to: activeMessage.in_reply_to ?? null,
        thread_id: activeMessage.thread_id,
        draft_id: activeMessage.id,
        attachments: [],
      });
      toast.success("AI draft sent");
      await loadAccountData();
    } catch (err) {
      toast.error(`Could not send draft: ${err}`);
    } finally {
      setDraftBusy(false);
    }
  };

  const handleDiscardAiDraft = async () => {
    if (!activeMessage || draftBusy) return;
    setDraftBusy(true);
    try {
      await deleteMessages([activeMessage.id]);
      toast.success("AI draft discarded");
    } finally {
      setDraftBusy(false);
    }
  };

  const [preview, setPreview] = useState<AttachmentMeta | null>(null);
  const [thread, setThread] = useState<MessageSummary[]>([]);
  const [showThread, setShowThread] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!activeMessage) {
      setThread([]);
      return;
    }
    tauriMailClient
      .listThreadMessages(activeMessage.thread_id)
      .then((msgs) => {
        if (!cancelled) setThread(msgs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeMessage?.id, activeMessage?.thread_id]);

  if (!activeMessage) {
    return (
      <main className="glass-panel h-full rounded-2xl flex flex-col items-center justify-center p-8 text-center">
        <AppLogo size={52} />
        <h2 className="mt-4 text-base font-semibold text-[var(--espresso)] tracking-tight">
          VeloxMail
        </h2>
        <p className="mt-1 text-xs text-[var(--text-secondary)] max-w-xs leading-relaxed">
          Select a conversation to read. Press{" "}
          <kbd className="px-1.5 py-0.5 rounded bg-[var(--sand)] text-[var(--espresso)]">Cmd+K</kbd>{" "}
          for Command Palette or{" "}
          <kbd className="px-1.5 py-0.5 rounded bg-[var(--sand)] text-[var(--espresso)]">
            Cmd/Ctrl+N
          </kbd>{" "}
          to compose.
        </p>
      </main>
    );
  }

  return (
    <main className="glass-panel h-full rounded-2xl flex flex-col overflow-hidden">
      <div key={activeMessage.id} className="velox-mail-open flex flex-col flex-1 min-h-0">
        {/* Header */}
        <div className="p-5 border-b border-[var(--border-ring)] bg-[var(--bg-surface-strong)]/40">
          <div className="flex items-start justify-between gap-3">
            <h1 className="text-lg font-semibold tracking-tight text-[var(--espresso)] leading-snug min-w-0 break-words">
              {activeMessage.subject}
            </h1>
            <div className="flex flex-wrap items-center justify-end gap-1 shrink-0 max-w-[55%]">
              <Tooltip label={activeMessage.is_starred ? "Remove star" : "Star"} side="top">
                <button
                  onClick={() => toggleStar([activeMessage.id], !activeMessage.is_starred)}
                  aria-label="Toggle star"
                  className="p-2 rounded-xl hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                >
                  <Star
                    className={`w-4 h-4 ${
                      activeMessage.is_starred ? "fill-[var(--accent)] text-[var(--accent)]" : ""
                    }`}
                  />
                </button>
              </Tooltip>
              <Tooltip label={activeMessage.is_read ? "Mark as unread" : "Mark as read"} side="top">
                <button
                  onClick={() => markRead([activeMessage.id], !activeMessage.is_read)}
                  aria-label="Toggle read"
                  className="p-2 rounded-xl hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                >
                  {activeMessage.is_read ? (
                    <Mail className="w-4 h-4" />
                  ) : (
                    <MailOpen className="w-4 h-4" />
                  )}
                </button>
              </Tooltip>
              <Tooltip label="Snooze until tomorrow" side="top">
                <button
                  onClick={() =>
                    snoozeMessage(
                      activeMessage.id,
                      Math.floor(Date.now() / 1000) + 3600 * 24,
                      "Tomorrow morning",
                    )
                  }
                  aria-label="Snooze"
                  className="p-2 rounded-xl hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                >
                  <Clock className="w-4 h-4" />
                </button>
              </Tooltip>
              <Tooltip label="Archive" side="top">
                <button
                  onClick={() => archiveMessages([activeMessage.id])}
                  aria-label="Archive"
                  className="p-2 rounded-xl hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                >
                  <Archive className="w-4 h-4" />
                </button>
              </Tooltip>
              <Tooltip label="Print" side="top">
                <button
                  onClick={() => window.print()}
                  aria-label="Print"
                  className="p-2 rounded-xl hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                >
                  <Printer className="w-4 h-4" />
                </button>
              </Tooltip>
              <Tooltip label="Delete" side="top">
                <button
                  onClick={() => deleteMessages([activeMessage.id])}
                  aria-label="Delete"
                  className="p-2 rounded-xl hover:bg-[var(--bg-hover)] text-[var(--danger)]"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </Tooltip>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
            <div>
              <span className="font-semibold text-[var(--espresso)]">
                {activeMessage.from_name}
              </span>{" "}
              &lt;{activeMessage.from_addr}&gt;
              <span className="mx-1.5">→</span>
              <span>{activeMessage.to_addrs.join(", ")}</span>
            </div>
            <span>{new Date(activeMessage.date_ts * 1000).toLocaleString()}</span>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <AiActionsMenu messageId={activeMessage.id} detail={activeMessage} />
            <button
              onClick={() => openCompose({ replyTo: activeMessage })}
              className="px-3 py-1.5 rounded-xl text-xs font-medium bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--espresso)] flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
            >
              <Reply className="w-3.5 h-3.5" /> Reply
            </button>
            <button
              onClick={() => openCompose({ replyTo: activeMessage, replyAll: true })}
              className="px-3 py-1.5 rounded-xl text-xs font-medium bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--espresso)] flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
            >
              <ReplyAll className="w-3.5 h-3.5" /> Reply All
            </button>
            <button
              onClick={() => openCompose({ forward: activeMessage })}
              className="px-3 py-1.5 rounded-xl text-xs font-medium bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--espresso)] flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
            >
              <Forward className="w-3.5 h-3.5" /> Forward
            </button>
            {activeMessage.attachments.map((att) => (
              <Tooltip key={att.id} label={`Preview ${att.filename}`} side="top">
                <button
                  onClick={() => setPreview(att)}
                  className="px-2.5 py-1 rounded-xl text-xs bg-[var(--sand)] text-[var(--espresso)] flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Paperclip className="w-3 h-3" /> {att.filename} ({formatBytes(att.size_bytes)})
                </button>
              </Tooltip>
            ))}
            {integrations
              .filter((it) => it.connected && ["notion", "linear", "github"].includes(it.id))
              .map((it) => {
                const action = it.id === "notion" ? "save_message" : "create_issue";
                const label =
                  it.id === "notion"
                    ? "Save to Notion"
                    : it.id === "linear"
                      ? "Create Linear issue"
                      : "Create GitHub issue";
                return (
                  <Tooltip key={it.id} label={label} side="top">
                    <button
                      onClick={() => void handleIntegrationAction(it.id, action)}
                      disabled={integrationBusy === it.id}
                      className="px-2.5 py-1 rounded-xl text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--espresso)] flex items-center gap-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-50"
                    >
                      {integrationBusy === it.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <BrandIcon id={it.id} size={14} />
                      )}
                      {label}
                    </button>
                  </Tooltip>
                );
              })}
          </div>
        </div>

        {isAiDraft && (
          <div className="mx-5 mt-4 rounded-2xl px-4 py-3 bg-[var(--bg-selected)] border border-[var(--border-ring)] flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-[var(--espresso)]">AI draft for review</span>
            <span className="text-[11px] text-[var(--text-secondary)] flex-1 min-w-[180px]">
              Created by your ACP agent. Edit it or send after checking the content.
            </span>
            <button
              onClick={() => void handleSendAiDraft()}
              disabled={draftBusy}
              className="px-3 py-1.5 rounded-xl bg-[var(--espresso)] text-[var(--accent-fg)] text-xs font-medium disabled:opacity-50"
            >
              Send draft
            </button>
            <button
              onClick={() => void handleDiscardAiDraft()}
              disabled={draftBusy}
              className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] text-xs font-medium disabled:opacity-50"
            >
              Discard
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-hidden p-6">
          {activeMessage.body_html ? (
            <EmailBody html={activeMessage.body_html} messageId={activeMessage.id} />
          ) : (
            <div className="h-full overflow-y-auto">
              <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-[var(--text-primary)]">
                {activeMessage.body_text}
              </pre>
            </div>
          )}
        </div>

        {thread.length > 1 && (
          <div className="border-t border-[var(--border-ring)] bg-[var(--bg-surface-strong)]/40">
            <button
              onClick={() => setShowThread((v) => !v)}
              className="w-full flex items-center justify-between px-5 py-2.5 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <span className="flex items-center gap-2 font-medium text-[var(--espresso)]">
                <MessageSquare className="w-3.5 h-3.5" />
                Conversation · {thread.length} messages
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${showThread ? "" : "-rotate-90"}`}
              />
            </button>
            {showThread && (
              <div className="max-h-56 overflow-y-auto px-3 pb-3 flex flex-col gap-1">
                {thread.map((t) => {
                  const isCurrent = t.id === activeMessage.id;
                  return (
                    <button
                      key={t.id}
                      onClick={() => openMessage(t.id)}
                      className={`text-left rounded-lg px-3 py-2 transition-colors ${
                        isCurrent ? "bg-[var(--bg-selected)]" : "hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[var(--espresso)] truncate">
                          {t.from_name || t.from_addr}
                        </span>
                        <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                          {new Date(t.date_ts * 1000).toLocaleString(undefined, {
                            dateStyle: "short",
                            timeStyle: "short",
                          })}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                        {t.subject}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
      {preview && <AttachmentPreview attachment={preview} onClose={() => setPreview(null)} />}
    </main>
  );
}
