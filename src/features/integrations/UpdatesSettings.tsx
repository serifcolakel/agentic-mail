import { CheckCircle2, Download, Loader2, RefreshCw, Rocket, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import type { Update } from "@tauri-apps/plugin-updater";
import { toast } from "sonner";
import {
  autoUpdateCheckEnabled,
  checkForUpdate,
  getAppVersion,
  installUpdate,
  setAutoUpdateCheckEnabled,
  type UpdateProgress,
} from "../../lib/updater";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UpdatesSettings() {
  const [currentVersion, setCurrentVersion] = useState("...");
  const [autoCheck, setAutoCheck] = useState(autoUpdateCheckEnabled);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [update, setUpdate] = useState<Update | null>(null);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);

  useEffect(() => {
    void getAppVersion().then(setCurrentVersion);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setChecking(true);
    checkForUpdate()
      .then((next) => {
        if (cancelled) {
          if (next) void next.close().catch(() => {});
          return;
        }
        setUpdate(next);
        setChecked(true);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setChecked(true);
          setError(String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCheck = async () => {
    setChecking(true);
    setError(null);
    try {
      const next = await checkForUpdate();
      if (update && update.rid !== next?.rid) {
        void update.close().catch(() => {});
      }
      setUpdate(next);
      setChecked(true);
      if (!next) toast.success("You're on the latest version");
    } catch (err) {
      setError(String(err));
      toast.error(`Update check failed: ${err}`);
    } finally {
      setChecking(false);
    }
  };

  const handleInstall = async () => {
    if (!update) return;
    setInstalling(true);
    setError(null);
    setProgress({ downloaded: 0, total: null });
    try {
      await installUpdate(update, setProgress);
    } catch (err) {
      setError(String(err));
      setInstalling(false);
      toast.error(`Update failed: ${err}`);
    }
  };

  const toggleAutoCheck = () => {
    const next = !autoCheck;
    setAutoCheck(next);
    setAutoUpdateCheckEnabled(next);
  };

  const totalBytes = progress?.total;
  const percent =
    progress && totalBytes && totalBytes > 0
      ? Math.min(100, Math.round((progress.downloaded / totalBytes) * 100))
      : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl p-4 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Installed version
          </div>
          <div className="text-2xl font-semibold text-[var(--espresso)] mt-1 tracking-tight">
            VeloxMail v{currentVersion}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
            Signed updates are verified before installation.
          </div>
        </div>
        <span className="w-12 h-12 rounded-2xl bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center shrink-0">
          <Rocket className="w-5 h-5" />
        </span>
      </div>

      <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[var(--espresso)]">
              Check automatically at startup
            </div>
            <div className="text-[11.5px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
              Looks for a new release in the background and notifies you when one is ready.
            </div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={autoCheck}
          aria-label="Check for updates automatically"
          onClick={toggleAutoCheck}
          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 ${
            autoCheck ? "bg-[var(--accent)]" : "bg-[var(--border-ring)]"
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
              autoCheck ? "translate-x-[18px]" : "translate-x-[3px]"
            }`}
          />
        </button>
      </div>

      <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[var(--espresso)]">Updates</div>
            <div className="text-[11.5px] text-[var(--text-secondary)] mt-0.5">
              {checking
                ? "Checking GitHub Releases..."
                : update
                  ? `Version ${update.version} is available.`
                  : checked
                    ? "VeloxMail is up to date."
                    : "Check for a newer release."}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleCheck()}
            disabled={checking || installing}
            className="shrink-0 px-3.5 py-1.5 rounded-xl text-xs font-medium border border-[var(--border-ring)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center gap-1.5 disabled:opacity-50"
          >
            {checking ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            Check now
          </button>
        </div>

        {update && (
          <div className="rounded-xl p-3 bg-[var(--bg-selected)] border border-[var(--accent)]/40 flex flex-col gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--espresso)]">
              <Download className="w-3.5 h-3.5" />
              VeloxMail v{update.version}
              {update.date ? (
                <span className="font-normal text-[10.5px] text-[var(--text-muted)]">
                  · {new Date(update.date).toLocaleDateString()}
                </span>
              ) : null}
            </div>
            {update.body && (
              <div className="max-h-40 overflow-y-auto rounded-lg bg-[var(--bg-surface)] border border-[var(--border-ring)] p-2.5 text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
                {update.body}
              </div>
            )}
            {installing && progress && (
              <div className="flex flex-col gap-1.5">
                <div className="h-1.5 w-full rounded-full bg-[var(--border-ring)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-all"
                    style={{ width: `${percent ?? 30}%` }}
                  />
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  {percent !== null
                    ? `Downloading ${percent}% (${formatBytes(progress.downloaded)} / ${formatBytes(progress.total ?? 0)})`
                    : `Downloading ${formatBytes(progress.downloaded)}...`}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => void handleInstall()}
              disabled={installing}
              className="self-start px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[var(--espresso)] text-[var(--accent-fg)] hover:opacity-95 flex items-center gap-1.5 disabled:opacity-50"
            >
              {installing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {installing ? "Downloading & installing..." : "Download & Install"}
            </button>
          </div>
        )}

        {checked && !checking && !update && !error && (
          <div className="flex items-center gap-2 text-[11.5px] text-[var(--success)]">
            <CheckCircle2 className="w-3.5 h-3.5" /> You&apos;re up to date.
          </div>
        )}

        {error && (
          <div className="rounded-xl px-3 py-2 bg-[var(--bg-surface)] border border-[var(--danger)]/40 text-[11px] text-[var(--danger)] break-words">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
