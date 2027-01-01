import { invoke } from "@tauri-apps/api/core";
import type { MailClient } from "../lib/mailClient";
import type {
  Account,
  AgentAttachmentInput,
  AgentAuditEntry,
  AgentInfo,
  AgentSessionStart,
  ComposeAttachment,
  ComposeEmailInput,
  Contact,
  CreateAccountInput,
  CreateRuleInput,
  Folder,
  IntegrationActionResult,
  IntegrationRecord,
  IntegrationTestResult,
  MailRule,
  MessageDetail,
  MessageSummary,
  ScheduledMessage,
  StorageStats,
  SystemPromptConfig,
} from "../types";

export const tauriMailClient: MailClient = {
  getWsUrl: () => invoke<string>("get_ws_url"),
  openAuthWindow: (url, title) => invoke<void>("open_auth_window", { url, title }),
  openExternalUrl: (url) => invoke<void>("open_external_url", { url }),
  openNotificationSettings: () => invoke<void>("open_notification_settings"),
  sendDesktopNotification: (title, body, messageId) =>
    invoke<void>("send_desktop_notification", { title, body, messageId: messageId ?? null }),
  saveAttachment: (attachmentId) => invoke<string>("save_attachment", { attachmentId }),
  getAttachment: (attachmentId) => invoke<ComposeAttachment>("get_attachment", { attachmentId }),

  listAccounts: () => invoke<Account[]>("list_accounts"),
  createAccount: (input: CreateAccountInput) => invoke<Account>("create_account", { input }),
  deleteAccount: (accountId: string) => invoke<void>("delete_account", { accountId }),
  syncAccount: (accountId: string) => invoke<number>("sync_account", { accountId }),
  syncFull: (accountId: string) => invoke<void>("sync_full", { accountId }),
  syncAllFull: () => invoke<number>("sync_all_full"),
  syncFolder: (accountId: string, folderId: string) =>
    invoke<void>("sync_folder", { accountId, folderId }),
  syncAccountFolders: (accountId: string) => invoke<void>("sync_account_folders", { accountId }),

  listFolders: (accountId: string) => invoke<Folder[]>("list_folders", { accountId }),
  createFolder: (accountId: string, name: string) =>
    invoke<Folder>("create_folder", { accountId, name }),
  renameFolder: (accountId: string, folderId: string, newName: string) =>
    invoke<void>("rename_folder", { accountId, folderId, newName }),
  deleteFolder: (accountId: string, folderId: string) =>
    invoke<void>("delete_folder", { accountId, folderId }),

  listMessages: (params) =>
    invoke<MessageSummary[]>("list_messages", {
      accountId: params.accountId,
      folderId: params.folderId ?? null,
      starredOnly: params.starredOnly ?? false,
      unreadOnly: params.unreadOnly ?? false,
      limit: params.limit ?? 150,
      offset: params.offset ?? 0,
    }),

  searchMessages: (accountId, query) =>
    invoke<MessageSummary[]>("search_messages", { accountId, query }),
  listThreadMessages: (threadId) => invoke<MessageSummary[]>("list_thread_messages", { threadId }),
  listContacts: (accountId) => invoke<Contact[]>("list_contacts", { accountId }),
  createScheduledMessage: (input) =>
    invoke<ScheduledMessage>("create_scheduled_message", { input }),
  listScheduledMessages: (accountId) =>
    invoke<ScheduledMessage[]>("list_scheduled_messages", { accountId }),
  getScheduledAttachments: (id) => invoke<ComposeAttachment[]>("get_scheduled_attachments", { id }),
  updateScheduledMessage: (input) =>
    invoke<ScheduledMessage>("update_scheduled_message", { input }),
  deleteScheduledMessage: (id, accountId) =>
    invoke<void>("delete_scheduled_message", { id, accountId }),
  getMessage: (messageId) => invoke<MessageDetail>("get_message", { messageId }),

  setMessagesRead: (accountId, messageIds, isRead) =>
    invoke("set_messages_read", { accountId, messageIds, isRead }),
  markFolderAllRead: (accountId, folderId) =>
    invoke<number>("mark_folder_all_read", { accountId, folderId }),
  setMessagesStarred: (accountId, messageIds, isStarred) =>
    invoke("set_messages_starred", { accountId, messageIds, isStarred }),
  moveMessages: (accountId, messageIds, targetFolderId) =>
    invoke("move_messages", { accountId, messageIds, targetFolderId }),
  deleteMessages: (accountId, messageIds) => invoke("delete_messages", { accountId, messageIds }),

  sendMessage: (input: ComposeEmailInput) => invoke<MessageDetail>("send_message", { input }),
  saveDraft: (input: ComposeEmailInput) => invoke<MessageDetail>("save_draft_message", { input }),

  listRules: (accountId) => invoke<MailRule[]>("list_rules", { accountId }),
  createRule: (input: CreateRuleInput) => invoke<MailRule>("create_rule", { input }),
  toggleRule: (ruleId, enabled) => invoke<void>("toggle_rule", { ruleId, enabled }),
  deleteRule: (ruleId) => invoke<void>("delete_rule", { ruleId }),
  runRulesOnFolder: (accountId, folderId) =>
    invoke<number>("run_rules_on_folder", { accountId, folderId }),

  simulateIncoming: (params) => invoke<MessageDetail>("simulate_incoming", params),
  getAgentConfig: () => invoke<SystemPromptConfig>("get_agent_config"),
  updateAgentConfig: (config) => invoke<SystemPromptConfig>("update_agent_config", { config }),

  listIntegrations: () => invoke<IntegrationRecord[]>("list_integrations"),
  saveIntegration: (id, connected, config) =>
    invoke<IntegrationRecord>("save_integration", { id, connected, config }),
  testIntegration: (id, config) =>
    invoke<IntegrationTestResult>("test_integration", { id, config }),
  runIntegrationAction: (id, action, payload) =>
    invoke<IntegrationActionResult>("run_integration_action", { id, action, payload }),

  listAgents: () => invoke<AgentInfo[]>("list_agents"),
  checkAgent: (agentId) => invoke<AgentInfo>("check_agent", { agentId }),
  installAgent: (agentId) => invoke<AgentInfo>("install_agent", { agentId }),
  startAgentSession: (agentId, cwd, resumeSessionId) =>
    invoke<AgentSessionStart>("agent_session_start", {
      agentId,
      cwd: cwd ?? null,
      resumeSessionId: resumeSessionId ?? null,
    }),
  agentPrompt: (sessionId, text, attachments?: AgentAttachmentInput[]) =>
    invoke("agent_prompt", { sessionId, text, attachments: attachments ?? [] }),
  agentCancel: (sessionId) => invoke<void>("agent_cancel", { sessionId }),
  agentRespondPermission: (requestId, optionId) =>
    invoke<void>("agent_respond_permission", { requestId, optionId }),
  agentStopSession: (sessionId) => invoke<void>("agent_session_stop", { sessionId }),
  agentSetMode: (sessionId, modeId) => invoke("agent_set_mode", { sessionId, modeId }),
  agentSetConfigOption: (sessionId, configId, value) =>
    invoke("agent_set_config_option", { sessionId, configId, value }),
  listAgentAudit: (limit) =>
    invoke<AgentAuditEntry[]>("list_agent_audit", { limit: limit ?? null }),
  getStorageStats: () => invoke<StorageStats>("get_storage_stats"),
  vacuumDatabase: () => invoke<StorageStats>("vacuum_database"),
};
