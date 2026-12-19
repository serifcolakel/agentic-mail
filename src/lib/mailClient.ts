import type {
  Account,
  ComposeAttachment,
  ComposeEmailInput,
  CreateAccountInput,
  CreateRuleInput,
  Folder,
  MailRule,
  MessageDetail,
  MessageSummary,
  Contact,
  CreateScheduledInput,
  ScheduledMessage,
  UpdateScheduledInput,
  StorageStats,
  SystemPromptConfig,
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
  getStorageStats(): Promise<StorageStats>;
  vacuumDatabase(): Promise<StorageStats>;
}
