import { useMailStore } from "../store/useMailStore";
import { AppLogo } from "./AppLogo";

function Blobs() {
  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-28 -left-24 w-[460px] h-[460px] rounded-full blur-[90px]"
        style={{ background: "var(--blob-1)" }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/4 -right-24 w-[420px] h-[420px] rounded-full blur-[100px]"
        style={{ background: "var(--blob-2)" }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-28 left-1/4 w-[440px] h-[380px] rounded-full blur-[90px]"
        style={{ background: "var(--blob-3)" }}
      />
    </>
  );
}

export function SplashScreen() {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-[var(--bg-canvas)]">
      <Blobs />
      <div className="relative velox-fade-in flex flex-col items-center text-center px-6">
        <div className="velox-breathe">
          <AppLogo size={84} />
        </div>
        <h1 className="mt-5 text-xl font-semibold tracking-tight text-[var(--espresso)]">
          VeloxMail
        </h1>
        <p className="mt-1 text-[11.5px] text-[var(--text-secondary)]">
          Paper &amp; Coffee — settling your inbox
        </p>
        <div className="mt-6 flex items-center gap-1.5">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="velox-dot w-1.5 h-1.5 rounded-full bg-[var(--mocha)]"
              style={{ animationDelay: `${i * 0.18}s` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function WelcomeScreen() {
  const openSettings = useMailStore((s) => s.openSettings);

  return (
    <div className="relative h-full w-full flex items-center justify-center p-6 overflow-hidden">
      <Blobs />
      <div className="relative velox-fade-in glass-panel w-full max-w-md rounded-3xl p-8 text-center">
        <div className="flex justify-center">
          <AppLogo size={68} />
        </div>
        <h2 className="mt-5 text-lg font-semibold tracking-tight text-[var(--espresso)]">
          Welcome to VeloxMail
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
          Connect your first mail account to start syncing, search your inbox, and let VeloxMail
          sort things for you.
        </p>
        <button
          onClick={() => openSettings("accounts")}
          className="mt-6 px-5 py-2.5 rounded-xl bg-[var(--espresso)] text-[var(--accent-fg)] text-xs font-semibold hover:opacity-95 transition-opacity"
        >
          Connect an account
        </button>
        <p className="mt-3 text-[10.5px] text-[var(--text-muted)]">
          Supports Gmail, Outlook, iCloud, Yahoo &amp; custom IMAP
        </p>
      </div>
    </div>
  );
}
