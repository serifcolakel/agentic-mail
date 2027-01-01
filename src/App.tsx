import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { Group, Panel, Separator, useDefaultLayout, usePanelRef } from "react-resizable-panels";
import { Toaster, toast } from "sonner";
import { CommandPalette } from "./components/CommandPalette";
import { SplashScreen, WelcomeScreen } from "./components/SplashScreen";
import { autoUpdateCheckEnabled, checkForUpdate } from "./lib/updater";
import { StatusBanner } from "./components/StatusBanner";
import { ComposeModal } from "./features/compose/ComposeModal";
import { ScheduledModal } from "./features/compose/ScheduledModal";
import { SettingsDialog } from "./features/integrations/SettingsDialog";
import { AgentChatPanel } from "./features/agent/AgentChatPanel";
import { MessageList } from "./features/mail/MessageList";
import { ReadingPane } from "./features/mail/ReadingPane";
import { Sidebar } from "./features/mail/Sidebar";
import { useMailStore } from "./store/useMailStore";

export function App() {
  const init = useMailStore((s) => s.init);
  const sidebarCollapsed = useMailStore((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useMailStore((s) => s.setSidebarCollapsed);
  const initialized = useMailStore((s) => s.initialized);
  const accounts = useMailStore((s) => s.accounts);

  const listRef = usePanelRef();
  const readerRef = usePanelRef();

  // Remember list/reader panel sizes across restarts (expanded layout only).
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: "velox-mail-layout",
    panelIds: ["sidebar", "list", "reader"],
  });

  useEffect(() => {
    init();
    // Fallback poll only while the WebSocket is offline. When it is connected
    // real-time events drive refreshes, so we avoid redundant reloads.
    const id = window.setInterval(() => {
      const state = useMailStore.getState();
      if (!state.wsConnected) void state.loadAccountData({ silent: true });
    }, 10000);
    return () => window.clearInterval(id);
  }, [init]);

  // Background update check (non-blocking).
  useEffect(() => {
    if (!autoUpdateCheckEnabled()) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      checkForUpdate()
        .then((update) => {
          if (cancelled) {
            if (update) void update.close().catch(() => {});
            return;
          }
          if (!update) return;
          toast.info(`VeloxMail ${update.version} is available`, {
            duration: 10000,
            action: {
              label: "Details",
              onClick: () => {
                void useMailStore.getState().openSettings("updates");
              },
            },
          });
          void update.close().catch(() => {});
        })
        .catch(() => {});
    }, 6000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  // Native notification click → open the corresponding message.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen<string>("open-message", (event) => {
      if (event.payload) void useMailStore.getState().openMessage(event.payload);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  const resetListLayout = () => {
    listRef.current?.resize("32%");
    readerRef.current?.resize("48%");
  };

  if (!initialized) {
    return <SplashScreen />;
  }

  if (accounts.length === 0) {
    return (
      <div className="relative h-screen w-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <WelcomeScreen />
        <SettingsDialog />
        <AgentChatPanel />
        <StatusBanner />
        <Toaster position="bottom-right" richColors />
      </div>
    );
  }

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Warm blurred gradient blobs so glassmorphism is genuinely visible */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -top-32 -left-24 w-[540px] h-[540px] rounded-full blur-[90px]"
        style={{ background: "var(--blob-1)" }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed top-1/3 -right-28 w-[480px] h-[480px] rounded-full blur-[100px]"
        style={{ background: "var(--blob-2)" }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -bottom-32 left-1/3 w-[520px] h-[420px] rounded-full blur-[95px]"
        style={{ background: "var(--blob-3)" }}
      />

      <div className="relative z-10 h-full w-full p-2.5">
        <Group
          orientation="horizontal"
          id="velox-mail-layout"
          className="h-full w-full"
          defaultLayout={sidebarCollapsed ? undefined : defaultLayout}
          onLayoutChanged={(layout, meta) => {
            if (!sidebarCollapsed) onLayoutChanged(layout, meta);
          }}
        >
          <Panel
            id="sidebar"
            key={sidebarCollapsed ? "sb-collapsed" : "sb-open"}
            defaultSize={sidebarCollapsed ? "68px" : "20%"}
            minSize={sidebarCollapsed ? "68px" : "15%"}
            maxSize={sidebarCollapsed ? "68px" : "32%"}
          >
            <Sidebar />
          </Panel>

          <Separator
            className="w-2 flex items-center justify-center group cursor-col-resize"
            disableDoubleClick
            onDoubleClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            title="Double-click to collapse / expand sidebar"
          >
            <div className="w-0.5 h-8 rounded-full bg-[var(--border-ring)] group-hover:bg-[var(--accent)] transition-colors" />
          </Separator>

          <Panel id="list" panelRef={listRef} defaultSize="32%" minSize="24%" maxSize="50%">
            <MessageList />
          </Panel>

          <Separator
            className="w-2 flex items-center justify-center group cursor-col-resize"
            disableDoubleClick
            onDoubleClick={resetListLayout}
            title="Double-click to reset layout"
          >
            <div className="w-0.5 h-8 rounded-full bg-[var(--border-ring)] group-hover:bg-[var(--accent)] transition-colors" />
          </Separator>

          <Panel id="reader" panelRef={readerRef} defaultSize="48%" minSize="30%">
            <ReadingPane />
          </Panel>
        </Group>
      </div>

      <ComposeModal />
      <ScheduledModal />
      <SettingsDialog />
      <AgentChatPanel />
      <CommandPalette />
      <StatusBanner />
      <Toaster position="bottom-right" richColors />
    </div>
  );
}

export default App;
