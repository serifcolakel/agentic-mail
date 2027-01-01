import {
  Archive,
  Bot,
  CalendarClock,
  CheckCheck,
  Clock,
  Download,
  FileText,
  Folder as FolderIcon,
  Inbox,
  PanelLeftClose,
  PanelLeftOpen,
  PenSquare,
  Plug,
  Plus,
  RefreshCw,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useShallow } from "zustand/react/shallow";
import { AccountSwitcher } from "../../components/AccountSwitcher";
import { AppLogo } from "../../components/AppLogo";
import { Tooltip } from "../../components/Tooltip";
import { tauriMailClient } from "../../providers/TauriMailClient";
import { useAgentStore } from "../../store/agentStore";
import { useMailStore } from "../../store/useMailStore";
import type { FolderRole } from "../../types";

function FolderGlyph({ role }: { role: FolderRole }) {
  const cls = "w-[18px] h-[18px] shrink-0";
  switch (role) {
    case "inbox":
      return <Inbox className={cls} />;
    case "sent":
      return <Send className={cls} />;
    case "drafts":
      return <FileText className={cls} />;
    case "archive":
      return <Archive className={cls} />;
    case "spam":
      return <ShieldAlert className={cls} />;
    case "trash":
      return <Trash2 className={cls} />;
    default:
      return <FolderIcon className={cls} />;
  }
}

function MaybeTooltip({
  show,
  label,
  children,
}: {
  show: boolean;
  label: string;
  children: ReactNode;
}) {
  return show ? (
    <Tooltip label={label} side="right">
      {children}
    </Tooltip>
  ) : (
    <>{children}</>
  );
}

export function Sidebar() {
  const {
    activeAccountId,
    folders,
    activeFolderId,
    virtualView,
    wsConnected,
    sidebarCollapsed,
    snoozedUntil,
    setActiveFolder,
    setVirtualView,
    setSidebarCollapsed,
    openCompose,
    openSettings,
    openScheduled,
    loadAccountData,
    syncFolder,
    syncAccountFolders,
    syncFullAll,
    markFolderAllRead,
  } = useMailStore(
    useShallow((s) => ({
      activeAccountId: s.activeAccountId,
      folders: s.folders,
      activeFolderId: s.activeFolderId,
      virtualView: s.virtualView,
      wsConnected: s.wsConnected,
      sidebarCollapsed: s.sidebarCollapsed,
      snoozedUntil: s.snoozedUntil,
      setActiveFolder: s.setActiveFolder,
      setVirtualView: s.setVirtualView,
      setSidebarCollapsed: s.setSidebarCollapsed,
      openCompose: s.openCompose,
      openSettings: s.openSettings,
      openScheduled: s.openScheduled,
      loadAccountData: s.loadAccountData,
      syncFolder: s.syncFolder,
      syncAccountFolders: s.syncAccountFolders,
      syncFullAll: s.syncFullAll,
      markFolderAllRead: s.markFolderAllRead,
    })),
  );

  const openAgentChat = useAgentStore((s) => s.openChat);
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [folderMenu, setFolderMenu] = useState<{
    x: number;
    y: number;
    folderId: string;
    folderName: string;
  } | null>(null);

  useEffect(() => {
    if (!folderMenu) return;
    const close = () => setFolderMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [folderMenu]);

  const snoozedCount = Object.keys(snoozedUntil).length;

  const handleCreateFolder = async () => {
    if (!activeAccountId || !newFolderName.trim()) return;
    await tauriMailClient.createFolder(activeAccountId, newFolderName.trim());
    setNewFolderName("");
    setAddingFolder(false);
    await loadAccountData();
  };

  return (
    <aside
      className={`no-scrollbar glass-panel h-full rounded-2xl flex flex-col gap-2.5 overflow-y-auto select-none ${
        sidebarCollapsed ? "px-2 pt-1.5 pb-2 items-center" : "p-3"
      }`}
    >
      {/* Header */}
      {sidebarCollapsed ? (
        <div className="w-full flex flex-col items-center gap-1">
          <Tooltip label="Expand sidebar" side="right">
            <button
              onClick={() => setSidebarCollapsed(false)}
              aria-label="Expand sidebar"
              className="w-10 h-10 flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <PanelLeftOpen className="w-[18px] h-[18px]" />
            </button>
          </Tooltip>
        </div>
      ) : (
        <div className="w-full flex items-center justify-between px-1 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <AppLogo size={24} />
            <div className="flex flex-col min-w-0">
              <span className="font-semibold text-[13px] tracking-tight text-[var(--espresso)] leading-none">
                VeloxMail
              </span>
              <span className="text-[9.5px] text-[var(--text-secondary)] flex items-center gap-1 mt-0.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    wsConnected ? "bg-[var(--success)]" : "bg-[var(--danger)]"
                  }`}
                />
                {wsConnected ? "Live" : "Offline"}
              </span>
            </div>
          </div>
          <Tooltip label="Collapse sidebar">
            <button
              onClick={() => setSidebarCollapsed(true)}
              aria-label="Collapse sidebar"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </Tooltip>
        </div>
      )}

      {/* Account Switcher */}
      <AccountSwitcher compact={sidebarCollapsed} />

      {/* Compose */}
      <MaybeTooltip show={sidebarCollapsed} label="Compose">
        <button
          onClick={() => openCompose()}
          aria-label="Compose email"
          className={`flex items-center justify-center gap-2 rounded-xl bg-[var(--espresso)] text-[var(--accent-fg)] font-medium text-xs shadow-sm hover:opacity-95 transition-all cursor-pointer ${
            sidebarCollapsed ? "w-10 h-10 p-0" : "w-full py-2.5 px-3"
          }`}
        >
          <PenSquare className="w-[18px] h-[18px] shrink-0" />
          {!sidebarCollapsed && <span>Compose</span>}
        </button>
      </MaybeTooltip>

      {/* Agent */}
      <MaybeTooltip show={sidebarCollapsed} label="Mail Agent (ACP)">
        <button
          onClick={() => openAgentChat()}
          aria-label="Open mail agent"
          className={`flex items-center justify-center gap-2 rounded-xl bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] font-medium text-xs hover:bg-[var(--bg-hover)] transition-all cursor-pointer ${
            sidebarCollapsed ? "w-10 h-10 p-0" : "w-full py-2 px-3"
          }`}
        >
          <Bot className="w-[18px] h-[18px] shrink-0" />
          {!sidebarCollapsed && <span>Mail Agent</span>}
        </button>
      </MaybeTooltip>

      {/* Folders */}
      {!sidebarCollapsed && (
        <div className="flex items-center justify-between px-1.5 pt-1">
          <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Mailbox
          </span>
          <button
            onClick={() => setAddingFolder((v) => !v)}
            aria-label="Create folder"
            className="p-1 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {addingFolder && !sidebarCollapsed && (
        <div className="flex gap-1 px-1">
          <input
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleCreateFolder()}
            placeholder="Folder name..."
            className="flex-1 min-w-0 rounded-lg px-2 py-1 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)]"
          />
          <button
            onClick={handleCreateFolder}
            className="px-2 py-1 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-medium"
          >
            Add
          </button>
        </div>
      )}

      <nav className="flex flex-col gap-0.5 w-full" aria-label="Folders">
        {folders.map((f) => {
          const isActive = virtualView === "none" && activeFolderId === f.id;
          return (
            <MaybeTooltip
              key={f.id}
              show={sidebarCollapsed}
              label={`${f.name}${f.unread_count > 0 ? ` · ${f.unread_count} unread` : ""}`}
            >
              <button
                onClick={() => {
                  if (!isActive) setActiveFolder(f.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setFolderMenu({
                    x: Math.min(e.clientX, window.innerWidth - 220),
                    y: Math.min(e.clientY, window.innerHeight - 170),
                    folderId: f.id,
                    folderName: f.name,
                  });
                }}
                className={`relative flex items-center rounded-xl text-xs transition-all duration-150 ${
                  sidebarCollapsed
                    ? "w-10 h-10 mx-auto justify-center p-0"
                    : "w-full justify-between px-2.5 py-2"
                } ${
                  isActive
                    ? "bg-[var(--bg-selected)] text-[var(--espresso)] font-semibold"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span
                  className={`relative flex items-center ${sidebarCollapsed ? "" : "gap-2.5 min-w-0"}`}
                >
                  <FolderGlyph role={f.role} />
                  {!sidebarCollapsed && <span className="truncate">{f.name}</span>}
                </span>
                {sidebarCollapsed && f.unread_count > 0 && (
                  <span className="absolute top-0 right-0 z-10 min-w-[16px] h-4 px-1 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] text-[9px] font-bold flex items-center justify-center ring-2 ring-[var(--bg-surface)]">
                    {f.unread_count > 99 ? "99+" : f.unread_count}
                  </span>
                )}
                {!sidebarCollapsed && f.unread_count > 0 && (
                  <span className="px-1.5 py-0.5 text-[10.5px] font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-fg)]">
                    {f.unread_count}
                  </span>
                )}
              </button>
            </MaybeTooltip>
          );
        })}

        <MaybeTooltip show={sidebarCollapsed} label="Starred">
          <button
            onClick={() => {
              if (virtualView !== "starred") setVirtualView("starred");
            }}
            className={`flex items-center rounded-xl text-xs transition-all duration-150 ${
              sidebarCollapsed
                ? "w-10 h-10 mx-auto justify-center p-0"
                : "w-full justify-between px-2.5 py-2"
            } ${
              virtualView === "starred"
                ? "bg-[var(--bg-selected)] text-[var(--espresso)] font-semibold"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span className={`flex items-center ${sidebarCollapsed ? "" : "gap-2.5"}`}>
              <Star className="w-[18px] h-[18px] shrink-0" />
              {!sidebarCollapsed && <span>Starred</span>}
            </span>
          </button>
        </MaybeTooltip>

        <MaybeTooltip
          show={sidebarCollapsed}
          label={`Snoozed${snoozedCount > 0 ? ` · ${snoozedCount}` : ""}`}
        >
          <button
            onClick={() => {
              if (virtualView !== "snoozed") setVirtualView("snoozed");
            }}
            className={`flex items-center rounded-xl text-xs transition-all duration-150 ${
              sidebarCollapsed
                ? "w-10 h-10 mx-auto justify-center p-0"
                : "w-full justify-between px-2.5 py-2"
            } ${
              virtualView === "snoozed"
                ? "bg-[var(--bg-selected)] text-[var(--espresso)] font-semibold"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span className={`relative flex items-center ${sidebarCollapsed ? "" : "gap-2.5"}`}>
              <Clock className="w-[18px] h-[18px] shrink-0" />
              {sidebarCollapsed && snoozedCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[15px] h-[15px] px-1 rounded-full bg-[var(--sand)] text-[var(--espresso)] text-[9px] font-semibold flex items-center justify-center ring-2 ring-[var(--bg-surface)] leading-none">
                  {snoozedCount > 99 ? "99+" : snoozedCount}
                </span>
              )}
              {!sidebarCollapsed && <span>Snoozed</span>}
            </span>
            {!sidebarCollapsed && snoozedCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10.5px] rounded-full bg-[var(--sand)] text-[var(--espresso)]">
                {snoozedCount}
              </span>
            )}
          </button>
        </MaybeTooltip>

        <MaybeTooltip show={sidebarCollapsed} label="Scheduled mail">
          <button
            onClick={() => openScheduled()}
            className={`flex items-center rounded-xl text-xs transition-all duration-150 ${
              sidebarCollapsed
                ? "w-10 h-10 mx-auto justify-center p-0"
                : "w-full justify-between px-2.5 py-2"
            } text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]`}
          >
            <span className={`flex items-center ${sidebarCollapsed ? "" : "gap-2.5"}`}>
              <CalendarClock className="w-[18px] h-[18px] shrink-0" />
              {!sidebarCollapsed && <span>Scheduled</span>}
            </span>
          </button>
        </MaybeTooltip>
      </nav>

      {/* Footer */}
      <div className="mt-auto pt-2 w-full border-t border-[var(--border-ring)] flex flex-col gap-1">
        <MaybeTooltip show={sidebarCollapsed} label="Accounts & IMAP">
          <button
            onClick={() => openSettings("accounts")}
            className={`flex items-center rounded-xl text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors ${
              sidebarCollapsed
                ? "w-10 h-10 mx-auto justify-center p-0"
                : "w-full gap-2.5 px-2.5 py-2"
            }`}
          >
            <Plus className="w-[18px] h-[18px] shrink-0" />
            {!sidebarCollapsed && <span>Accounts &amp; IMAP</span>}
          </button>
        </MaybeTooltip>
        <MaybeTooltip show={sidebarCollapsed} label="Integrations">
          <button
            onClick={() => openSettings("integrations")}
            className={`flex items-center rounded-xl text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors ${
              sidebarCollapsed
                ? "w-10 h-10 mx-auto justify-center p-0"
                : "w-full gap-2.5 px-2.5 py-2"
            }`}
          >
            <Plug className="w-[18px] h-[18px] shrink-0" />
            {!sidebarCollapsed && <span>Integrations</span>}
          </button>
        </MaybeTooltip>
        <MaybeTooltip show={sidebarCollapsed} label="AI Auto-Reply">
          <button
            onClick={() => openSettings("agent")}
            className={`flex items-center rounded-xl text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors ${
              sidebarCollapsed
                ? "w-10 h-10 mx-auto justify-center p-0"
                : "w-full gap-2.5 px-2.5 py-2"
            }`}
          >
            <Sparkles className="w-[18px] h-[18px] shrink-0" />
            {!sidebarCollapsed && <span>AI Auto-Reply</span>}
          </button>
        </MaybeTooltip>
        <MaybeTooltip show={sidebarCollapsed} label="Settings">
          <button
            onClick={() => openSettings("appearance")}
            className={`flex items-center rounded-xl text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors ${
              sidebarCollapsed
                ? "w-10 h-10 mx-auto justify-center p-0"
                : "w-full gap-2.5 px-2.5 py-2"
            }`}
          >
            <Settings className="w-[18px] h-[18px] shrink-0" />
            {!sidebarCollapsed && <span>Settings</span>}
          </button>
        </MaybeTooltip>
      </div>

      {folderMenu &&
        createPortal(
          <div
            style={{ left: folderMenu.x, top: folderMenu.y }}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed z-[9999] w-52 glass-modal rounded-xl p-1 shadow-xl text-xs"
          >
            <div className="px-2 py-1 text-[10px] uppercase tracking-wide text-[var(--text-muted)] truncate">
              {folderMenu.folderName}
            </div>
            <button
              onClick={() => {
                syncFolder(folderMenu.folderId);
                setFolderMenu(null);
              }}
              className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Sync this folder
            </button>
            <button
              onClick={() => {
                syncAccountFolders();
                setFolderMenu(null);
              }}
              className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Sync all folders
            </button>
            <button
              onClick={() => {
                syncFullAll();
                setFolderMenu(null);
              }}
              className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Download className="w-3.5 h-3.5" /> Sync all accounts
            </button>
            <div className="my-1 h-px bg-[var(--border-ring)]" />
            <button
              onClick={async () => {
                await setActiveFolder(folderMenu.folderId);
                await markFolderAllRead();
                setFolderMenu(null);
              }}
              className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <CheckCheck className="w-3.5 h-3.5" /> Mark all as read
            </button>
          </div>,
          document.body,
        )}
    </aside>
  );
}
