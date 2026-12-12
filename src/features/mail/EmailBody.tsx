import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, ExternalLink, ImageOff, Images, Link2, ShieldAlert, X } from "lucide-react";
import { toast } from "sonner";
import { tauriMailClient } from "../../providers/TauriMailClient";
import { useMailStore } from "../../store/useMailStore";

const BLOCKED_PIXEL =
    "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const SHARED_STYLE =
    "img[data-velox-blocked]{background:repeating-linear-gradient(45deg,#efe7dd,#efe7dd 6px,#e6dccf 6px,#e6dccf 12px);min-width:16px;min-height:16px}a{cursor:pointer}" +
    "body{padding:20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;line-height:1.55;word-break:break-word;overflow-wrap:anywhere}" +
    "img{max-width:100%!important;height:auto}table{max-width:100%!important}pre{white-space:pre-wrap;word-break:break-word}" +
    "details.velox-quoted-history{margin-top:16px;border:1px solid rgba(120,120,120,.18);border-radius:14px;background:rgba(120,120,120,.06);overflow:hidden}" +
    "details.velox-quoted-history>summary{cursor:pointer;list-style:none;outline:none;user-select:none;display:flex;align-items:center;gap:8px;padding:11px 14px;font-size:12px;font-weight:600;color:#6b6b6b;transition:background .15s ease}" +
    "details.velox-quoted-history>summary:hover{background:rgba(120,120,120,.08)}" +
    "details.velox-quoted-history>summary::-webkit-details-marker{display:none}" +
    "details.velox-quoted-history>summary::before{content:'';flex:none;width:0;height:0;border-left:5px solid #9a9a9a;border-top:4px solid transparent;border-bottom:4px solid transparent;transition:transform .18s ease}" +
    "details.velox-quoted-history[open]>summary::before{transform:rotate(90deg)}" +
    "details.velox-quoted-history[open]>summary{border-bottom:1px solid rgba(120,120,120,.16)}" +
    ".velox-quoted-body{padding:12px 14px;color:#6b6b6b;font-size:13px;line-height:1.55;background:rgba(120,120,120,.04)}" +
    ".velox-quoted-body blockquote{margin:0;padding-left:12px;border-left:2px solid rgba(120,120,120,.25);color:inherit}" +
    ".velox-quoted-body *{max-width:100%}";

function buildBaseStyle(dark: boolean): string {
    if (dark) {
        // Invert the whole email to a dark canvas; double-invert media back so
        // photos/logos keep their real colors. This keeps arbitrary email text
        // readable regardless of the colors it hardcodes.
        return (
            "<style>" +
            "html{background:#ffffff !important;filter:invert(1) hue-rotate(180deg)}" +
            "body{background:#ffffff}" +
            "img,video,picture,svg,canvas{filter:invert(1) hue-rotate(180deg)}" +
            SHARED_STYLE +
            "</style>"
        );
    }
    return (
        "<style>" +
        "html,body{background:#ffffff !important;margin:0;color:#2d2219}" +
        "a{color:#A47C5B}" +
        SHARED_STYLE +
        "</style>"
    );
}

// Injected script: intercept link clicks and asks the app to confirm them.
const LINK_INTERCEPTOR =
    "<script>(function(){try{var h=function(e){" +
    "var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(!a)return;" +
    "var href=a.getAttribute('href')||'';if(!href||href.charAt(0)==='#')return;" +
    "e.preventDefault();try{parent.postMessage({__velox:'link',href:href},'*');}catch(_){}};" +
    "document.addEventListener('click',h,true);" +
    "document.addEventListener('submit',function(e){e.preventDefault();},true);" +
    "}catch(_){}})();</script>";

function detectExternal(html: string): boolean {
    return (
        /(?:src|srcset|background)\s*=\s*["']?\s*(?:https?:)?\/\//i.test(html) ||
        /url\(\s*['"]?\s*(?:https?:)?\/\//i.test(html) ||
        /<link\b[^>]*href\s*=\s*["']?(?:https?:)?\/\//i.test(html)
    );
}

/** Removes remote resource loads (images, CSS, embeds) while keeping layout. */
function blockExternal(html: string): string {
    let out = html;

    out = out.replace(/<img\b[^>]*>/gi, (tag) => {
        const isRemote =
            /\bsrc\s*=\s*["']?\s*(?:https?:)?\/\//i.test(tag) || /\bsrcset\s*=/i.test(tag);
        if (!isRemote) return tag; // leave inline (cid:/data:) images untouched
        let t = tag.replace(/\ssrcset\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
        if (/\ssrc\s*=/i.test(t)) {
            t = t.replace(/\ssrc\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ` src="${BLOCKED_PIXEL}"`);
        } else {
            t = t.replace(/<img/i, `<img src="${BLOCKED_PIXEL}"`);
        }
        t = t.replace(/<img/i, `<img data-velox-blocked="1"`);
        return t;
    });

    out = out.replace(/url\(\s*(['"]?)(?:https?:)?\/\/[^)]*\)/gi, "none");
    out = out.replace(/<link\b[^>]*rel\s*=\s*["']?stylesheet[^>]*>/gi, "");
    out = out.replace(/<(iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, "");

    return out;
}

/** Strips any active content from the email before we render it. */
function stripActiveContent(html: string): string {
    return html
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
        .replace(/<script\b[^>]*\/?>/gi, "")
        .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, "");
}

/**
 * Collapse quoted reply history into a "Show quoted message" accordion so the
 * reading pane shows only the new content, like a real mail client.
 */
function collapseQuotedHistory(html: string): string {
    try {
        const doc = new DOMParser().parseFromString(html, "text/html");
        const quotes = Array.from(
            doc.body.querySelectorAll<HTMLElement>(
                ".velox-quote, .gmail_quote, .yahoo_quoted, .protonmail_quote, blockquote"
            )
        );
        if (quotes.length === 0) return html;

        const first = quotes[0];
        const parent = first.parentElement;
        if (!parent) return html;

        const details = doc.createElement("details");
        details.className = "velox-quoted-history";

        const bodyWrap = doc.createElement("div");
        bodyWrap.className = "velox-quoted-body";

        let start: ChildNode | null = first;
        const prev = first.previousElementSibling;
        if (
            prev &&
            (prev.matches(".gmail_attr") || /wrote:\s*$/i.test((prev.textContent || "").trim()))
        ) {
            start = prev;
        }

        let node: ChildNode | null = start;
        while (node) {
            const next: ChildNode | null = node.nextSibling;
            bodyWrap.appendChild(node);
            node = next;
        }

        const summary = doc.createElement("summary");
        const lineCount = (bodyWrap.textContent || "")
            .split("\n")
            .filter((l) => l.trim().length > 0).length;
        summary.textContent =
            lineCount > 0 ? `Show quoted message · ${lineCount} lines` : "Show quoted message";
        details.appendChild(summary);
        details.appendChild(bodyWrap);
        parent.appendChild(details);

        // Preserve <head> styles if the message was a full document.
        return /<head[\s>]/i.test(html)
            ? doc.documentElement.outerHTML
            : doc.body.innerHTML;
    } catch {
        return html;
    }
}

function withDocumentShell(html: string, dark: boolean): string {
    const style = buildBaseStyle(dark);
    if (/<head[\s>]/i.test(html)) {
        return html.replace(/<head([^>]*)>/i, (_m, attrs) => `<head${attrs}>${style}`);
    }
    if (/<html[\s>]/i.test(html)) {
        return html.replace(/<html([^>]*)>/i, `<html$1><head>${style}</head>`);
    }
    return `<meta name="viewport" content="width=device-width"><base target="_blank">${style}${html}`;
}

function withLinkInterceptor(html: string): string {
    if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, `${LINK_INTERCEPTOR}</body>`);
    return `${html}${LINK_INTERCEPTOR}`;
}

function normalizeHref(href: string): string | null {
    const t = href.trim();
    if (/^https?:\/\//i.test(t)) return t;
    if (/^mailto:/i.test(t)) return t;
    if (t.startsWith("//")) return `https:${t}`;
    return null; // ignore relative / javascript: / other schemes
}

export function EmailBody({ html, messageId }: { html: string; messageId: string }) {
    const theme = useMailStore((s) => s.theme);
    const isDark = theme === "dark";
    const [allowed, setAllowed] = useState(false);
    const [pendingLink, setPendingLink] = useState<string | null>(null);
    const iframeRef = useRef<HTMLIFrameElement>(null);

    // Reset per-message decisions when switching messages.
    useEffect(() => {
        setAllowed(false);
        setPendingLink(null);
    }, [messageId]);

    const hasExternal = useMemo(() => detectExternal(html), [html]);

    const srcDoc = useMemo(() => {
        let out = stripActiveContent(html);
        if (!allowed) out = blockExternal(out);
        out = collapseQuotedHistory(out);
        return withLinkInterceptor(withDocumentShell(out, isDark));
    }, [html, allowed, isDark]);

    // Listen for link clicks posted from the sandboxed email frame.
    useEffect(() => {
        const onMessage = (e: MessageEvent) => {
            if (!iframeRef.current || e.source !== iframeRef.current.contentWindow) return;
            const data = e.data as { __velox?: string; href?: unknown } | null;
            if (data && data.__velox === "link" && typeof data.href === "string") {
                const url = normalizeHref(data.href);
                if (url) setPendingLink(url);
            }
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, []);

    const openPending = async () => {
        if (!pendingLink) return;
        const url = pendingLink;
        setPendingLink(null);
        try {
            await tauriMailClient.openExternalUrl(url);
        } catch (err) {
            toast.error(`Could not open link: ${err}`);
        }
    };

    const copyPending = async () => {
        if (!pendingLink) return;
        try {
            await navigator.clipboard.writeText(pendingLink);
            toast.success("Link copied");
        } catch {
            toast.error("Could not copy link");
        }
    };

    return (
        <div className="h-full flex flex-col gap-2">
            {hasExternal && (
                <div className="shrink-0 flex items-center justify-between gap-2 rounded-xl px-3 py-2 bg-[var(--sand)]/70 border border-[var(--border-ring)] text-[11px] text-[var(--espresso)]">
                    <span className="flex items-center gap-1.5 min-w-0">
                        {allowed ? (
                            <Images className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">
                            {allowed
                                ? "External content is loaded for this message."
                                : "External images were blocked to protect your privacy."}
                        </span>
                    </span>
                    <button
                        onClick={() => setAllowed((v) => !v)}
                        className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--espresso)] text-[var(--accent-fg)] text-[11px] font-medium hover:opacity-95"
                    >
                        {allowed ? (
                            <>
                                <ImageOff className="w-3 h-3" /> Block again
                            </>
                        ) : (
                            <>
                                <Images className="w-3 h-3" /> Load images
                            </>
                        )}
                    </button>
                </div>
            )}

            <iframe
                ref={iframeRef}
                title="Message content"
                sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
                referrerPolicy="no-referrer"
                srcDoc={srcDoc}
                style={{ backgroundColor: "transparent", colorScheme: "normal" }}
                className="flex-1 w-full rounded-2xl bg-transparent border border-[var(--border-ring)]"
            />

            {pendingLink &&
                createPortal(
                    <div
                        className="fixed inset-0 z-[80] bg-black/35 backdrop-blur-sm flex items-center justify-center p-4"
                        onClick={() => setPendingLink(null)}
                    >
                        <div
                            className="glass-modal w-[440px] max-w-[94vw] rounded-2xl p-5 shadow-2xl"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="flex items-start justify-between gap-3">
                                <div className="flex items-center gap-2.5">
                                    <span className="w-9 h-9 rounded-xl bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center shrink-0">
                                        <Link2 className="w-4 h-4" />
                                    </span>
                                    <div>
                                        <h3 className="text-sm font-semibold text-[var(--espresso)]">
                                            Open external link?
                                        </h3>
                                        <p className="text-[11.5px] text-[var(--text-secondary)] mt-0.5">
                                            This link will open in your default browser.
                                        </p>
                                    </div>
                                </div>
                                <button
                                    onClick={() => setPendingLink(null)}
                                    aria-label="Close"
                                    className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>

                            <div className="mt-4 rounded-xl px-3 py-2.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[11.5px] text-[var(--text-primary)] break-all max-h-28 overflow-y-auto font-mono">
                                {pendingLink}
                            </div>

                            <div className="mt-4 flex items-center justify-end gap-2">
                                <button
                                    onClick={copyPending}
                                    className="px-3 py-1.5 rounded-xl text-xs font-medium border border-[var(--border-ring)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] flex items-center gap-1.5"
                                >
                                    <Copy className="w-3.5 h-3.5" /> Copy
                                </button>
                                <button
                                    onClick={() => setPendingLink(null)}
                                    className="px-3 py-1.5 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={openPending}
                                    className="px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[var(--espresso)] text-[var(--accent-fg)] flex items-center gap-1.5 hover:opacity-95"
                                >
                                    <ExternalLink className="w-3.5 h-3.5" /> Open link
                                </button>
                            </div>
                        </div>
                    </div>,
                    document.body
                )}
        </div>
    );
}
