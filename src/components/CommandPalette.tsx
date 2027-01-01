import { Command, Moon, PenSquare, Plug, RefreshCw, Search, Settings, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useModalLayer } from "../lib/modalLayer";
import { useAgentStore } from "../store/agentStore";
import { useMailStore } from "../store/useMailStore";

export function CommandPalette() {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    openCompose,
    openSettings,
    syncActiveAccount,
    theme,
    setTheme,
  } = useMailStore(
    useShallow((s) => ({
      commandPaletteOpen: s.commandPaletteOpen,
      setCommandPaletteOpen: s.setCommandPaletteOpen,
      openCompose: s.openCompose,
      openSettings: s.openSettings,
      syncActiveAccount: s.syncActiveAccount,
      theme: s.theme,
      setTheme: s.setTheme,
    })),
  );

  const [query, setQuery] = useState("");
  const { zIndex, raise } = useModalLayer("command-palette", commandPaletteOpen);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;

      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen(!commandPaletteOpen);
        return;
      }
      if (mod && e.key.toLowerCase() === "n") {
        e.preventDefault();
        openCompose();
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        useAgentStore.getState().openChat();
        return;
      }
      if (e.key === "Escape" && commandPaletteOpen) {
        setCommandPaletteOpen(false);
        return;
      }
      if (inInput) return;

      if (e.key === "/") {
        e.preventDefault();
        document.getElementById("velox-search-input")?.focus();
      } else if (e.key === "?") {
        e.preventDefault();
        openSettings("shortcuts");
      } else if (e.key === "r") {
        const active = useMailStore.getState().activeMessage;
        if (active) {
          e.preventDefault();
          openCompose({ replyTo: active });
        }
      } else if (e.key === "e") {
        const active = useMailStore.getState().activeMessage;
        if (active) {
          e.preventDefault();
          useMailStore.getState().archiveMessages([active.id]);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [commandPaletteOpen, openCompose, openSettings, setCommandPaletteOpen]);

  if (!commandPaletteOpen) return null;

  const actions = [
    {
      label: "Compose New Email",
      icon: <PenSquare className="w-4 h-4" />,
      run: () => openCompose(),
    },
    {
      label: "Open Mail Agent",
      icon: <Command className="w-4 h-4" />,
      run: () => useAgentStore.getState().openChat(),
    },
    {
      label: "Sync Active Account",
      icon: <RefreshCw className="w-4 h-4" />,
      run: () => syncActiveAccount(),
    },
    {
      label: "Connect Gmail / Outlook / IMAP",
      icon: <Plug className="w-4 h-4" />,
      run: () => openSettings("accounts"),
    },
    {
      label: "Open Integrations",
      icon: <Command className="w-4 h-4" />,
      run: () => openSettings("integrations"),
    },
    {
      label: theme === "light" ? "Switch to Dark Mode" : "Switch to Light Mode",
      icon: theme === "light" ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />,
      run: () => setTheme(theme === "light" ? "dark" : "light"),
    },
    {
      label: "Open Settings",
      icon: <Settings className="w-4 h-4" />,
      run: () => openSettings("appearance"),
    },
  ].filter((a) => a.label.toLowerCase().includes(query.toLowerCase()));

  return (
    <div
      style={{ zIndex }}
      onPointerDownCapture={raise}
      className="fixed inset-0 bg-black/35 backdrop-blur-sm flex items-start justify-center pt-24 p-4"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="glass-modal w-[500px] max-w-[94vw] rounded-2xl overflow-hidden shadow-2xl"
      >
        <div className="px-4 py-3 border-b border-[var(--border-ring)] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[var(--text-muted)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a command..."
            className="flex-1 bg-transparent text-xs outline-none text-[var(--text-primary)]"
          />
        </div>
        <div className="p-2 flex flex-col gap-0.5 max-h-72 overflow-y-auto">
          {actions.map((a) => (
            <button
              key={a.label}
              onClick={() => {
                setCommandPaletteOpen(false);
                setQuery("");
                a.run();
              }}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors text-left"
            >
              <span className="text-[var(--mocha)]">{a.icon}</span>
              <span>{a.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
