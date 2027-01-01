import { Check, ChevronDown, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { tauriMailClient } from "../providers/TauriMailClient";
import { useMailStore } from "../store/useMailStore";
import { Tooltip } from "./Tooltip";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

export function AccountSwitcher({ compact = false }: { compact?: boolean }) {
  const { accounts, activeAccountId, setActiveAccount, loadAccountData } = useMailStore(
    useShallow((s) => ({
      accounts: s.accounts,
      activeAccountId: s.activeAccountId,
      setActiveAccount: s.setActiveAccount,
      loadAccountData: s.loadAccountData,
    })),
  );
  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [popPos, setPopPos] = useState<{ x: number; y: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !popRef.current?.contains(target)) {
        setOpen(false);
        setConfirmDelete(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setConfirmDelete(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const active = accounts.find((a) => a.id === activeAccountId);

  const toggleOpen = () => {
    if (compact && !open) {
      const r = rootRef.current?.getBoundingClientRect();
      if (r) {
        const width = 260;
        const x = Math.min(r.right + 8, window.innerWidth - width - 8);
        const y = Math.max(8, Math.min(r.top, window.innerHeight - 360));
        setPopPos({ x: Math.max(8, x), y });
      }
    }
    setOpen((v) => !v);
  };

  const handleSelect = async (id: string) => {
    setOpen(false);
    setConfirmDelete(false);
    if (id !== activeAccountId) await setActiveAccount(id);
  };

  const handleRemove = async () => {
    if (!active) return;
    try {
      await tauriMailClient.deleteAccount(active.id);
      const next = await tauriMailClient.listAccounts();
      useMailStore.setState({
        accounts: next,
        activeAccountId: next[0]?.id ?? null,
        activeFolderId: null,
        activeMessage: null,
      });
      if (next[0]) await loadAccountData();
      toast.success(`Removed ${active.email}`);
    } catch (err) {
      toast.error(`Failed to remove account: ${err}`);
    } finally {
      setOpen(false);
      setConfirmDelete(false);
    }
  };

  if (!active) {
    return (
      <div className="rounded-xl px-2.5 py-2 text-[11px] text-[var(--text-muted)] border border-dashed border-[var(--border-ring)]">
        No account connected
      </div>
    );
  }

  const menu = (
    <div
      ref={popRef}
      style={
        compact && popPos
          ? { position: "fixed", left: popPos.x, top: popPos.y, width: 260 }
          : undefined
      }
      className={
        compact
          ? "z-[9999] glass-modal rounded-xl p-1 shadow-xl overflow-hidden"
          : "absolute left-0 right-0 z-50 mt-1.5 glass-modal rounded-xl p-1 shadow-xl overflow-hidden"
      }
    >
      <ul role="listbox" aria-label="Accounts" className="max-h-60 overflow-y-auto">
        {accounts.map((a) => {
          const isActive = a.id === active.id;
          return (
            <li key={a.id}>
              <button
                type="button"
                role="option"
                aria-selected={isActive}
                onClick={() => handleSelect(a.id)}
                className={`w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                  isActive ? "bg-[var(--bg-selected)]" : "hover:bg-[var(--bg-hover)]"
                }`}
              >
                <span className="w-6 h-6 rounded-full bg-[var(--latte)] text-[var(--espresso)] text-[9.5px] font-semibold flex items-center justify-center shrink-0">
                  {initials(a.name)}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[11px] font-medium text-[var(--espresso)] truncate">
                    {a.name}
                  </span>
                  <span className="block text-[10px] text-[var(--text-muted)] truncate">
                    {a.email}
                  </span>
                </span>
                {isActive && <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="mt-1 pt-1 border-t border-[var(--border-ring)]">
        {confirmDelete ? (
          <div className="flex items-center justify-between gap-1 px-1.5 py-1">
            <span className="text-[10.5px] text-[var(--espresso)]">Remove account?</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-2 py-0.5 rounded-md text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleRemove}
                className="px-2 py-0.5 rounded-md text-[10.5px] font-medium bg-[var(--danger)] text-white"
              >
                Remove
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-[10.5px] text-[var(--text-secondary)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Remove {active.email}
          </button>
        )}
      </div>
    </div>
  );

  if (compact) {
    return (
      <div ref={rootRef} className="relative">
        <Tooltip label={`${active.name}`} side="right">
          <button
            type="button"
            onClick={toggleOpen}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-label="Switch account"
            className="w-10 h-10 rounded-full bg-[var(--latte)] text-[var(--espresso)] text-[10px] font-semibold flex items-center justify-center border border-[var(--border-ring)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            {initials(active.name)}
          </button>
        </Tooltip>
        {open && popPos && createPortal(menu, document.body)}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={toggleOpen}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="w-full flex items-center gap-2 rounded-xl px-2 py-1.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] hover:bg-[var(--bg-hover)] transition-colors text-left"
      >
        <span className="w-7 h-7 rounded-full bg-[var(--latte)] text-[var(--espresso)] text-[10px] font-semibold flex items-center justify-center shrink-0">
          {initials(active.name)}
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-[11.5px] font-semibold text-[var(--espresso)] truncate">
            {active.name}
          </span>
          <span className="block text-[10px] text-[var(--text-muted)] truncate">
            {active.email}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && menu}
    </div>
  );
}
