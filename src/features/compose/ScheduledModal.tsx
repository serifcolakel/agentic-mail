import { CalendarClock, Check, Clock, Paperclip, Pencil, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { Tooltip } from "../../components/Tooltip";
import { useModalLayer } from "../../lib/modalLayer";
import { tauriMailClient } from "../../providers/TauriMailClient";
import { useMailStore } from "../../store/useMailStore";
import type { ComposeAttachment, ScheduledMessage } from "../../types";

function toLocalInput(ts: number): string {
  const d = new Date(ts * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatWhen(ts: number): string {
  return new Date(ts * 1000).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ScheduledModal() {
  const {
    scheduledModalOpen,
    scheduledMessages,
    closeScheduled,
    deleteScheduled,
    updateScheduled,
  } = useMailStore(
    useShallow((s) => ({
      scheduledModalOpen: s.scheduledModalOpen,
      scheduledMessages: s.scheduledMessages,
      closeScheduled: s.closeScheduled,
      deleteScheduled: s.deleteScheduled,
      updateScheduled: s.updateScheduled,
    })),
  );
  const { zIndex, raise } = useModalLayer("scheduled", scheduledModalOpen);

  const [editing, setEditing] = useState<ScheduledMessage | null>(null);
  const [toText, setToText] = useState("");
  const [ccText, setCcText] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sendAt, setSendAt] = useState("");
  const [editAttachments, setEditAttachments] = useState<ComposeAttachment[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!scheduledModalOpen) return null;

  const startEdit = async (m: ScheduledMessage) => {
    setEditing(m);
    setToText(m.to_addrs.join(", "));
    setCcText(m.cc_addrs.join(", "));
    setSubject(m.subject);
    setBody(m.body_text);
    setSendAt(toLocalInput(m.send_at));
    setEditAttachments([]);
    try {
      const atts = await tauriMailClient.getScheduledAttachments(m.id);
      setEditAttachments((prev) => {
        // Don't clobber files the user already added while this was loading.
        if (prev.length === 0) return atts;
        const seen = new Set(prev.map((a) => `${a.filename}:${a.data.length}`));
        return [...atts.filter((a) => !seen.has(`${a.filename}:${a.data.length}`)), ...prev];
      });
    } catch {
      // keep whatever is in state
    }
  };

  const addFiles = async (files: FileList | null) => {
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
    if (next.length > 0) setEditAttachments((prev) => [...prev, ...next]);
    if (fileRef.current) fileRef.current.value = "";
  };

  const saveEdit = async () => {
    if (!editing) return;
    const ts = Math.floor(new Date(sendAt).getTime() / 1000);
    if (!ts || Number.isNaN(ts)) return;
    await updateScheduled({
      id: editing.id,
      to_addrs: toText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      cc_addrs: ccText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      subject: subject || "(No Subject)",
      body_text: body,
      body_html: editing.body_html,
      in_reply_to: editing.in_reply_to,
      thread_id: editing.thread_id,
      send_at: ts,
      attachments: editAttachments,
    });
    setEditing(null);
  };

  return (
    <div
      style={{ zIndex }}
      onPointerDownCapture={raise}
      className="fixed inset-0 bg-black/35 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={closeScheduled}
    >
      <div
        className="glass-modal w-[560px] max-w-[95vw] max-h-[82vh] rounded-2xl flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[var(--border-ring)] flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--espresso)]">
            <CalendarClock className="w-4 h-4" /> Scheduled mail
          </div>
          <Tooltip label="Close" side="top">
            <button
              onClick={closeScheduled}
              aria-label="Close scheduled"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="w-4 h-4" />
            </button>
          </Tooltip>
        </div>

        <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
          {scheduledMessages.length === 0 && (
            <div className="flex flex-col items-center justify-center py-12 text-center text-[var(--text-secondary)]">
              <Clock className="w-8 h-8 mb-2 opacity-40" />
              <p className="text-xs font-medium text-[var(--espresso)]">No scheduled mail</p>
              <p className="text-[11px] text-[var(--text-muted)] mt-1">
                Compose a message and use “Schedule” to send it later.
              </p>
            </div>
          )}

          {scheduledMessages.map((m) => (
            <div
              key={m.id}
              className="rounded-xl p-3 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)]"
            >
              {editing?.id === m.id ? (
                <div className="flex flex-col gap-2">
                  <input
                    value={toText}
                    onChange={(e) => setToText(e.target.value)}
                    placeholder="To (comma separated)"
                    className="rounded-lg px-2.5 py-1.5 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)]"
                  />
                  <input
                    value={ccText}
                    onChange={(e) => setCcText(e.target.value)}
                    placeholder="Cc (comma separated)"
                    className="rounded-lg px-2.5 py-1.5 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)]"
                  />
                  <input
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Subject"
                    className="rounded-lg px-2.5 py-1.5 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)]"
                  />
                  <textarea
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    rows={5}
                    className="rounded-lg px-2.5 py-1.5 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] resize-none"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      ref={fileRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => addFiles(e.target.files)}
                    />
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className="px-2.5 py-1 rounded-lg text-[11px] border border-[var(--border-ring)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] flex items-center gap-1"
                    >
                      <Paperclip className="w-3 h-3" /> Attach
                    </button>
                    {editAttachments.map((a, i) => (
                      <span
                        key={`${a.filename}-${i}`}
                        className="inline-flex items-center gap-1 rounded-lg bg-[var(--sand)] text-[var(--espresso)] pl-2 pr-1 py-0.5 text-[10.5px] max-w-[200px]"
                      >
                        <span className="truncate">{a.filename}</span>
                        <span className="text-[var(--text-muted)] shrink-0">
                          {formatBytes(a.data.length)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditAttachments((prev) => prev.filter((_, idx) => idx !== i))
                          }
                          aria-label={`Remove ${a.filename}`}
                          className="rounded p-0.5 hover:bg-[var(--bg-hover)]"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="relative flex items-center flex-1 max-w-[240px]">
                      <CalendarClock className="absolute left-2.5 w-3.5 h-3.5 text-[var(--text-muted)] pointer-events-none" />
                      <input
                        type="datetime-local"
                        value={sendAt}
                        onChange={(e) => setSendAt(e.target.value)}
                        className="w-full rounded-xl pl-8 pr-2.5 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] outline-none focus:outline-none"
                      />
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => setEditing(null)}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] flex items-center gap-1"
                      >
                        <X className="w-3 h-3" /> Cancel
                      </button>
                      <button
                        onClick={saveEdit}
                        className="px-3 py-1.5 rounded-lg text-[11px] font-medium bg-[var(--espresso)] text-[var(--accent-fg)] flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" /> Save
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--espresso)] truncate">
                      {m.subject || "(No Subject)"}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                      To: {m.to_addrs.join(", ") || "—"}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[10.5px] text-[var(--text-muted)]">
                      <span className="flex items-center gap-1">
                        <CalendarClock className="w-3 h-3" /> {formatWhen(m.send_at)}
                      </span>
                      {m.attachments.length > 0 && (
                        <span className="flex items-center gap-1">
                          <Paperclip className="w-3 h-3" /> {m.attachments.length} (
                          {formatBytes(m.attachments.reduce((sum, a) => sum + a.size_bytes, 0))})
                        </span>
                      )}
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-medium ${
                          m.status === "failed"
                            ? "bg-[var(--danger)]/15 text-[var(--danger)]"
                            : "bg-[var(--bg-selected)] text-[var(--espresso)]"
                        }`}
                      >
                        {m.status}
                      </span>
                    </div>
                    {m.status === "failed" && m.error && (
                      <div className="text-[10px] text-[var(--danger)] mt-1 truncate">
                        {m.error}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Tooltip label="Edit" side="top">
                      <button
                        onClick={() => startEdit(m)}
                        aria-label="Edit scheduled"
                        className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </Tooltip>
                    <Tooltip label="Delete" side="top">
                      <button
                        onClick={() => {
                          if (window.confirm("Delete this scheduled email?")) deleteScheduled(m.id);
                        }}
                        aria-label="Delete scheduled"
                        className="p-1.5 rounded-lg text-[var(--danger)] hover:bg-[var(--bg-hover)]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </Tooltip>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
