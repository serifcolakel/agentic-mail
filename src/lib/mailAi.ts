import { tauriMailClient } from "../providers/TauriMailClient";
import { type MailSessionMeta, useAgentStore } from "../store/agentStore";
import type { MessageDetail } from "../types";

export type MailAiActionId =
  "summarize" | "draft_reply" | "action_items" | "reply_options" | "explain";

export interface MailAiActionDef {
  id: MailAiActionId;
  label: string;
  hint: string;
  prompt: string;
}

export const MAIL_AI_ACTIONS: MailAiActionDef[] = [
  {
    id: "summarize",
    label: "Summarize email",
    hint: "3 bullets + one-sentence takeaway",
    prompt:
      "Summarize the target email in 3 concise bullets and finish with a one-sentence takeaway. Highlight deadlines, requests, or decisions.",
  },
  {
    id: "draft_reply",
    label: "Draft a reply",
    hint: "Creates a reviewable draft (never sends)",
    prompt:
      'Draft a polite, concise reply to the target email in the same language as the email and match its tone. Use the create_draft tool to save it as a draft for review: reply to the sender, prefix the subject with "Re:" unless it already starts with Re:, and set in_reply_to and thread_id from the target email context. Do not send the mail.',
  },
  {
    id: "action_items",
    label: "Extract action items",
    hint: "Tasks, owners and deadlines",
    prompt:
      "Extract every action item, owner, and deadline from the target email as a concise checklist. If none are explicit, say so clearly.",
  },
  {
    id: "reply_options",
    label: "Suggest reply options",
    hint: "2-3 reply angles to choose from",
    prompt:
      "Suggest 2-3 reply options for the target email in the email's language: concise, detailed, and firmer if appropriate. Do not send anything.",
  },
  {
    id: "explain",
    label: "Explain simply",
    hint: "Plain-language summary of details",
    prompt:
      "Explain the target email in simple terms. Clarify technical details, numbers, and jargon, and keep it brief.",
  },
];

export interface MailAiRunOptions {
  continueExisting?: boolean;
}

export function mailSessionMeta(message: MessageDetail): MailSessionMeta {
  return {
    key: message.thread_id || message.id,
    messageId: message.id,
    threadId: message.thread_id,
    subject: message.subject,
  };
}

export function buildMailContext(message: MessageDetail, maxBody = 8000): string {
  const lines: string[] = [];
  lines.push(
    "VeloxMail target email context (authoritative target for this request; use this message directly and only look up other mail if the user explicitly asks):",
  );
  lines.push(`- message_id: ${message.id}`);
  lines.push(`- account_id: ${message.account_id}`);
  lines.push(`- folder_id: ${message.folder_id}`);
  lines.push(`- thread_id: ${message.thread_id}`);
  if (message.message_id_header) {
    lines.push(`- message_id_header: ${message.message_id_header}`);
  }
  if (message.in_reply_to) lines.push(`- in_reply_to: ${message.in_reply_to}`);
  lines.push(`- from: ${message.from_name} <${message.from_addr}>`);
  if (message.to_addrs.length > 0) lines.push(`- to: ${message.to_addrs.join(", ")}`);
  if (message.cc_addrs.length > 0) lines.push(`- cc: ${message.cc_addrs.join(", ")}`);
  lines.push(`- subject: ${message.subject}`);
  lines.push(`- date: ${new Date(message.date_ts * 1000).toISOString()}`);
  if (message.labels.length > 0) lines.push(`- labels: ${message.labels.join(", ")}`);
  if (message.attachments.length > 0) {
    lines.push(
      `- attachments: ${message.attachments
        .map((a) => `${a.filename} (${a.content_type}, ${a.size_bytes} bytes)`)
        .join("; ")}`,
    );
  }
  const body = (message.body_text || "").trim();
  if (body) {
    const clipped = body.length > maxBody ? `${body.slice(0, maxBody)}\n...[truncated]` : body;
    lines.push(`- body_text:\n${clipped}`);
  }
  return lines.join("\n");
}

export interface MailAiRunResult {
  ok: boolean;
  error?: string;
}

export async function runMailAiAction(
  messageId: string,
  actionId: MailAiActionId,
  detail?: MessageDetail,
  options?: MailAiRunOptions,
): Promise<MailAiRunResult> {
  const action = MAIL_AI_ACTIONS.find((a) => a.id === actionId);
  if (!action) return { ok: false, error: "Unknown AI action" };
  try {
    const message = detail ?? (await tauriMailClient.getMessage(messageId));
    const context = buildMailContext(message);
    const ok = await useAgentStore
      .getState()
      .sendMailAction(action.prompt, context, mailSessionMeta(message), options);
    return ok
      ? { ok: true }
      : { ok: false, error: useAgentStore.getState().chatError ?? "Could not start agent" };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/** Opens the chat panel with this email attached as context for the user's next prompt. */
export async function askAboutMail(
  messageId: string,
  detail?: MessageDetail,
  options?: MailAiRunOptions,
): Promise<MailAiRunResult> {
  try {
    const message = detail ?? (await tauriMailClient.getMessage(messageId));
    const context = buildMailContext(message);
    const ok = await useAgentStore
      .getState()
      .attachMailContext(context, mailSessionMeta(message), options);
    return ok
      ? { ok: true }
      : { ok: false, error: useAgentStore.getState().chatError ?? "Could not open agent chat" };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}
