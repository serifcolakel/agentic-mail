import {
  Bell,
  Bot,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  Filter,
  HardDrive,
  Keyboard,
  LayoutList,
  Loader2,
  MailPlus,
  Moon,
  Palette,
  PenLine,
  Plug,
  RefreshCw,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { BrandIcon, providerForAccount, providerLabel } from "../../components/BrandIcon";
import { Combobox } from "../../components/Combobox";
import { Tooltip } from "../../components/Tooltip";
import { useModalLayer } from "../../lib/modalLayer";
import { useAgentStore } from "../../store/agentStore";
import { AgentsSettings } from "../agent/AgentsSettings";
import { UpdatesSettings } from "./UpdatesSettings";
import { PALETTES } from "../../lib/palette";
import { tauriMailClient } from "../../providers/TauriMailClient";
import { type SettingsTab, useMailStore } from "../../store/useMailStore";
import type {
  IntegrationItem,
  RuleAction,
  RuleField,
  RuleOperator,
  StorageStats,
  SystemPromptConfig,
} from "../../types";

type ProviderPresetId = "gmail" | "outlook" | "icloud" | "yahoo" | "custom" | "demo";

const PROVIDER_PRESETS: {
  id: ProviderPresetId;
  label: string;
  kind: "imap_smtp" | "demo";
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  authUrl?: string;
  authBtnLabel?: string;
  hint: string;
}[] = [
  {
    id: "gmail",
    label: "Gmail",
    kind: "imap_smtp",
    imapHost: "imap.gmail.com",
    imapPort: 993,
    smtpHost: "smtp.gmail.com",
    smtpPort: 587,
    authUrl: "https://myaccount.google.com/apppasswords",
    authBtnLabel: "Open Google App Passwords",
    hint: "Gmail requires a 16-character App Password (2-Step Verification must be enabled). Spaces are stripped automatically.",
  },
  {
    id: "outlook",
    label: "Outlook / 365",
    kind: "imap_smtp",
    imapHost: "outlook.office365.com",
    imapPort: 993,
    smtpHost: "smtp.office365.com",
    smtpPort: 587,
    authUrl: "https://account.live.com/proofs/manage/additional",
    authBtnLabel: "Open Microsoft Security",
    hint: "Use your full Outlook/Hotmail/Microsoft 365 email and password (or App Password if MFA is enabled).",
  },
  {
    id: "icloud",
    label: "iCloud Mail",
    kind: "imap_smtp",
    imapHost: "imap.mail.me.com",
    imapPort: 993,
    smtpHost: "smtp.mail.me.com",
    smtpPort: 587,
    authUrl: "https://appleid.apple.com/account/manage",
    authBtnLabel: "Open Apple Account",
    hint: "Use your @icloud.com email and an App-Specific Password from appleid.apple.com.",
  },
  {
    id: "yahoo",
    label: "Yahoo Mail",
    kind: "imap_smtp",
    imapHost: "imap.mail.yahoo.com",
    imapPort: 993,
    smtpHost: "smtp.mail.yahoo.com",
    smtpPort: 465,
    authUrl: "https://login.yahoo.com/myaccount/security/app-password",
    authBtnLabel: "Open Yahoo Security",
    hint: "Generate an App Password in Yahoo Account Security settings.",
  },
  {
    id: "custom",
    label: "Custom IMAP",
    kind: "imap_smtp",
    imapHost: "",
    imapPort: 993,
    smtpHost: "",
    smtpPort: 587,
    hint: "Enter your mail provider's IMAP & SMTP server details.",
  },
  {
    id: "demo",
    label: "Demo Sandbox",
    kind: "demo",
    imapHost: "",
    imapPort: 993,
    smtpHost: "",
    smtpPort: 587,
    hint: "Local sandbox account for testing rules, search, and WebSocket events.",
  },
];

interface IntegrationFieldDef {
  key: string;
  label: string;
  placeholder: string;
  secret?: boolean;
}

interface IntegrationFormDef {
  hint: string;
  docsUrl?: string;
  fields: IntegrationFieldDef[];
}

const INTEGRATION_FORMS: Record<string, IntegrationFormDef> = {
  gcal: {
    hint: "Provide a Google OAuth access token, or a refresh token with your OAuth client ID and secret. Tokens are stored locally on this device.",
    docsUrl: "https://console.cloud.google.com/apis/credentials",
    fields: [
      { key: "access_token", label: "Access token", placeholder: "ya29...", secret: true },
      { key: "refresh_token", label: "Refresh token", placeholder: "1//...", secret: true },
      { key: "client_id", label: "Client ID", placeholder: "xxx.apps.googleusercontent.com" },
      { key: "client_secret", label: "Client secret", placeholder: "GOCSPX-...", secret: true },
    ],
  },
  gdrive: {
    hint: "Provide a Google OAuth access token, or a refresh token with your OAuth client ID and secret. Tokens are stored locally on this device.",
    docsUrl: "https://console.cloud.google.com/apis/credentials",
    fields: [
      { key: "access_token", label: "Access token", placeholder: "ya29...", secret: true },
      { key: "refresh_token", label: "Refresh token", placeholder: "1//...", secret: true },
      { key: "client_id", label: "Client ID", placeholder: "xxx.apps.googleusercontent.com" },
      { key: "client_secret", label: "Client secret", placeholder: "GOCSPX-...", secret: true },
    ],
  },
  slack: {
    hint: "Create an Incoming Webhook in your Slack app and paste its URL. New mail alerts will be posted to that channel.",
    docsUrl: "https://api.slack.com/messaging/webhooks",
    fields: [
      {
        key: "webhook_url",
        label: "Incoming Webhook URL",
        placeholder: "https://hooks.slack.com/services/...",
        secret: true,
      },
    ],
  },
  notion: {
    hint: 'Use a Notion internal integration token with access to the target database. The database ID is in the database URL; the title property defaults to "Name".',
    docsUrl: "https://www.notion.so/my-integrations",
    fields: [
      { key: "token", label: "Integration token", placeholder: "ntn_...", secret: true },
      { key: "database_id", label: "Database ID", placeholder: "32-char database id" },
      { key: "title_property", label: "Title property (optional)", placeholder: "Name" },
    ],
  },
  linear: {
    hint: "Create a personal API key in Linear Settings → API and pick the team ID (or team key) where issues should be created.",
    docsUrl: "https://linear.app/settings/api",
    fields: [
      { key: "api_key", label: "API key", placeholder: "lin_api_...", secret: true },
      { key: "team_id", label: "Team ID", placeholder: "Team UUID" },
    ],
  },
  github: {
    hint: "Use a GitHub fine-grained or classic token with repo issues write access, and the target repository as owner/repo.",
    docsUrl: "https://github.com/settings/tokens",
    fields: [
      { key: "token", label: "Personal access token", placeholder: "ghp_...", secret: true },
      { key: "repo", label: "Repository", placeholder: "owner/repo" },
    ],
  },
  zoom: {
    hint: "Use a Zoom Server-to-Server OAuth app (account ID + client ID/secret), or paste an access token directly.",
    docsUrl: "https://marketplace.zoom.us/develop/create",
    fields: [
      {
        key: "access_token",
        label: "Access token (optional)",
        placeholder: "eyJ...",
        secret: true,
      },
      { key: "account_id", label: "Account ID", placeholder: "Account ID" },
      { key: "client_id", label: "Client ID", placeholder: "Client ID" },
      { key: "client_secret", label: "Client secret", placeholder: "Client secret", secret: true },
    ],
  },
  webhook: {
    hint: "VeloxMail will POST matching mail events as JSON to this URL. Add a secret to sign requests with the X-VeloxMail-Secret header; optionally filter event types with a comma-separated list (new_message, rule_executed).",
    fields: [
      { key: "url", label: "Endpoint URL", placeholder: "https://example.com/veloxmail" },
      {
        key: "secret",
        label: "Secret header (optional)",
        placeholder: "shared secret",
        secret: true,
      },
      { key: "events", label: "Events (optional)", placeholder: "new_message,rule_executed" },
    ],
  },
};

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toFixed(value >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function Toggle({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 ${
        checked ? "bg-[var(--accent)]" : "bg-[var(--border-ring)]"
      } ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
          checked ? "translate-x-[18px]" : "translate-x-[3px]"
        }`}
      />
    </button>
  );
}

function SettingRow({
  icon,
  title,
  description,
  children,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)]">
      <div className="flex items-start gap-3 min-w-0">
        {icon && (
          <span className="w-8 h-8 rounded-xl bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center shrink-0">
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[var(--espresso)]">{title}</div>
          <div className="text-[11.5px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
            {description}
          </div>
        </div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsDialog() {
  const {
    settingsModal,
    closeSettings,
    openSettings,
    accounts,
    activeAccountId,
    folders,
    rules,
    refreshRules,
    integrations,
    loadIntegrations,
    saveIntegration,
    testIntegration,
    theme,
    density,
    palette,
    desktopNotifications,
    mailToasts,
    signature,
    setTheme,
    setDensity,
    setPalette,
    setDesktopNotifications,
    setMailToasts,
    setSignature,
    agentConfig,
    loadAccountData,
  } = useMailStore(
    useShallow((s) => ({
      settingsModal: s.settingsModal,
      closeSettings: s.closeSettings,
      openSettings: s.openSettings,
      accounts: s.accounts,
      activeAccountId: s.activeAccountId,
      folders: s.folders,
      rules: s.rules,
      refreshRules: s.refreshRules,
      integrations: s.integrations,
      loadIntegrations: s.loadIntegrations,
      saveIntegration: s.saveIntegration,
      testIntegration: s.testIntegration,
      theme: s.theme,
      density: s.density,
      palette: s.palette,
      desktopNotifications: s.desktopNotifications,
      mailToasts: s.mailToasts,
      signature: s.signature,
      setTheme: s.setTheme,
      setDensity: s.setDensity,
      setPalette: s.setPalette,
      setDesktopNotifications: s.setDesktopNotifications,
      setMailToasts: s.setMailToasts,
      setSignature: s.setSignature,
      agentConfig: s.agentConfig,
      loadAccountData: s.loadAccountData,
    })),
  );
  const { zIndex, raise } = useModalLayer("settings", settingsModal.open);

  // Account form state
  const [presetId, setPresetId] = useState<ProviderPresetId>("gmail");
  const [accName, setAccName] = useState("");
  const [accEmail, setAccEmail] = useState("");
  const [accPass, setAccPass] = useState("");
  const [customImapHost, setCustomImapHost] = useState("");
  const [customSmtpHost, setCustomSmtpHost] = useState("");

  // Rule form state
  const [ruleName, setRuleName] = useState("");
  const [ruleField, setRuleField] = useState<RuleField>("from");
  const [ruleOp, setRuleOp] = useState<RuleOperator>("contains");
  const [ruleVal, setRuleVal] = useState("");
  const [ruleAction, setRuleAction] = useState("move_to_folder");
  const [ruleFolder, setRuleFolder] = useState("");

  // Integration config editor
  const [editingIntegration, setEditingIntegration] = useState<string | null>(null);
  const [integrationDraft, setIntegrationDraft] = useState<Record<string, string>>({});
  const [integrationBusy, setIntegrationBusy] = useState<"test" | "save" | null>(null);

  useEffect(() => {
    if (settingsModal.open && settingsModal.tab === "integrations") {
      void loadIntegrations();
    }
  }, [settingsModal.open, settingsModal.tab, loadIntegrations]);

  // Agent config draft
  const [agentDraft, setAgentDraft] = useState<SystemPromptConfig | null>(null);
  const agents = useAgentStore((s) => s.agents);
  const loadAgents = useAgentStore((s) => s.loadAgents);

  useEffect(() => {
    if (!settingsModal.open || settingsModal.tab !== "agent") return;
    setAgentDraft(null);
    void loadAgents();
    if (!agentConfig) {
      tauriMailClient
        .getAgentConfig()
        .then((cfg) => useMailStore.setState({ agentConfig: cfg }))
        .catch(() => {});
    }
  }, [settingsModal.open, settingsModal.tab, loadAgents, agentConfig]);

  // Account form UX
  const [showPass, setShowPass] = useState(false);
  const [connecting, setConnecting] = useState(false);

  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isMac = /Macintosh|Mac OS X/i.test(ua);
  const isWindows = /Windows/i.test(ua);
  const notifGuidance = isMac
    ? "System Settings → Notifications → VeloxMail → Allow Notifications."
    : isWindows
      ? "Settings → System → Notifications → turn on notifications for VeloxMail."
      : "Enable notifications for VeloxMail in your system settings.";

  const handleOpenNotificationSettings = async () => {
    try {
      await tauriMailClient.openNotificationSettings();
    } catch (err) {
      toast.error(`Could not open notification settings: ${err}`);
    }
  };

  // Storage stats
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const [vacuuming, setVacuuming] = useState(false);

  useEffect(() => {
    if (settingsModal.open && settingsModal.tab === "storage") {
      tauriMailClient
        .getStorageStats()
        .then(setStorageStats)
        .catch(() => {});
    }
  }, [settingsModal.open, settingsModal.tab]);

  if (!settingsModal.open) return null;

  const preset = PROVIDER_PRESETS.find((p) => p.id === presetId) ?? PROVIDER_PRESETS[0];
  const activeAgent = agentDraft ?? agentConfig;
  const editingItem = editingIntegration
    ? (integrations.find((it) => it.id === editingIntegration) ?? null)
    : null;
  const editingForm = editingIntegration ? INTEGRATION_FORMS[editingIntegration] : undefined;

  const navItems: { id: SettingsTab; label: string; icon: ReactNode }[] = [
    { id: "accounts", label: "Mail Accounts", icon: <MailPlus className="w-4 h-4" /> },
    { id: "integrations", label: "Integrations", icon: <Plug className="w-4 h-4" /> },
    { id: "rules", label: "Rules Engine", icon: <Filter className="w-4 h-4" /> },
    { id: "agents", label: "Agents", icon: <Bot className="w-4 h-4" /> },
    { id: "agent", label: "AI Auto-Reply", icon: <Sparkles className="w-4 h-4" /> },
    { id: "appearance", label: "Appearance", icon: <Settings className="w-4 h-4" /> },
    { id: "storage", label: "Storage", icon: <HardDrive className="w-4 h-4" /> },
    { id: "updates", label: "Updates", icon: <RefreshCw className="w-4 h-4" /> },
    { id: "shortcuts", label: "Shortcuts", icon: <Keyboard className="w-4 h-4" /> },
  ];

  const handleToggleNotifications = async (enabled: boolean) => {
    setDesktopNotifications(enabled);
    if (enabled) {
      try {
        await tauriMailClient.sendDesktopNotification(
          "VeloxMail",
          "Desktop notifications enabled.",
        );
      } catch {
        // OS may still prompt for permission the first time.
      }
    }
  };

  const handleTestNotification = async () => {
    if (!desktopNotifications) setDesktopNotifications(true);
    try {
      await tauriMailClient.sendDesktopNotification(
        "VeloxMail",
        "Desktop notifications are working.",
      );
    } catch (err) {
      toast.error(`Could not send notification: ${err}`);
    }
  };

  const startIntegrationEdit = (it: IntegrationItem) => {
    setEditingIntegration(it.id);
    setIntegrationDraft({ ...it.config });
  };

  const handleTestIntegration = async (id: string) => {
    setIntegrationBusy("test");
    try {
      const result = await testIntegration(id, integrationDraft);
      if (result.ok) toast.success(result.message);
      else toast.error(result.message);
    } catch (err) {
      toast.error(`Connection test failed: ${err}`);
    } finally {
      setIntegrationBusy(null);
    }
  };

  const handleSaveIntegration = async (it: IntegrationItem) => {
    setIntegrationBusy("save");
    try {
      const result = await testIntegration(it.id, integrationDraft);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      await saveIntegration(it.id, true, integrationDraft);
      toast.success(result.message);
      setEditingIntegration(null);
    } catch (err) {
      toast.error(`Could not save ${it.name}: ${err}`);
    } finally {
      setIntegrationBusy(null);
    }
  };

  const handleDisconnectIntegration = async (it: IntegrationItem) => {
    try {
      await saveIntegration(it.id, false, it.config);
      if (editingIntegration === it.id) setEditingIntegration(null);
      toast.success(`${it.name} disconnected`);
    } catch (err) {
      toast.error(`Could not disconnect ${it.name}: ${err}`);
    }
  };

  const handleRemoveAccount = async (accountId: string, email: string) => {
    if (!window.confirm(`Remove ${email}? This will delete its local mail cache.`)) return;
    try {
      await tauriMailClient.deleteAccount(accountId);
      const next = await tauriMailClient.listAccounts();
      useMailStore.setState({
        accounts: next,
        activeAccountId: next[0]?.id ?? null,
        activeFolderId: null,
        activeMessage: null,
      });
      if (next[0]) await loadAccountData();
      toast.success(`Removed ${email}`);
    } catch (err) {
      toast.error(`Failed to remove account: ${err}`);
    }
  };

  const handleConnectAccount = async () => {
    if (!accEmail.trim()) {
      toast.error("Please enter an email address");
      return;
    }
    const cleanPass =
      preset.id === "gmail" || preset.id === "icloud" || preset.id === "yahoo"
        ? accPass.replace(/\s+/g, "")
        : accPass;

    setConnecting(true);
    try {
      const acc = await tauriMailClient.createAccount({
        name: accName.trim() || preset.label,
        email: accEmail.trim(),
        kind: preset.kind,
        imap_host: preset.kind === "imap_smtp" ? customImapHost || preset.imapHost : null,
        imap_port: preset.kind === "imap_smtp" ? preset.imapPort : null,
        smtp_host: preset.kind === "imap_smtp" ? customSmtpHost || preset.smtpHost : null,
        smtp_port: preset.kind === "imap_smtp" ? preset.smtpPort : null,
        username: accEmail.trim(),
        password: cleanPass || null,
        use_tls: true,
      });
      const nextAccounts = await tauriMailClient.listAccounts();
      useMailStore.setState({
        accounts: nextAccounts,
        activeAccountId: acc.id,
        activeFolderId: null,
      });
      setAccName("");
      setAccEmail("");
      setAccPass("");
      closeSettings();
      await loadAccountData();
      toast.success(`Connected ${acc.email}`);
      // The backend already spawns the watcher + full sync on account creation.
    } catch (err) {
      toast.error(`Failed to add account: ${err}`);
    } finally {
      setConnecting(false);
    }
  };

  const handleCreateRule = async () => {
    if (!activeAccountId || !ruleName.trim() || !ruleVal.trim()) return;
    const targetFolderId = ruleFolder || folders[0]?.id;
    let action: RuleAction;
    if (ruleAction === "move_to_folder" && targetFolderId) {
      action = { type: "move_to_folder", folder_id: targetFolderId };
    } else if (ruleAction === "mark_as_read") {
      action = { type: "mark_as_read" };
    } else if (ruleAction === "star") {
      action = { type: "star" };
    } else {
      action = { type: "delete" };
    }

    await tauriMailClient.createRule({
      account_id: activeAccountId,
      name: ruleName.trim(),
      enabled: true,
      priority: 10,
      match_mode: "all",
      conditions: [{ field: ruleField, operator: ruleOp, value: ruleVal.trim() }],
      actions: [action],
    });
    setRuleName("");
    setRuleVal("");
    await refreshRules();
    toast.success("Rule created");
  };

  return (
    <div
      style={{ zIndex }}
      onPointerDownCapture={raise}
      className="fixed inset-0 bg-black/35 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={closeSettings}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="glass-modal w-[780px] max-w-[95vw] h-[560px] max-h-[90vh] rounded-2xl flex overflow-hidden shadow-2xl"
      >
        {/* Left Tab Sidebar */}
        <div className="w-52 border-r border-[var(--border-ring)] p-3 flex flex-col gap-1 bg-[var(--bg-surface-strong)]/40">
          <div className="px-2.5 py-2 text-xs font-semibold text-[var(--espresso)] tracking-tight">
            Workspace &amp; Settings
          </div>
          {navItems.map((n) => (
            <button
              key={n.id}
              onClick={() => openSettings(n.id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors ${
                settingsModal.tab === n.id
                  ? "bg-[var(--bg-selected)] text-[var(--espresso)] font-semibold"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              {n.icon}
              <span>{n.label}</span>
            </button>
          ))}
        </div>

        {/* Right Content */}
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--border-ring)] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--espresso)]">
              {navItems.find((n) => n.id === settingsModal.tab)?.label}
            </h2>
            <button
              onClick={closeSettings}
              aria-label="Close settings"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5">
            {settingsModal.tab === "accounts" && (
              <div className="flex flex-col gap-4">
                {/* Connected accounts */}
                {accounts.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Connected accounts
                    </div>
                    {accounts.map((a) => {
                      const isActive = a.id === activeAccountId;
                      return (
                        <div
                          key={a.id}
                          className={`flex items-center gap-3 rounded-xl p-2.5 border transition-colors ${
                            isActive
                              ? "border-[var(--accent)] bg-[var(--bg-selected)]"
                              : "border-[var(--border-ring)] bg-[var(--bg-surface-strong)]"
                          }`}
                        >
                          <span className="w-9 h-9 rounded-full bg-white border border-black/5 shadow-sm flex items-center justify-center shrink-0">
                            <BrandIcon id={providerForAccount(a)} size={20} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-semibold text-[var(--espresso)] truncate">
                                {a.name}
                              </span>
                              {isActive && (
                                <span className="text-[9.5px] px-1.5 py-0.5 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] font-medium">
                                  Active
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] truncate">
                              {a.email}
                            </div>
                          </div>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--sand)] text-[var(--espresso)] shrink-0">
                            {providerLabel(providerForAccount(a))}
                          </span>
                          <button
                            onClick={() => handleRemoveAccount(a.id, a.email)}
                            aria-label={`Remove ${a.email}`}
                            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)] shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Add account */}
                <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border-ring)] bg-[var(--bg-surface-strong)]/50 p-3.5">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-[var(--espresso)]">
                      Add mail account
                    </div>
                    <span className="text-[10px] text-[var(--text-muted)] uppercase tracking-wide">
                      IMAP / SMTP
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {PROVIDER_PRESETS.map((p) => {
                      const selected = presetId === p.id;
                      return (
                        <button
                          key={p.id}
                          onClick={() => setPresetId(p.id)}
                          className={`relative flex items-center gap-2 py-2 px-2.5 rounded-xl text-[11.5px] font-medium border transition-all ${
                            selected
                              ? "bg-[var(--bg-selected)] border-[var(--accent)] text-[var(--espresso)] shadow-xs"
                              : "bg-[var(--bg-surface-strong)] border-[var(--border-ring)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                          }`}
                        >
                          <span className="w-7 h-7 rounded-lg bg-white border border-black/5 shadow-sm flex items-center justify-center shrink-0">
                            <BrandIcon id={p.id} size={18} />
                          </span>
                          <span className="truncate">{p.label}</span>
                          {selected && (
                            <Check className="w-3 h-3 text-[var(--accent)] ml-auto shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="rounded-xl p-3 bg-[var(--sand)]/55 border border-[var(--border-ring)] text-[11px] text-[var(--espresso)] flex flex-col gap-2">
                    <p className="leading-relaxed">{preset.hint}</p>
                    {preset.authUrl && (
                      <button
                        onClick={() =>
                          tauriMailClient.openAuthWindow(
                            preset.authUrl!,
                            `${preset.label} — App Password`,
                          )
                        }
                        className="self-start px-3 py-1.5 rounded-lg bg-[var(--espresso)] text-[var(--accent-fg)] font-medium flex items-center gap-1.5 cursor-pointer hover:opacity-95"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        {preset.authBtnLabel}
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                        Display Name
                      </label>
                      <input
                        value={accName}
                        onChange={(e) => setAccName(e.target.value)}
                        placeholder="Work / Personal"
                        className="rounded-xl px-3 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--mocha)]"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                        Email Address
                      </label>
                      <input
                        value={accEmail}
                        onChange={(e) => setAccEmail(e.target.value)}
                        placeholder="you@gmail.com"
                        className="rounded-xl px-3 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--mocha)]"
                      />
                    </div>
                  </div>

                  {preset.kind === "imap_smtp" && (
                    <>
                      <div className="flex flex-col gap-1">
                        <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                          {preset.id === "gmail" || preset.id === "icloud" || preset.id === "yahoo"
                            ? "App Password"
                            : "Password / App Password"}
                        </label>
                        <div className="relative">
                          <input
                            type={showPass ? "text" : "password"}
                            value={accPass}
                            onChange={(e) => setAccPass(e.target.value)}
                            placeholder="Paste your app password..."
                            className="w-full rounded-xl pl-3 pr-9 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--mocha)]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPass((v) => !v)}
                            aria-label={showPass ? "Hide password" : "Show password"}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                          >
                            {showPass ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                      {preset.id === "custom" && (
                        <div className="grid grid-cols-2 gap-3">
                          <div className="flex flex-col gap-1">
                            <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                              IMAP Host
                            </label>
                            <input
                              value={customImapHost}
                              onChange={(e) => setCustomImapHost(e.target.value)}
                              placeholder="imap.example.com"
                              className="rounded-xl px-3 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--mocha)]"
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                              SMTP Host
                            </label>
                            <input
                              value={customSmtpHost}
                              onChange={(e) => setCustomSmtpHost(e.target.value)}
                              placeholder="smtp.example.com"
                              className="rounded-xl px-3 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--mocha)]"
                            />
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  <button
                    onClick={handleConnectAccount}
                    disabled={connecting}
                    className="mt-1 w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[var(--espresso)] text-[var(--accent-fg)] text-xs font-semibold hover:opacity-95 disabled:opacity-60 cursor-pointer"
                  >
                    {connecting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Connecting...
                      </>
                    ) : (
                      <>
                        <Plug className="w-3.5 h-3.5" /> Connect &amp; Sync
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {settingsModal.tab === "integrations" && (
              <div className="flex flex-col gap-3">
                <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                  Connect your tools to VeloxMail. Connected services can react to incoming mail and
                  share context with the composer and AI agent.
                </p>

                <div className="grid grid-cols-2 gap-3">
                  {integrations.map((it) => (
                    <div
                      key={it.id}
                      className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex flex-col gap-3 hover:border-[var(--mocha)]/40 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-9 h-9 rounded-xl bg-white border border-black/5 shadow-sm flex items-center justify-center shrink-0">
                            <BrandIcon id={it.id} size={20} />
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[var(--espresso)] truncate">
                              {it.name}
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  it.connected ? "bg-[var(--success)]" : "bg-[var(--text-muted)]"
                                }`}
                              />
                              <span className="text-[10px] text-[var(--text-muted)]">
                                {it.connected ? "Connected" : "Not connected"}
                              </span>
                            </div>
                          </div>
                        </div>
                        <Toggle
                          checked={it.connected}
                          onChange={() => {
                            if (it.connected) void handleDisconnectIntegration(it);
                            else startIntegrationEdit(it);
                          }}
                        />
                      </div>

                      <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed line-clamp-2">
                        {it.description}
                      </p>

                      <div className="flex flex-wrap gap-1">
                        {it.scopes.map((scope) => (
                          <span
                            key={scope}
                            className="text-[9.5px] px-1.5 py-0.5 rounded-md bg-[var(--sand)]/70 text-[var(--espresso)] font-mono"
                          >
                            {scope}
                          </span>
                        ))}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => {
                            if (it.connected) void handleDisconnectIntegration(it);
                            else startIntegrationEdit(it);
                          }}
                          className={`flex-1 py-1.5 rounded-xl text-[11.5px] font-medium transition-colors ${
                            it.connected
                              ? "border border-[var(--border-ring)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                              : "bg-[var(--espresso)] text-[var(--accent-fg)] hover:opacity-95"
                          }`}
                        >
                          {it.connected ? "Disconnect" : "Connect"}
                        </button>
                        {it.connected && (
                          <button
                            onClick={() => startIntegrationEdit(it)}
                            className="px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium border border-[var(--border-ring)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                          >
                            Configure
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {editingItem && editingForm && (
                  <div className="rounded-2xl p-3.5 bg-[var(--bg-selected)] border border-[var(--accent)]/50 flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-8 h-8 rounded-lg bg-white border border-black/5 shadow-sm flex items-center justify-center shrink-0">
                          <BrandIcon id={editingItem.id} size={18} />
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--espresso)]">
                            {editingItem.name}
                          </div>
                          <div className="text-[10.5px] text-[var(--text-secondary)]">
                            Credentials are stored locally on this device
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {editingForm.docsUrl && (
                          <button
                            onClick={() =>
                              void tauriMailClient.openExternalUrl(editingForm.docsUrl as string)
                            }
                            className="px-2.5 py-1 rounded-lg text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] flex items-center gap-1"
                          >
                            <ExternalLink className="w-3 h-3" /> Docs
                          </button>
                        )}
                        <button
                          onClick={() => setEditingIntegration(null)}
                          aria-label="Close integration setup"
                          className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                      {editingForm.hint}
                    </p>

                    <div className="grid grid-cols-2 gap-2.5">
                      {editingForm.fields.map((field) => (
                        <label key={field.key} className="flex flex-col gap-1 min-w-0">
                          <span className="text-[10.5px] font-medium text-[var(--text-secondary)]">
                            {field.label}
                          </span>
                          <input
                            type={field.secret ? "password" : "text"}
                            value={integrationDraft[field.key] ?? ""}
                            onChange={(e) =>
                              setIntegrationDraft((prev) => ({
                                ...prev,
                                [field.key]: e.target.value,
                              }))
                            }
                            placeholder={field.placeholder}
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            className="rounded-xl px-2.5 py-1.5 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--mocha)] min-w-0"
                          />
                        </label>
                      ))}
                    </div>

                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => setEditingIntegration(null)}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() => void handleTestIntegration(editingItem.id)}
                        disabled={integrationBusy !== null}
                        className="px-3 py-1.5 rounded-xl text-[11px] font-medium border border-[var(--border-ring)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {integrationBusy === "test" && <Loader2 className="w-3 h-3 animate-spin" />}
                        Test connection
                      </button>
                      <button
                        onClick={() => void handleSaveIntegration(editingItem)}
                        disabled={integrationBusy !== null}
                        className="px-3 py-1.5 rounded-xl text-[11px] font-medium bg-[var(--espresso)] text-[var(--accent-fg)] hover:opacity-95 flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {integrationBusy === "save" && <Loader2 className="w-3 h-3 animate-spin" />}
                        Save &amp; Connect
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {settingsModal.tab === "rules" && (
              <div className="flex flex-col gap-4">
                <div className="overflow-hidden rounded-2xl border border-[var(--border-ring)] bg-[var(--bg-surface-strong)]">
                  <div className="px-3.5 py-2.5 border-b border-[var(--border-ring)] flex items-center justify-between">
                    <span className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      <Filter className="w-3.5 h-3.5" /> Active rules
                    </span>
                    <span className="text-[10.5px] text-[var(--text-muted)]">
                      {rules.length} total
                    </span>
                  </div>
                  {rules.length === 0 ? (
                    <p className="p-3.5 text-[11.5px] text-[var(--text-muted)]">
                      No rules yet. Create one below to auto-sort incoming mail.
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--border-ring)]">
                      {rules.map((r) => (
                        <div key={r.id} className="p-3 flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[var(--espresso)] truncate">
                              {r.name}
                            </div>
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              {r.conditions.map((c, i) => (
                                <span
                                  key={i}
                                  className="text-[10px] px-1.5 py-0.5 rounded-md bg-[var(--sand)]/70 text-[var(--espresso)] font-mono"
                                >
                                  {c.field} {c.operator} "{c.value}"
                                </span>
                              ))}
                              <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-[var(--bg-selected)] text-[var(--espresso)]">
                                → {r.actions.map((a) => a.type.replace(/_/g, " ")).join(", ")}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Toggle
                              checked={r.enabled}
                              onChange={async () => {
                                await tauriMailClient.toggleRule(r.id, !r.enabled);
                                await refreshRules();
                              }}
                            />
                            <Tooltip label="Delete rule" side="top" className="inline-flex">
                              <button
                                onClick={async () => {
                                  await tauriMailClient.deleteRule(r.id);
                                  await refreshRules();
                                }}
                                aria-label="Delete rule"
                                className="p-1.5 rounded-lg text-[var(--danger)] hover:bg-[var(--bg-hover)]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </Tooltip>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex flex-col gap-3">
                  <div className="text-xs font-semibold text-[var(--espresso)]">Create rule</div>
                  <input
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    placeholder="Rule name (e.g. Auto-label GitHub)"
                    className="rounded-xl px-3 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:outline-none focus-visible:outline-none transition-colors focus:border-[var(--mocha)]"
                  />
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    When
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <select
                      value={ruleField}
                      onChange={(e) => setRuleField(e.target.value as RuleField)}
                      className="rounded-xl px-2 py-1.5 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)]"
                    >
                      <option value="from">From</option>
                      <option value="subject">Subject</option>
                      <option value="body">Body</option>
                      <option value="to">To</option>
                    </select>
                    <select
                      value={ruleOp}
                      onChange={(e) => setRuleOp(e.target.value as RuleOperator)}
                      className="rounded-xl px-2 py-1.5 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)]"
                    >
                      <option value="contains">Contains</option>
                      <option value="equals">Equals</option>
                      <option value="starts_with">Starts With</option>
                      <option value="regex">Regex</option>
                    </select>
                    <input
                      value={ruleVal}
                      onChange={(e) => setRuleVal(e.target.value)}
                      placeholder="Match text..."
                      className="rounded-xl px-2.5 py-1.5 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:outline-none focus-visible:outline-none"
                    />
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Then
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={ruleAction}
                      onChange={(e) => setRuleAction(e.target.value)}
                      className="rounded-xl px-2 py-1.5 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)]"
                    >
                      <option value="move_to_folder">Move to Folder</option>
                      <option value="mark_as_read">Mark as Read</option>
                      <option value="star">Star</option>
                      <option value="delete">Delete</option>
                    </select>
                    <select
                      value={ruleFolder || folders[0]?.id || ""}
                      onChange={(e) => setRuleFolder(e.target.value)}
                      className="rounded-xl px-2 py-1.5 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)]"
                    >
                      {folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex justify-end">
                    <button
                      onClick={handleCreateRule}
                      disabled={!ruleName.trim() || !ruleVal.trim()}
                      className="px-3.5 py-1.5 rounded-xl bg-[var(--espresso)] text-[var(--accent-fg)] text-xs font-medium hover:opacity-95 disabled:opacity-40"
                    >
                      Save Rule
                    </button>
                  </div>
                </div>
              </div>
            )}

            {settingsModal.tab === "agents" && <AgentsSettings />}

            {settingsModal.tab === "agent" && activeAgent && (
              <div className="flex flex-col gap-4">
                <div className="rounded-2xl p-3.5 bg-[var(--bg-selected)] border border-[var(--border-ring)] flex items-start gap-3">
                  <span className="w-8 h-8 rounded-xl bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </span>
                  <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                    Agentic Auto-Reply via ACP (
                    <code className="text-[var(--espresso)]">crates/mail-agent-acp</code>). When
                    enabled with an installed agent selected, incoming mail spawns an agent turn
                    that inspects mail through MCP tools and creates a draft via{" "}
                    <code className="text-[var(--espresso)]">create_draft</code>.
                  </p>
                </div>

                <SettingRow
                  icon={<Bot className="w-4 h-4" />}
                  title="ACP Agent"
                  description="Agent used to process incoming mail (install/manage in Settings → Agents)."
                >
                  <Combobox
                    value={activeAgent.agent_id ?? ""}
                    onChange={(v) => setAgentDraft({ ...activeAgent, agent_id: v || null })}
                    ariaLabel="ACP Agent"
                    placeholder="Not selected"
                    icon={<Bot className="w-3 h-3" />}
                    options={agents.map((a) => ({
                      value: a.id,
                      label: `${a.name}${a.status === "ready" ? "" : " (not installed)"}`,
                      icon: <Bot className="w-3 h-3" />,
                      iconClass: "combo-ico combo-ico-agent",
                    }))}
                  />
                </SettingRow>

                <SettingRow
                  icon={<ShieldAlert className="w-4 h-4" />}
                  title="Permission policy"
                  description="Ask: approve agent actions in chat. Auto: auto-approve allow_once and log to audit."
                >
                  <Combobox
                    value={activeAgent.permission_policy === "auto" ? "auto" : "ask"}
                    onChange={(v) => setAgentDraft({ ...activeAgent, permission_policy: v })}
                    ariaLabel="Permission policy"
                    searchable={false}
                    options={[
                      { value: "ask", label: "Ask" },
                      { value: "auto", label: "Auto" },
                    ]}
                  />
                </SettingRow>

                <SettingRow
                  icon={<Sparkles className="w-4 h-4" />}
                  title="Enable Agentic Auto-Reply"
                  description="When enabled with an installed ACP agent selected, incoming mail is processed by the agent and drafted for review."
                >
                  <Toggle
                    checked={activeAgent.enabled}
                    onChange={(v) => setAgentDraft({ ...activeAgent, enabled: v })}
                  />
                </SettingRow>

                <SettingRow
                  icon={<Send className="w-4 h-4" />}
                  title="Auto-send replies"
                  description="Send drafted replies automatically instead of leaving them as drafts."
                >
                  <Toggle
                    checked={activeAgent.auto_send}
                    onChange={(v) => setAgentDraft({ ...activeAgent, auto_send: v })}
                  />
                </SettingRow>

                <SettingRow
                  icon={<ShieldAlert className="w-4 h-4" />}
                  title="Require approval for external"
                  description="Hold auto-replies to recipients outside your domain for manual approval."
                >
                  <Toggle
                    checked={activeAgent.require_approval_for_external}
                    onChange={(v) =>
                      setAgentDraft({ ...activeAgent, require_approval_for_external: v })
                    }
                  />
                </SettingRow>

                <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex flex-col gap-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                        Persona
                      </label>
                      <input
                        value={activeAgent.persona}
                        onChange={(e) => setAgentDraft({ ...activeAgent, persona: e.target.value })}
                        placeholder="e.g. Friendly support assistant"
                        className="rounded-xl px-3 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:outline-none focus-visible:outline-none transition-colors focus:border-[var(--mocha)]"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                        Tone
                      </label>
                      <input
                        value={activeAgent.tone}
                        onChange={(e) => setAgentDraft({ ...activeAgent, tone: e.target.value })}
                        placeholder="e.g. Concise and professional"
                        className="rounded-xl px-3 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:outline-none focus-visible:outline-none transition-colors focus:border-[var(--mocha)]"
                      />
                    </div>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                      System Prompt
                    </label>
                    <textarea
                      rows={5}
                      value={activeAgent.system_prompt}
                      onChange={(e) =>
                        setAgentDraft({ ...activeAgent, system_prompt: e.target.value })
                      }
                      placeholder="Describe how the assistant should behave..."
                      className="rounded-xl px-3 py-2 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:outline-none focus-visible:outline-none resize-none leading-relaxed transition-colors focus:border-[var(--mocha)]"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                      Max tokens
                      <input
                        type="number"
                        value={activeAgent.max_tokens}
                        onChange={(e) =>
                          setAgentDraft({ ...activeAgent, max_tokens: Number(e.target.value) || 0 })
                        }
                        className="w-20 rounded-lg px-2 py-1 text-xs bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] text-[var(--text-primary)] outline-none focus:outline-none focus-visible:outline-none"
                      />
                    </label>
                    <button
                      onClick={async () => {
                        if (activeAgent.enabled && !activeAgent.agent_id?.trim()) {
                          toast.error("Select an ACP agent before enabling auto-reply");
                          return;
                        }
                        try {
                          const saved = await tauriMailClient.updateAgentConfig(activeAgent);
                          useMailStore.setState({ agentConfig: saved });
                          setAgentDraft(null);
                          toast.success("Agentic Harness config saved");
                        } catch (err) {
                          toast.error(`Could not save auto-reply config: ${err}`);
                        }
                      }}
                      className="px-4 py-2 rounded-xl bg-[var(--espresso)] text-[var(--accent-fg)] text-xs font-medium hover:opacity-95"
                    >
                      Save Harness Config
                    </button>
                  </div>
                </div>
              </div>
            )}

            {settingsModal.tab === "appearance" && (
              <div className="flex flex-col gap-4">
                {/* Theme preview cards */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    <Palette className="w-3.5 h-3.5" /> Theme
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    {(
                      [
                        {
                          id: "light",
                          label: "Paper & Coffee",
                          icon: <Sun className="w-3.5 h-3.5" />,
                          bg: "#FBF8F4",
                          panel: "#FFFFFF",
                          accent: "#A47C5B",
                        },
                        {
                          id: "dark",
                          label: "Deep Cocoa",
                          icon: <Moon className="w-3.5 h-3.5" />,
                          bg: "#1F1915",
                          panel: "#342A23",
                          accent: "#C49A76",
                        },
                      ] as const
                    ).map((t) => {
                      const selected = theme === t.id;
                      return (
                        <button
                          key={t.id}
                          onClick={() => setTheme(t.id)}
                          className={`text-left rounded-2xl p-2.5 border-2 transition-all ${
                            selected
                              ? "border-[var(--accent)] bg-[var(--bg-selected)]"
                              : "border-[var(--border-ring)] hover:border-[var(--mocha)]/40"
                          }`}
                        >
                          <div
                            className="h-16 rounded-xl overflow-hidden flex flex-col p-1.5 gap-1 border border-black/5"
                            style={{ background: t.bg }}
                          >
                            <div className="flex gap-1">
                              <div
                                className="w-1/4 h-full rounded-md"
                                style={{ background: t.panel }}
                              />
                              <div className="flex-1 flex flex-col gap-1">
                                <div
                                  className="h-2 rounded-full"
                                  style={{ background: t.accent, opacity: 0.85 }}
                                />
                                <div
                                  className="h-1.5 rounded-full w-3/4"
                                  style={{ background: t.accent, opacity: 0.35 }}
                                />
                                <div
                                  className="h-1.5 rounded-full w-1/2"
                                  style={{ background: t.accent, opacity: 0.25 }}
                                />
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center justify-between mt-2 px-0.5">
                            <span className="text-[11.5px] font-medium text-[var(--espresso)] flex items-center gap-1.5">
                              {t.icon} {t.label}
                            </span>
                            {selected && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    <Palette className="w-3.5 h-3.5" /> Accent color
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {PALETTES.map((p) => {
                      const selected = palette === p.id;
                      const swatch = theme === "dark" ? p.dark : p.light;
                      return (
                        <button
                          key={p.id}
                          onClick={() => setPalette(p.id)}
                          className={`flex items-center gap-2 rounded-xl p-2 border transition-all ${
                            selected
                              ? "border-[var(--accent)] bg-[var(--bg-selected)]"
                              : "border-[var(--border-ring)] hover:bg-[var(--bg-hover)]"
                          }`}
                        >
                          <span
                            className="w-5 h-5 rounded-full shrink-0"
                            style={{
                              background: swatch.accent,
                              boxShadow: `0 0 0 2px ${swatch.sand}`,
                            }}
                          />
                          <span className="text-[11px] font-medium text-[var(--espresso)] flex-1 text-left">
                            {p.name}
                          </span>
                          {selected && <Check className="w-3 h-3 text-[var(--accent)]" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <SettingRow
                  icon={<LayoutList className="w-4 h-4" />}
                  title="Message Density"
                  description="Comfortable shows preview snippets; Compact fits more rows."
                >
                  <div className="flex gap-1 p-0.5 rounded-xl bg-[var(--bg-hover)] border border-[var(--border-ring)]">
                    {(["comfortable", "compact"] as const).map((d) => (
                      <button
                        key={d}
                        onClick={() => setDensity(d)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] capitalize transition-colors ${
                          density === d
                            ? "bg-[var(--bg-surface-strong)] text-[var(--espresso)] font-semibold shadow-xs"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </SettingRow>

                <SettingRow
                  icon={<Bell className="w-4 h-4" />}
                  title="Desktop Notifications"
                  description="Show a native notification when new mail arrives — even while VeloxMail is hidden in the tray."
                >
                  <Toggle checked={desktopNotifications} onChange={handleToggleNotifications} />
                </SettingRow>

                <SettingRow
                  icon={<Bell className="w-4 h-4" />}
                  title="In-app mail toasts"
                  description="Show a toast when new mail arrives. Turn off if native notifications are enough."
                >
                  <Toggle checked={mailToasts} onChange={setMailToasts} />
                </SettingRow>

                <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex items-center justify-between gap-3">
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    {notifGuidance}
                  </p>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={handleTestNotification}
                      className="px-3 py-1.5 rounded-xl text-[11px] font-medium bg-[var(--espresso)] text-[var(--accent-fg)] hover:opacity-95"
                    >
                      Send test
                    </button>
                    <button
                      onClick={handleOpenNotificationSettings}
                      className="px-3 py-1.5 rounded-xl text-[11px] font-medium border border-[var(--border-ring)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Settings
                    </button>
                  </div>
                </div>

                <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex flex-col gap-2">
                  <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    <PenLine className="w-3.5 h-3.5" /> Signature
                  </div>
                  <textarea
                    value={signature}
                    onChange={(e) => setSignature(e.target.value)}
                    rows={4}
                    placeholder="Your name, title, phone…"
                    className="rounded-xl px-3 py-2 text-xs bg-[var(--bg-surface)] border border-[var(--border-ring)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] resize-none outline-none focus:outline-none focus-visible:outline-none leading-relaxed"
                  />
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    Added automatically to new emails and replies.
                  </p>
                </div>
              </div>
            )}

            {settingsModal.tab === "storage" && (
              <div className="flex flex-col gap-4">
                {!storageStats ? (
                  <div className="text-xs text-[var(--text-muted)] flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading storage info…
                  </div>
                ) : (
                  <>
                    <div className="rounded-2xl p-4 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          Local database size
                        </div>
                        <div className="text-2xl font-semibold text-[var(--espresso)] mt-1 tracking-tight">
                          {formatBytes(storageStats.db_size_bytes)}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                          Reclaimable: {formatBytes(storageStats.free_bytes)} · page size{" "}
                          {formatBytes(storageStats.page_size)}
                        </div>
                      </div>
                      <span className="w-12 h-12 rounded-2xl bg-[var(--sand)] text-[var(--espresso)] flex items-center justify-center shrink-0">
                        <HardDrive className="w-5 h-5" />
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)]">
                        <div className="text-[10.5px] uppercase tracking-wider text-[var(--text-muted)]">
                          Messages
                        </div>
                        <div className="text-lg font-semibold text-[var(--espresso)] mt-0.5">
                          {storageStats.message_count.toLocaleString()}
                        </div>
                      </div>
                      <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)]">
                        <div className="text-[10.5px] uppercase tracking-wider text-[var(--text-muted)]">
                          Attachments
                        </div>
                        <div className="text-lg font-semibold text-[var(--espresso)] mt-0.5">
                          {storageStats.attachment_count.toLocaleString()}
                          <span className="text-[11px] font-normal text-[var(--text-secondary)] ml-1.5">
                            {formatBytes(storageStats.attachment_bytes)}
                          </span>
                        </div>
                      </div>
                      <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)]">
                        <div className="text-[10.5px] uppercase tracking-wider text-[var(--text-muted)]">
                          Accounts
                        </div>
                        <div className="text-lg font-semibold text-[var(--espresso)] mt-0.5">
                          {storageStats.account_count}
                        </div>
                      </div>
                      <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)]">
                        <div className="text-[10.5px] uppercase tracking-wider text-[var(--text-muted)]">
                          Folders
                        </div>
                        <div className="text-lg font-semibold text-[var(--espresso)] mt-0.5">
                          {storageStats.folder_count}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--espresso)]">
                          Compact database
                        </div>
                        <div className="text-[11.5px] text-[var(--text-secondary)] mt-0.5">
                          Reclaims free pages after deletes and shrinks the file (VACUUM).
                        </div>
                      </div>
                      <button
                        onClick={async () => {
                          setVacuuming(true);
                          try {
                            const s = await tauriMailClient.vacuumDatabase();
                            setStorageStats(s);
                            toast.success("Database compacted");
                          } catch (err) {
                            toast.error(`Compaction failed: ${err}`);
                          } finally {
                            setVacuuming(false);
                          }
                        }}
                        disabled={vacuuming}
                        className="shrink-0 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[var(--espresso)] text-[var(--accent-fg)] flex items-center gap-1.5 hover:opacity-95 disabled:opacity-50"
                      >
                        {vacuuming ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Compacting…
                          </>
                        ) : (
                          <>
                            <Trash2 className="w-3.5 h-3.5" /> Compact
                          </>
                        )}
                      </button>
                    </div>

                    <div className="rounded-2xl p-3.5 bg-[var(--bg-surface-strong)] border border-[var(--border-ring)] flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--espresso)]">
                          Sync all mail
                        </div>
                        <div className="text-[11.5px] text-[var(--text-secondary)] mt-0.5">
                          Fetch your entire inbox history (not just recent mail) in the background.
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          if (!activeAccountId) return;
                          tauriMailClient
                            .syncFull(activeAccountId)
                            .then(() => toast.success("Full sync started"))
                            .catch((err) => toast.error(`Full sync failed: ${err}`));
                        }}
                        disabled={!activeAccountId}
                        className="shrink-0 px-3.5 py-1.5 rounded-xl text-xs font-medium border border-[var(--border-ring)] text-[var(--text-secondary)] flex items-center gap-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-50"
                      >
                        <MailPlus className="w-3.5 h-3.5" /> Sync all
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {settingsModal.tab === "updates" && <UpdatesSettings />}

            {settingsModal.tab === "shortcuts" && (
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <Keyboard className="w-3.5 h-3.5" /> Keyboard shortcuts
                </div>
                <div className="rounded-2xl border border-[var(--border-ring)] bg-[var(--bg-surface-strong)] overflow-hidden divide-y divide-[var(--border-ring)]">
                  {[
                    ["Cmd/Ctrl + K", "Open Command Palette"],
                    ["Cmd/Ctrl + N", "Compose new email"],
                    ["Cmd/Ctrl + Shift + A", "Open Mail Agent"],
                    ["r", "Reply to active email"],
                    ["/", "Focus search bar"],
                    ["e", "Archive active email"],
                    ["?", "Open Shortcuts dialog"],
                    ["Esc", "Close menus and dialogs"],
                    ["Shift + Click", "Select a range of messages"],
                    ["Right Click", "Open message actions"],
                  ].map(([key, desc]) => (
                    <div
                      key={key}
                      className="flex items-center justify-between px-3.5 py-2.5 text-xs"
                    >
                      <span className="text-[var(--text-secondary)]">{desc}</span>
                      <kbd className="px-2 py-0.5 rounded-lg bg-[var(--sand)] text-[var(--espresso)] font-mono text-[10.5px] border border-[var(--border-ring)]">
                        {key}
                      </kbd>
                    </div>
                  ))}
                </div>
                <div className="flex items-start gap-2.5 rounded-2xl p-3.5 bg-[var(--bg-selected)] border border-[var(--border-ring)] text-[11.5px] text-[var(--text-secondary)]">
                  <Keyboard className="w-4 h-4 text-[var(--espresso)] shrink-0 mt-0.5" />
                  <span>
                    Shortcuts work anywhere in the app except while typing in an input. Press{" "}
                    <kbd className="px-1 py-0.5 rounded bg-[var(--sand)] text-[var(--espresso)] font-mono text-[10px]">
                      ?
                    </kbd>{" "}
                    anytime to bring this list up.
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
