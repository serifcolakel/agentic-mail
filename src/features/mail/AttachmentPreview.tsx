import { Download, FileText, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Tooltip } from "../../components/Tooltip";
import { useModalLayer } from "../../lib/modalLayer";
import { tauriMailClient } from "../../providers/TauriMailClient";
import type { AttachmentMeta } from "../../types";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AttachmentPreview({
  attachment,
  onClose,
}: {
  attachment: AttachmentMeta;
  onClose: () => void;
}) {
  const { zIndex, raise } = useModalLayer(`attachment-${attachment.id}`, true);
  const [url, setUrl] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const ct = (attachment.content_type || "").toLowerCase();
  const isImage = ct.startsWith("image/");
  const isPdf = ct === "application/pdf" || /\.pdf$/i.test(attachment.filename);
  const isText =
    ct.startsWith("text/") ||
    /(json|xml|csv|javascript|yaml|x-sh)/i.test(ct) ||
    /\.(txt|csv|md|json|xml|log|ya?ml)$/i.test(attachment.filename);

  useEffect(() => {
    let cancelled = false;
    let objUrl: string | null = null;

    tauriMailClient
      .getAttachment(attachment.id)
      .then(async (a) => {
        if (cancelled) return;
        const bytes = new Uint8Array(a.data);
        const blob = new Blob([bytes], {
          type: a.content_type || "application/octet-stream",
        });
        objUrl = URL.createObjectURL(blob);
        if (isText) {
          try {
            const t = await blob.text();
            if (!cancelled) setText(t.slice(0, 200_000));
          } catch {
            // ignore
          }
        }
        if (!cancelled) {
          setUrl(objUrl);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(String(err));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachment.id]);

  const handleDownload = () => {
    tauriMailClient
      .saveAttachment(attachment.id)
      .then((path) => toast.success(`Saved to ${path}`))
      .catch((err) => toast.error(`Download failed: ${err}`));
  };

  return createPortal(
    <div
      style={{ zIndex }}
      onPointerDownCapture={raise}
      className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="glass-modal w-[860px] max-w-[95vw] h-[82vh] rounded-2xl flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[var(--border-ring)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--espresso)] truncate">
                {attachment.filename}
              </div>
              <div className="text-[10.5px] text-[var(--text-muted)]">
                {attachment.content_type || "file"} · {formatBytes(attachment.size_bytes)}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={handleDownload}
              className="px-3 py-1.5 rounded-xl text-[11px] font-medium bg-[var(--espresso)] text-[var(--accent-fg)] flex items-center gap-1.5 hover:opacity-95"
            >
              <Download className="w-3.5 h-3.5" /> Download
            </button>
            <Tooltip label="Close" side="top">
              <button
                onClick={onClose}
                aria-label="Close preview"
                className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <X className="w-4 h-4" />
              </button>
            </Tooltip>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 bg-[var(--bg-surface)]/40">
          {loading ? (
            <div className="h-full flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading preview…
            </div>
          ) : error ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 text-[var(--text-secondary)]">
              <FileText className="w-8 h-8 mb-2 opacity-40" />
              <p className="text-xs font-medium text-[var(--espresso)]">Preview unavailable</p>
              <p className="text-[11px] text-[var(--text-muted)] mt-1 max-w-xs break-words">
                {error}
              </p>
            </div>
          ) : isImage && url ? (
            <div className="h-full flex items-center justify-center p-4 overflow-auto">
              <img
                src={url}
                alt={attachment.filename}
                className="max-h-full max-w-full object-contain rounded-lg shadow-sm"
              />
            </div>
          ) : isPdf && url ? (
            <iframe src={url} title={attachment.filename} className="w-full h-full" />
          ) : isText && text !== null ? (
            <pre className="h-full overflow-auto p-4 text-xs leading-relaxed whitespace-pre-wrap break-words text-[var(--text-primary)]">
              {text}
            </pre>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 text-[var(--text-secondary)]">
              <FileText className="w-10 h-10 mb-2 opacity-40" />
              <p className="text-xs font-medium text-[var(--espresso)]">No preview available</p>
              <p className="text-[11px] text-[var(--text-muted)] mt-1">
                {attachment.filename} · {formatBytes(attachment.size_bytes)}
              </p>
              <button
                onClick={handleDownload}
                className="mt-4 px-3.5 py-1.5 rounded-xl text-[11px] font-medium bg-[var(--espresso)] text-[var(--accent-fg)] flex items-center gap-1.5 hover:opacity-95"
              >
                <Download className="w-3.5 h-3.5" /> Download file
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
