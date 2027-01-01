import {
  Bold,
  CalendarClock,
  ChevronDown,
  Eraser,
  Expand,
  Italic,
  LayoutTemplate,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Mail,
  Maximize2,
  Minimize2,
  Paperclip,
  Plus,
  Quote,
  Save,
  Send,
  Settings2,
  Shrink,
  Sparkles,
  Trash2,
  Underline,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { BrandIcon } from "../../components/BrandIcon";
import { Tooltip } from "../../components/Tooltip";
import { useModalLayer } from "../../lib/modalLayer";
import { tauriMailClient } from "../../providers/TauriMailClient";
import { useMailStore } from "../../store/useMailStore";
import type { ComposeAttachment, Contact } from "../../types";

interface Template {
  id: string;
  label: string;
  text: string;
}

const DEFAULT_TEMPLATES: Template[] = [
  {
    id: "quick-ack",
    label: "Quick Ack",
    text: "Thanks for sending this over — I'll review and follow up shortly.",
  },
  {
    id: "meeting",
    label: "Meeting Follow-up",
    text: "Great speaking with you today! Here are the next steps:\n- ",
  },
];

const TEMPLATES_KEY = "velox_templates";

function loadTemplates(): Template[] {
  try {
    const raw = localStorage.getItem(TEMPLATES_KEY);
    if (!raw) return DEFAULT_TEMPLATES;
    const parsed = JSON.parse(raw) as Template[];
    if (!Array.isArray(parsed)) return DEFAULT_TEMPLATES;
    return parsed.filter((t) => t && t.id && t.label && typeof t.text === "string");
  } catch {
    return DEFAULT_TEMPLATES;
  }
}

function parseAddrs(val: string): string[] {
  return val
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Remove plain-text quote markers (`>`, `>>`, ...) from quoted history. */
function cleanQuotedText(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*(>\s?)+/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function RecipientChips({
  label,
  value,
  onChange,
  placeholder,
  contacts,
}: {
  label: string;
  value: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  contacts: Contact[];
}) {
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);

  const addDraft = (raw: string) => {
    const items = parseAddrs(raw);
    if (items.length === 0) return;
    const merged = [...value];
    for (const it of items) if (!merged.includes(it)) merged.push(it);
    onChange(merged);
    setDraft("");
  };

  const commit = () => {
    if (draft.trim()) addDraft(draft);
  };

  const remove = (addr: string) => onChange(value.filter((a) => a !== addr));

  const q = draft.trim().toLowerCase();
  const suggestions =
    focused && q.length > 0
      ? contacts
          .filter(
            (c) =>
              !value.includes(c.email) &&
              (c.email.toLowerCase().includes(q) || (c.name || "").toLowerCase().includes(q)),
          )
          .slice(0, 6)
      : [];

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] px-2.5 py-1.5 min-h-[40px]">
        <span className="text-[11px] font-medium text-[var(--text-muted)] mr-0.5">{label}</span>
        {value.map((addr) => (
          <span
            key={addr}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--sand)] text-[var(--espresso)] pl-2 pr-1 py-0.5 text-[11px] max-w-[240px]"
          >
            <span className="truncate">{addr}</span>
            <button
              type="button"
              onClick={() => remove(addr)}
              aria-label={`Remove ${addr}`}
              className="rounded-full p-0.5 hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
            >
              <X className="w-2.5 h-2.5" />
            </button>
          </span>
        ))}
        <input
          value={draft}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => {
            const v = e.target.value;
            if (/[,;]/.test(v)) addDraft(v);
            else setDraft(v);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            commit();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Tab" || e.key === "," || e.key === ";") {
              if (draft.trim()) {
                e.preventDefault();
                if (suggestions.length > 0 && e.key === "Enter") {
                  const s = suggestions[0];
                  addDraft(s.email);
                } else {
                  addDraft(draft);
                }
              }
            } else if (e.key === "Backspace" && !draft && value.length > 0) {
              remove(value[value.length - 1]);
            } else if (e.key === "Escape") {
              setDraft("");
            }
          }}
          placeholder={value.length === 0 ? placeholder : ""}
          className="flex-1 min-w-[140px] bg-transparent text-xs outline-none focus:outline-none focus-visible:outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
        />
        {value.length > 1 && (
          <span className="ml-auto text-[10px] font-medium text-[var(--text-muted)] bg-[var(--bg-hover)] rounded-full px-1.5 py-0.5">
            {value.length}
          </span>
        )}
      </div>

      {suggestions.length > 0 && (
        <div className="absolute left-0 right-0 top-full mt-1 z-50 glass-float rounded-xl p-1 shadow-xl max-h-52 overflow-y-auto">
          {suggestions.map((c) => (
            <button
              key={c.email}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                addDraft(c.email);
              }}
              className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-[var(--bg-hover)]"
            >
              <span className="w-6 h-6 rounded-full bg-[var(--latte)] text-[var(--espresso)] text-[9.5px] font-semibold flex items-center justify-center shrink-0">
                {initialsOf(c.name || c.email)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[11px] font-medium text-[var(--espresso)] truncate">
                  {c.name || c.email}
                </span>
                <span className="block text-[10px] text-[var(--text-muted)] truncate">
                  {c.email}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ComposeModal() {
  const {
    compose,
    activeAccountId,
    closeCompose,
    loadAccountData,
    createScheduled,
    signature,
    integrations,
    runIntegrationAction,
  } = useMailStore(
    useShallow((s) => ({
      compose: s.compose,
      activeAccountId: s.activeAccountId,
      closeCompose: s.closeCompose,
      loadAccountData: s.loadAccountData,
      createScheduled: s.createScheduled,
      signature: s.signature,
      integrations: s.integrations,
      runIntegrationAction: s.runIntegrationAction,
    })),
  );
  const composeLayer = useModalLayer("compose", compose.open);

  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState("");
  const [bodyHtml, setBodyHtml] = useState("<div><br></div>");
  const [quotedText, setQuotedText] = useState("");
  const [quotedHtml, setQuotedHtml] = useState("");
  const [showQuote, setShowQuote] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleAt, setScheduleAt] = useState("");
  const [sending, setSending] = useState(false);
  const [zoomBusy, setZoomBusy] = useState(false);
  const [attachments, setAttachments] = useState<ComposeAttachment[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const subjectRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [templates, setTemplates] = useState<Template[]>(loadTemplates);
  const [showTemplates, setShowTemplates] = useState(false);
  const templatesLayer = useModalLayer("compose-templates", showTemplates);
  const [newTplLabel, setNewTplLabel] = useState("");
  const [newTplText, setNewTplText] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem(TEMPLATES_KEY, JSON.stringify(templates));
    } catch {
      // ignore storage errors
    }
  }, [templates]);

  // Load contacts for recipient autocomplete.
  useEffect(() => {
    if (!compose.open || !activeAccountId) return;
    tauriMailClient
      .listContacts(activeAccountId)
      .then(setContacts)
      .catch(() => {});
  }, [compose.open, activeAccountId]);

  const addTemplate = () => {
    if (!newTplLabel.trim() || !newTplText.trim()) return;
    setTemplates((prev) => [
      ...prev,
      {
        id:
          typeof crypto !== "undefined" && crypto.randomUUID
            ? crypto.randomUUID()
            : String(Date.now()),
        label: newTplLabel.trim(),
        text: newTplText,
      },
    ]);
    setNewTplLabel("");
    setNewTplText("");
  };

  useEffect(() => {
    if (!compose.open) return;
    setMinimized(false);
    setExpanded(false);
    setAttachments([]);
    setScheduleOpen(false);
    {
      const d = new Date(Date.now() + 60 * 60 * 1000);
      const pad = (n: number) => String(n).padStart(2, "0");
      setScheduleAt(
        `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`,
      );
    }
    const sig = signature.trim()
      ? `<div><br></div><div>${escapeHtml(signature).replace(/\n/g, "<br>")}</div>`
      : "";
    if (compose.replyTo) {
      const m = compose.replyTo;
      setTo(parseAddrs(m.from_addr));
      setCc(compose.replyAll ? m.cc_addrs : []);
      setShowCc(Boolean(compose.replyAll && m.cc_addrs.length > 0));
      setSubject(m.subject.startsWith("Re:") ? m.subject : `Re: ${m.subject}`);
      // Keep the previous message out of the editor; show it in an accordion.
      const seed = `<div><br></div>${sig}`;
      const quote = `On ${new Date(m.date_ts * 1000).toLocaleString()}, ${m.from_addr} wrote:\n${cleanQuotedText(m.body_text)}`;
      setQuotedText(quote);
      setQuotedHtml(
        m.body_html ? m.body_html : `<pre style="white-space:pre-wrap">${escapeHtml(quote)}</pre>`,
      );
      setShowQuote(false);
      setBodyHtml(seed);
      if (editorRef.current) editorRef.current.innerHTML = seed;
    } else if (compose.forward) {
      const m = compose.forward;
      setTo([]);
      setCc([]);
      setShowCc(false);
      setSubject(m.subject.startsWith("Fwd:") ? m.subject : `Fwd: ${m.subject}`);
      const fwd = `--- Forwarded message ---\nFrom: ${m.from_addr}\nSubject: ${m.subject}\n\n${m.body_text}`;
      const seed = `<div><br></div>${sig}<pre style="white-space:pre-wrap;color:var(--text-secondary)">${escapeHtml(fwd)}</pre>`;
      setQuotedText("");
      setQuotedHtml("");
      setShowQuote(false);
      setBodyHtml(seed);
      if (editorRef.current) editorRef.current.innerHTML = seed;
    } else {
      setTo([]);
      setCc([]);
      setShowCc(false);
      setSubject("");
      setQuotedText("");
      setQuotedHtml("");
      setShowQuote(false);
      const seed = `<div><br></div>${sig}`;
      setBodyHtml(seed);
      if (editorRef.current) editorRef.current.innerHTML = seed;
    }
  }, [compose.open, compose.replyTo, compose.replyAll, compose.forward, signature]);

  // Restore editor content when returning from the minimized state (the
  // contentEditable unmounts while minimized).
  const wasMinimized = useRef(false);
  useEffect(() => {
    if (minimized) {
      wasMinimized.current = true;
      return;
    }
    if (!compose.open) return;
    if (wasMinimized.current) {
      wasMinimized.current = false;
      if (editorRef.current) editorRef.current.innerHTML = bodyHtml;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minimized, compose.open]);

  if (!compose.open) return null;

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const next: ComposeAttachment[] = [];
    for (const file of Array.from(files)) {
      if (file.size > 15 * 1024 * 1024) {
        toast.error(`${file.name} is larger than 15 MB`);
        continue;
      }
      const buf = await file.arrayBuffer();
      next.push({
        filename: file.name,
        content_type: file.type || "application/octet-stream",
        data: Array.from(new Uint8Array(buf)),
      });
    }
    if (next.length > 0) setAttachments((prev) => [...prev, ...next]);
    if (fileRef.current) fileRef.current.value = "";
  };

  const exec = (cmd: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(cmd, false, value);
    if (editorRef.current) setBodyHtml(editorRef.current.innerHTML);
  };

  const insertTemplate = (text: string) => {
    const html = escapeHtml(text).replace(/\n/g, "<br>");
    editorRef.current?.focus();
    document.execCommand("insertHTML", false, html);
    if (editorRef.current) setBodyHtml(editorRef.current.innerHTML);
  };

  const getBodyPayload = () => {
    const html = editorRef.current?.innerHTML ?? bodyHtml;
    const text = editorRef.current?.innerText ?? "";
    const quoteHtml = quotedHtml
      ? `<br><br><blockquote class="velox-quote" style="margin:0;padding-left:12px;border-left:2px solid #A47C5B;color:#7A6858">${quotedHtml}</blockquote>`
      : "";
    const quoteText = quotedText ? `\n\n${quotedText}` : "";
    return { body_html: `${html}${quoteHtml}`, body_text: `${text}${quoteText}` };
  };

  const handleSend = async () => {
    if (!activeAccountId) return;
    if (to.length === 0) {
      toast.error("Please enter at least one recipient");
      return;
    }
    setSending(true);
    try {
      const payload = getBodyPayload();
      await tauriMailClient.sendMessage({
        account_id: activeAccountId,
        to_addrs: to,
        cc_addrs: cc,
        subject: subject || "(No Subject)",
        body_text: payload.body_text,
        body_html: payload.body_html,
        in_reply_to: compose.replyTo?.message_id_header ?? null,
        thread_id: compose.replyTo?.thread_id ?? null,
        attachments,
      });
      closeCompose();
      toast.success("Email sent");
      await loadAccountData();
    } catch (err) {
      toast.error(`Send failed: ${err}`);
    } finally {
      setSending(false);
    }
  };

  const zoomConnected = integrations.some((it) => it.id === "zoom" && it.connected);

  const handleInsertZoomLink = async () => {
    if (zoomBusy) return;
    setZoomBusy(true);
    try {
      const result = await runIntegrationAction("zoom", "create_meeting", {
        topic: subject.trim() || "VeloxMail meeting",
      });
      if (!result.url) {
        toast.error("Zoom did not return a join link");
        return;
      }
      const html = `<p>Join Zoom Meeting: <a href="${escapeHtml(result.url)}">${escapeHtml(result.url)}</a></p>`;
      editorRef.current?.focus();
      document.execCommand("insertHTML", false, html);
      if (editorRef.current) setBodyHtml(editorRef.current.innerHTML);
      toast.success("Zoom link inserted");
    } catch (err) {
      toast.error(`Could not create Zoom meeting: ${err}`);
    } finally {
      setZoomBusy(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!activeAccountId) return;
    try {
      const payload = getBodyPayload();
      await tauriMailClient.saveDraft({
        account_id: activeAccountId,
        to_addrs: to,
        cc_addrs: cc,
        subject: subject || "(Draft)",
        body_text: payload.body_text,
        body_html: payload.body_html,
        attachments,
      });
      closeCompose();
      await loadAccountData();
    } catch (err) {
      toast.error(`Draft save failed: ${err}`);
    }
  };

  const handleSchedule = async () => {
    if (!activeAccountId) return;
    if (to.length === 0) {
      toast.error("Please enter at least one recipient");
      return;
    }
    const ts = Math.floor(new Date(scheduleAt).getTime() / 1000);
    if (!ts || Number.isNaN(ts)) {
      toast.error("Please choose a send date & time");
      return;
    }
    if (ts <= Math.floor(Date.now() / 1000)) {
      toast.error("Scheduled time must be in the future");
      return;
    }
    const payload = getBodyPayload();
    await createScheduled({
      account_id: activeAccountId,
      to_addrs: to,
      cc_addrs: cc,
      subject: subject || "(No Subject)",
      body_text: payload.body_text,
      body_html: payload.body_html,
      in_reply_to: compose.replyTo?.message_id_header ?? null,
      thread_id: compose.replyTo?.thread_id ?? null,
      send_at: ts,
      attachments,
    });
    toast.success("Email scheduled");
    closeCompose();
  };

  if (minimized) {
    return (
      <div
        style={{ zIndex: composeLayer.zIndex + 1 }}
        onPointerDownCapture={composeLayer.raise}
        className="fixed bottom-4 right-5 glass-float rounded-xl pl-2.5 pr-1.5 py-2 flex items-center gap-3"
      >
        <span className="w-8 h-8 rounded-full bg-[var(--espresso)] text-[var(--accent-fg)] flex items-center justify-center shrink-0">
          <Mail className="w-4 h-4" />
        </span>
        <div className="min-w-0">
          <div className="text-[11.5px] font-semibold text-[var(--espresso)] truncate max-w-[240px]">
            {subject || "New message"}
          </div>
          <div className="text-[10px] text-[var(--text-muted)]">
            {to.length > 0
              ? `${to.length} recipient${to.length > 1 ? "s" : ""}`
              : "No recipients yet"}
            {attachments.length > 0
              ? ` · ${attachments.length} file${attachments.length > 1 ? "s" : ""}`
              : ""}
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <Tooltip label="Expand" side="top">
            <button
              onClick={() => setMinimized(false)}
              aria-label="Expand composer"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          <Tooltip label="Close" side="top">
            <button
              onClick={closeCompose}
              aria-label="Close composer"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        </div>
      </div>
    );
  }

  return (
    <>
      <div
        aria-hidden="true"
        style={{ zIndex: composeLayer.zIndex }}
        className="fixed inset-0 bg-black/20 backdrop-blur-sm pointer-events-none"
      />
      <div
        style={{ zIndex: composeLayer.zIndex + 1 }}
        onPointerDownCapture={composeLayer.raise}
        className={`fixed bottom-5 right-5 glass-float rounded-2xl flex flex-col overflow-hidden shadow-2xl transition-all ${
          expanded ? "w-[860px] max-w-[95vw] h-[82vh]" : "w-[560px] max-w-[94vw]"
        }`}
      >
        <div className="px-4 py-3 border-b border-[var(--border-ring)] flex items-center justify-between bg-[var(--bg-surface-strong)]/40">
          <span className="text-xs font-semibold text-[var(--espresso)]">
            {compose.replyTo ? "Reply" : compose.forward ? "Forward" : "New Message"}
          </span>
          <div className="flex items-center gap-1">
            <Tooltip label={expanded ? "Restore" : "Expand"} side="top">
              <button
                onClick={() => setExpanded((v) => !v)}
                aria-label={expanded ? "Restore composer" : "Expand composer"}
                className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                {expanded ? <Shrink className="w-3.5 h-3.5" /> : <Expand className="w-3.5 h-3.5" />}
              </button>
            </Tooltip>
            <Tooltip label="Minimize" side="top">
              <button
                onClick={() => setMinimized(true)}
                aria-label="Minimize composer"
                className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <Minimize2 className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <Tooltip label="Close" side="top">
              <button
                onClick={closeCompose}
                aria-label="Close composer"
                className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="p-4 flex flex-col gap-2 flex-1 min-h-0">
          <div className="flex items-start gap-2">
            <div className="flex-1">
              <RecipientChips
                label="To"
                value={to}
                onChange={setTo}
                placeholder="name@example.com"
                contacts={contacts}
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setShowCc((v) => !v);
                if (!showCc) subjectRef.current?.focus();
              }}
              className={`mt-1 px-2 py-1 rounded-lg text-[11px] transition-colors ${
                showCc
                  ? "bg-[var(--bg-selected)] text-[var(--espresso)]"
                  : "text-[var(--mocha)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              Cc
            </button>
          </div>

          {showCc && (
            <RecipientChips
              label="Cc"
              value={cc}
              onChange={setCc}
              placeholder="cc@example.com"
              contacts={contacts}
            />
          )}

          <input
            ref={subjectRef}
            value={subject}
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject"
            className="w-full rounded-xl bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] px-3 py-2 text-xs font-medium outline-none focus:outline-none focus-visible:outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />

          <div className="flex items-center gap-1.5 pt-0.5 flex-wrap">
            <span className="text-[11px] text-[var(--text-muted)] flex items-center gap-1">
              <Sparkles className="w-3 h-3" /> Templates:
            </span>
            {templates.length === 0 && (
              <span className="text-[11px] text-[var(--text-muted)] italic">No templates yet</span>
            )}
            {templates.map((t) => (
              <button
                key={t.id}
                onClick={() => insertTemplate(t.text)}
                className="px-2 py-0.5 rounded-lg text-[11px] bg-[var(--sand)] text-[var(--espresso)] hover:opacity-90"
              >
                {t.label}
              </button>
            ))}
            <Tooltip label="Manage templates" side="top">
              <button
                onClick={() => setShowTemplates(true)}
                aria-label="Manage templates"
                className="p-1 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <Settings2 className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          </div>

          <div className="flex flex-col flex-1 min-h-0 rounded-xl bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] overflow-hidden">
            <div className="flex items-center gap-0.5 px-2 py-1 border-b border-[var(--border-ring)] text-[var(--text-secondary)]">
              {[
                { cmd: "bold", icon: <Bold className="w-3.5 h-3.5" />, label: "Bold" },
                { cmd: "italic", icon: <Italic className="w-3.5 h-3.5" />, label: "Italic" },
                {
                  cmd: "underline",
                  icon: <Underline className="w-3.5 h-3.5" />,
                  label: "Underline",
                },
                {
                  cmd: "insertUnorderedList",
                  icon: <List className="w-3.5 h-3.5" />,
                  label: "Bulleted list",
                },
                {
                  cmd: "insertOrderedList",
                  icon: <ListOrdered className="w-3.5 h-3.5" />,
                  label: "Numbered list",
                },
              ].map((b) => (
                <Tooltip key={b.cmd} label={b.label} side="top">
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      exec(b.cmd);
                    }}
                    aria-label={b.label}
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)]"
                  >
                    {b.icon}
                  </button>
                </Tooltip>
              ))}
              <Tooltip label="Insert link" side="top">
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    const url = window.prompt("Link URL");
                    if (url) exec("createLink", url);
                  }}
                  aria-label="Insert link"
                  className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)]"
                >
                  <Link2 className="w-3.5 h-3.5" />
                </button>
              </Tooltip>
              <Tooltip label="Clear formatting" side="top">
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    exec("removeFormat");
                  }}
                  aria-label="Clear formatting"
                  className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)]"
                >
                  <Eraser className="w-3.5 h-3.5" />
                </button>
              </Tooltip>
            </div>
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
              onInput={() => {
                if (editorRef.current) setBodyHtml(editorRef.current.innerHTML);
              }}
              data-placeholder="Write your message..."
              className="rich-editor flex-1 min-h-[140px] overflow-y-auto px-3 py-2.5 text-xs text-[var(--text-primary)] outline-none leading-relaxed"
            />
          </div>

          {quotedText && (
            <div className="rounded-xl border border-[var(--border-ring)] bg-[var(--bg-surface-strong)]/50 overflow-hidden shrink-0">
              <button
                type="button"
                onClick={() => setShowQuote((v) => !v)}
                className="w-full flex items-center justify-between px-3 py-2.5 hover:bg-[var(--bg-hover)] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center shrink-0">
                    <Quote className="w-3 h-3" />
                  </span>
                  <span className="text-[11.5px] font-medium text-[var(--espresso)]">
                    Previous message
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)]">
                    {quotedText.split("\n").filter((l) => l.trim()).length} lines
                  </span>
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[var(--text-muted)] transition-transform ${
                    showQuote ? "" : "-rotate-90"
                  }`}
                />
              </button>
              {showQuote && (
                <div className="px-3.5 py-3 border-t border-[var(--border-ring)] text-[11.5px] text-[var(--text-secondary)] whitespace-pre-wrap break-words max-h-48 overflow-y-auto leading-relaxed bg-[var(--bg-surface)]/40">
                  {quotedText}
                </div>
              )}
            </div>
          )}

          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {attachments.map((a, i) => (
                <span
                  key={`${a.filename}-${i}`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--sand)] text-[var(--espresso)] pl-2 pr-1 py-1 text-[10.5px] max-w-[220px]"
                >
                  <Paperclip className="w-3 h-3 shrink-0" />
                  <span className="truncate">{a.filename}</span>
                  <span className="text-[var(--text-muted)] shrink-0">
                    {formatBytes(a.data.length)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                    aria-label={`Remove ${a.filename}`}
                    className="rounded p-0.5 hover:bg-[var(--bg-hover)]"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-[var(--border-ring)] flex items-center justify-between bg-[var(--bg-surface-strong)]/30">
          <div className="flex items-center gap-1.5">
            <input
              ref={fileRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
            />
            <Tooltip label="Attach files" side="top">
              <button
                onClick={() => fileRef.current?.click()}
                className="px-3 py-1.5 rounded-xl text-xs font-medium border border-[var(--border-ring)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] flex items-center gap-1.5"
              >
                <Paperclip className="w-3.5 h-3.5" /> Attach
              </button>
            </Tooltip>
            <button
              onClick={handleSaveDraft}
              className="px-3 py-1.5 rounded-xl text-xs font-medium border border-[var(--border-ring)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> Save Draft
            </button>
            {zoomConnected && (
              <button
                onClick={() => void handleInsertZoomLink()}
                disabled={zoomBusy}
                className="px-3 py-1.5 rounded-xl text-xs font-medium border border-[var(--border-ring)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] flex items-center gap-1.5 disabled:opacity-50"
              >
                {zoomBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <BrandIcon id="zoom" size={14} />
                )}
                Zoom link
              </button>
            )}
          </div>
          <div className="relative flex items-center gap-1.5">
            {scheduleOpen && (
              <div className="absolute bottom-full right-0 mb-2 w-64 glass-float rounded-xl p-3 shadow-xl z-50 flex flex-col gap-2">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Schedule send
                </div>
                <div className="relative flex items-center">
                  <CalendarClock className="absolute left-2.5 w-3.5 h-3.5 text-[var(--text-muted)] pointer-events-none" />
                  <input
                    type="datetime-local"
                    value={scheduleAt}
                    onChange={(e) => setScheduleAt(e.target.value)}
                    className="w-full rounded-xl pl-8 pr-2.5 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] outline-none focus:outline-none"
                  />
                </div>
                <div className="flex justify-end gap-1.5">
                  <button
                    onClick={() => setScheduleOpen(false)}
                    className="px-2.5 py-1 rounded-lg text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSchedule}
                    className="px-3 py-1 rounded-lg text-[11px] font-medium bg-[var(--espresso)] text-[var(--accent-fg)] flex items-center gap-1"
                  >
                    <CalendarClock className="w-3 h-3" /> Schedule
                  </button>
                </div>
              </div>
            )}
            <button
              onClick={() => setScheduleOpen((v) => !v)}
              className="px-3 py-1.5 rounded-xl text-xs font-medium border border-[var(--border-ring)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] flex items-center gap-1.5"
            >
              <CalendarClock className="w-3.5 h-3.5" /> Schedule
            </button>
            <button
              disabled={sending}
              onClick={handleSend}
              className="px-4 py-1.5 rounded-xl text-xs font-medium bg-[var(--espresso)] text-[var(--accent-fg)] flex items-center gap-1.5 hover:opacity-95 disabled:opacity-40 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" /> {sending ? "Sending..." : "Send"}
            </button>
          </div>
        </div>
      </div>

      {showTemplates &&
        createPortal(
          <div
            style={{ zIndex: templatesLayer.zIndex }}
            onPointerDownCapture={templatesLayer.raise}
            className="fixed inset-0 bg-black/35 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setShowTemplates(false)}
          >
            <div
              className="glass-float w-[440px] max-w-[94vw] max-h-[80vh] rounded-2xl flex flex-col overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 border-b border-[var(--border-ring)] flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--espresso)]">
                  <LayoutTemplate className="w-4 h-4" /> Templates
                </div>
                <Tooltip label="Close" side="top">
                  <button
                    onClick={() => setShowTemplates(false)}
                    aria-label="Close templates"
                    className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </Tooltip>
              </div>

              <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
                {templates.length === 0 && (
                  <p className="text-[11.5px] text-[var(--text-muted)]">No templates yet.</p>
                )}
                {templates.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-xl p-2.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex items-start gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[11.5px] font-semibold text-[var(--espresso)]">
                        {t.label}
                      </div>
                      <div className="text-[10.5px] text-[var(--text-secondary)] whitespace-pre-wrap break-words line-clamp-2">
                        {t.text}
                      </div>
                    </div>
                    <Tooltip label="Insert template" side="top">
                      <button
                        onClick={() => {
                          insertTemplate(t.text);
                          setShowTemplates(false);
                        }}
                        aria-label="Insert template"
                        className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] shrink-0"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                    </Tooltip>
                    <Tooltip label="Delete template" side="top">
                      <button
                        onClick={() => setTemplates((prev) => prev.filter((x) => x.id !== t.id))}
                        aria-label="Delete template"
                        className="p-1.5 rounded-lg text-[var(--danger)] hover:bg-[var(--bg-hover)] shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </Tooltip>
                  </div>
                ))}
              </div>

              <div className="p-3 border-t border-[var(--border-ring)] bg-[var(--bg-surface-strong)]/40 flex flex-col gap-2">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  New template
                </div>
                <input
                  value={newTplLabel}
                  onChange={(e) => setNewTplLabel(e.target.value)}
                  placeholder="Template name"
                  className="rounded-xl px-3 py-1.5 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:outline-none focus-visible:outline-none"
                />
                <textarea
                  rows={3}
                  value={newTplText}
                  onChange={(e) => setNewTplText(e.target.value)}
                  placeholder="Template body..."
                  className="rounded-xl px-3 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] resize-none outline-none focus:outline-none focus-visible:outline-none"
                />
                <div className="flex items-center justify-between">
                  <button
                    onClick={() => {
                      const text = editorRef.current?.innerText ?? "";
                      if (text.trim()) setNewTplText(text);
                    }}
                    className="text-[11px] text-[var(--mocha)] hover:underline"
                  >
                    Use current message
                  </button>
                  <button
                    onClick={addTemplate}
                    disabled={!newTplLabel.trim() || !newTplText.trim()}
                    className="px-3 py-1.5 rounded-xl text-xs font-medium bg-[var(--espresso)] text-[var(--accent-fg)] flex items-center gap-1.5 hover:opacity-95 disabled:opacity-40"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add template
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
