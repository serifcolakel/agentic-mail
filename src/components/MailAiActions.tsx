import {
  ChevronDown,
  FileText,
  Lightbulb,
  ListChecks,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  PenLine,
  Sparkles,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { MAIL_AI_ACTIONS, type MailAiActionId, askAboutMail, runMailAiAction } from "../lib/mailAi";
import type { MessageDetail } from "../types";

const ACTION_ICONS: Record<MailAiActionId, ReactNode> = {
  summarize: <FileText className="w-3.5 h-3.5" />,
  draft_reply: <PenLine className="w-3.5 h-3.5" />,
  action_items: <ListChecks className="w-3.5 h-3.5" />,
  reply_options: <MessageSquare className="w-3.5 h-3.5" />,
  explain: <Lightbulb className="w-3.5 h-3.5" />,
};

/**
 * Dropdown of one-click Mail Agent actions for a specific message. Selecting
 * an action opens the chat panel, attaches the email as context and sends the
 * prepared prompt. "Ask about this email" attaches context without sending.
 */
export function AiActionsMenu({
  messageId,
  detail,
}: {
  messageId: string;
  detail?: MessageDetail | null;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const run = async (actionId: MailAiActionId) => {
    if (busy) return;
    setOpen(false);
    setBusy(actionId);
    const result = await runMailAiAction(messageId, actionId, detail ?? undefined);
    if (!result.ok) toast.error(result.error ?? "AI action failed");
    setBusy(null);
  };

  const ask = async () => {
    if (busy) return;
    setOpen(false);
    setBusy("ask");
    const result = await askAboutMail(messageId, detail ?? undefined);
    if (!result.ok) toast.error(result.error ?? "Could not open agent chat");
    setBusy(null);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={busy !== null}
        aria-haspopup="menu"
        aria-expanded={open}
        className="px-3 py-1.5 rounded-xl text-xs font-medium bg-[var(--espresso)] text-[var(--accent-fg)] flex items-center gap-1.5 hover:opacity-95 disabled:opacity-50"
      >
        {busy ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <Sparkles className="w-3.5 h-3.5" />
        )}
        Ask AI
        <ChevronDown className={`w-3 h-3 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="menu"
          className="popover-surface absolute left-0 top-full mt-1.5 z-50 w-72 rounded-xl p-1.5 shadow-xl"
        >
          <div className="px-2 py-1 text-[9.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Mail Agent actions
          </div>
          {MAIL_AI_ACTIONS.map((action) => (
            <button
              key={action.id}
              type="button"
              role="menuitem"
              onClick={() => void run(action.id)}
              className="w-full text-left rounded-lg px-2 py-1.5 hover:bg-[var(--bg-hover)] flex items-start gap-2.5"
            >
              <span className="mt-0.5 text-[var(--text-secondary)] shrink-0">
                {ACTION_ICONS[action.id]}
              </span>
              <span className="min-w-0">
                <span className="block text-[11.5px] font-medium text-[var(--text-primary)]">
                  {action.label}
                </span>
                <span className="block text-[10px] text-[var(--text-muted)]">{action.hint}</span>
              </span>
            </button>
          ))}
          <div className="my-1 h-px bg-[var(--border-ring)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => void ask()}
            className="w-full text-left rounded-lg px-2 py-1.5 hover:bg-[var(--bg-hover)] flex items-start gap-2.5"
          >
            <span className="mt-0.5 text-[var(--mocha)] shrink-0">
              <MessageSquarePlus className="w-3.5 h-3.5" />
            </span>
            <span className="min-w-0">
              <span className="block text-[11.5px] font-medium text-[var(--text-primary)]">
                Ask about this email…
              </span>
              <span className="block text-[10px] text-[var(--text-muted)]">
                Attach email context to your next prompt
              </span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
