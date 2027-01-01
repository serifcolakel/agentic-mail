import { AlertTriangle, Loader2, RefreshCw, WifiOff, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useMailStore } from "../store/useMailStore";

/**
 * Persistent, dismissible retry banner for offline/connectivity and sync
 * failures. Unlike toasts it stays visible until the problem is resolved or
 * the user dismisses it, with a one-click retry action.
 */
export function StatusBanner() {
  const {
    initialized,
    wsConnected,
    syncProgress,
    accounts,
    activeAccountId,
    retryWebSocket,
    retrySync,
  } = useMailStore(
    useShallow((s) => ({
      initialized: s.initialized,
      wsConnected: s.wsConnected,
      syncProgress: s.syncProgress,
      accounts: s.accounts,
      activeAccountId: s.activeAccountId,
      retryWebSocket: s.retryWebSocket,
      retrySync: s.retrySync,
    })),
  );

  const [showOffline, setShowOffline] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [dismissedErrorKey, setDismissedErrorKey] = useState<string | null>(null);
  const [dismissedOffline, setDismissedOffline] = useState(false);

  const offline = initialized && !wsConnected;

  // Avoid flashing the offline banner during the initial WebSocket connect.
  useEffect(() => {
    if (!offline) {
      setShowOffline(false);
      setDismissedOffline(false);
      return;
    }
    const timer = window.setTimeout(() => setShowOffline(true), 1600);
    return () => window.clearTimeout(timer);
  }, [offline]);

  const syncErrors = Object.entries(syncProgress).filter(([, value]) => value.status === "error");
  const errorKey = syncErrors
    .map(([accountId, value]) => `${accountId}:${value.detail ?? ""}`)
    .join("|");

  // A dismissed error should surface again if it recurs after a recovery.
  useEffect(() => {
    if (syncErrors.length === 0) setDismissedErrorKey(null);
  }, [syncErrors.length]);

  const visibleErrors = errorKey && errorKey !== dismissedErrorKey ? syncErrors : [];
  const showOfflineBanner = showOffline && !dismissedOffline;

  if (!showOfflineBanner && visibleErrors.length === 0) return null;

  const labelForAccount = (accountId: string) => {
    const acc = accounts.find((a) => a.id === accountId);
    return acc ? acc.name || acc.email : "Mail";
  };

  const handleRetryConnection = async () => {
    setRetrying(true);
    retryWebSocket();
    window.setTimeout(() => setRetrying(false), 900);
  };

  const handleRetrySync = async () => {
    setRetrying(true);
    try {
      const ids =
        visibleErrors.length > 0
          ? visibleErrors.map(([id]) => id)
          : activeAccountId
            ? [activeAccountId]
            : [];
      for (const id of ids) {
        await retrySync(id);
      }
    } finally {
      setRetrying(false);
    }
  };

  const primaryError = visibleErrors[0];

  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 -translate-x-1/2 z-[45] flex flex-col items-center gap-2 max-w-[min(680px,94vw)]">
      {showOfflineBanner && (
        <div className="pointer-events-auto w-full flex items-center gap-2.5 rounded-xl glass-float border border-[var(--warning)]/40 px-3 py-2 text-[11.5px] text-[var(--text-primary)] shadow-xl">
          <WifiOff className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />
          <span className="flex-1 min-w-0 truncate">
            You&apos;re offline — live mail updates are paused.
          </span>
          <button
            type="button"
            onClick={handleRetryConnection}
            disabled={retrying}
            className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--espresso)] text-[var(--accent-fg)] text-[11px] font-medium hover:opacity-95 disabled:opacity-50"
          >
            {retrying ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <RefreshCw className="w-3 h-3" />
            )}
            Retry
          </button>
          <button
            type="button"
            onClick={() => setDismissedOffline(true)}
            aria-label="Dismiss offline notice"
            className="shrink-0 p-1 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {primaryError && (
        <div className="pointer-events-auto w-full flex items-center gap-2.5 rounded-xl glass-float border border-[var(--danger)]/40 px-3 py-2 text-[11.5px] text-[var(--text-primary)] shadow-xl">
          <AlertTriangle className="w-3.5 h-3.5 text-[var(--danger)] shrink-0" />
          <span className="flex-1 min-w-0 truncate">
            <strong className="font-semibold">
              Sync failed
              {labelForAccount(primaryError[0]) ? ` (${labelForAccount(primaryError[0])})` : ""}:
            </strong>{" "}
            {primaryError[1].detail ?? "Could not reach the mail server."}
            {visibleErrors.length > 1 ? ` · +${visibleErrors.length - 1} more` : ""}
          </span>
          <button
            type="button"
            onClick={handleRetrySync}
            disabled={retrying}
            className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--espresso)] text-[var(--accent-fg)] text-[11px] font-medium hover:opacity-95 disabled:opacity-50"
          >
            {retrying ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <RefreshCw className="w-3 h-3" />
            )}
            Retry
          </button>
          <button
            type="button"
            onClick={() => setDismissedErrorKey(errorKey)}
            aria-label="Dismiss sync error"
            className="shrink-0 p-1 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
