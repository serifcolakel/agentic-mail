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
  CreateScheduledInput,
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
  UpdateScheduledInput,
} from "../types";

export interface MailClient {
  getWsUrl(): Promise<string>;
  openAuthWindow(url: string, title: string): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  openNotificationSettings(): Promise<void>;
  sendDesktopNotification(title: string, body: string, messageId?: string): Promise<void>;
  saveAttachment(attachmentId: string): Promise<string>;
  getAttachment(attachmentId: string): Promise<ComposeAttachment>;

  listAccounts(): Promise<Account[]>;
  createAccount(input: CreateAccountInput): Promise<Account>;
  deleteAccount(accountId: string): Promise<void>;
  syncAccount(accountId: string): Promise<number>;
  syncFull(accountId: string): Promise<void>;
  syncAllFull(): Promise<number>;
  syncFolder(accountId: string, folderId: string): Promise<void>;
  syncAccountFolders(accountId: string): Promise<void>;

  listFolders(accountId: string): Promise<Folder[]>;
  createFolder(accountId: string, name: string): Promise<Folder>;
  renameFolder(accountId: string, folderId: string, newName: string): Promise<void>;
  deleteFolder(accountId: string, folderId: string): Promise<void>;

  listMessages(params: {
    accountId: string;
    folderId?: string | null;
    starredOnly?: boolean;
    unreadOnly?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<MessageSummary[]>;

  searchMessages(accountId: string, query: string): Promise<MessageSummary[]>;
  listThreadMessages(threadId: string): Promise<MessageSummary[]>;
  listContacts(accountId: string): Promise<Contact[]>;
  createScheduledMessage(input: CreateScheduledInput): Promise<ScheduledMessage>;
  listScheduledMessages(accountId: string): Promise<ScheduledMessage[]>;
  getScheduledAttachments(id: string): Promise<ComposeAttachment[]>;
  updateScheduledMessage(input: UpdateScheduledInput): Promise<ScheduledMessage>;
  deleteScheduledMessage(id: string, accountId: string): Promise<void>;
  getMessage(messageId: string): Promise<MessageDetail>;

  setMessagesRead(accountId: string, messageIds: string[], isRead: boolean): Promise<unknown>;
  markFolderAllRead(accountId: string, folderId: string): Promise<number>;
  setMessagesStarred(accountId: string, messageIds: string[], isStarred: boolean): Promise<unknown>;
  moveMessages(accountId: string, messageIds: string[], targetFolderId: string): Promise<unknown>;
  deleteMessages(accountId: string, messageIds: string[]): Promise<unknown>;

  sendMessage(input: ComposeEmailInput): Promise<MessageDetail>;
  saveDraft(input: ComposeEmailInput): Promise<MessageDetail>;

  listRules(accountId: string): Promise<MailRule[]>;
  createRule(input: CreateRuleInput): Promise<MailRule>;
  toggleRule(ruleId: string, enabled: boolean): Promise<void>;
  deleteRule(ruleId: string): Promise<void>;
  runRulesOnFolder(accountId: string, folderId: string): Promise<number>;

  simulateIncoming(params: {
    accountId: string;
    fromName?: string;
    fromAddr?: string;
    subject?: string;
    bodyText?: string;
  }): Promise<MessageDetail>;

  getAgentConfig(): Promise<SystemPromptConfig>;
  updateAgentConfig(config: SystemPromptConfig): Promise<SystemPromptConfig>;

  listIntegrations(): Promise<IntegrationRecord[]>;
  saveIntegration(
    id: string,
    connected: boolean,
    config: Record<string, string>,
  ): Promise<IntegrationRecord>;
  testIntegration(id: string, config: Record<string, string>): Promise<IntegrationTestResult>;
  runIntegrationAction(
    id: string,
    action: string,
    payload: Record<string, unknown>,
  ): Promise<IntegrationActionResult>;

  listAgents(): Promise<AgentInfo[]>;
  checkAgent(agentId: string): Promise<AgentInfo>;
  installAgent(agentId: string): Promise<AgentInfo>;
  startAgentSession(
    agentId: string,
    cwd?: string,
    resumeSessionId?: string,
  ): Promise<AgentSessionStart>;
  agentPrompt(
    sessionId: string,
    text: string,
    attachments?: AgentAttachmentInput[],
  ): Promise<unknown>;
  agentCancel(sessionId: string): Promise<void>;
  agentRespondPermission(requestId: string, optionId: string | null): Promise<void>;
  agentStopSession(sessionId: string): Promise<void>;
  agentSetMode(sessionId: string, modeId: string): Promise<unknown>;
  agentSetConfigOption(sessionId: string, configId: string, value: string): Promise<unknown>;
  listAgentAudit(limit?: number): Promise<AgentAuditEntry[]>;
  getStorageStats(): Promise<StorageStats>;
  vacuumDatabase(): Promise<StorageStats>;
}
