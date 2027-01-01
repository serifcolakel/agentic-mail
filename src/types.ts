export type AccountKind = "imap_smtp" | "demo";

export interface Account {
  id: string;
  name: string;
  email: string;
  kind: AccountKind;
  imap_host?: string | null;
  imap_port?: number | null;
  smtp_host?: string | null;
  smtp_port?: number | null;
  username?: string | null;
  use_tls: boolean;
  created_at: number;
}

export interface CreateAccountInput {
  name: string;
  email: string;
  kind: AccountKind;
  imap_host?: string | null;
  imap_port?: number | null;
  smtp_host?: string | null;
  smtp_port?: number | null;
  username?: string | null;
  password?: string | null;
  use_tls: boolean;
}

export type FolderRole = "inbox" | "sent" | "drafts" | "archive" | "spam" | "trash" | "custom";

export interface Folder {
  id: string;
  account_id: string;
  name: string;
  remote_name: string;
  role: FolderRole;
  unread_count: number;
  total_count: number;
  sort_order: number;
}

export interface MessageSummary {
  id: string;
  account_id: string;
  folder_id: string;
  thread_id: string;
  message_id_header?: string | null;
  from_name: string;
  from_addr: string;
  to_addrs: string[];
  subject: string;
  snippet: string;
  date_ts: number;
  is_read: boolean;
  is_starred: boolean;
  has_attachments: boolean;
  labels: string[];
}

export interface AttachmentMeta {
  id: string;
  message_id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
}

export interface MessageDetail extends MessageSummary {
  in_reply_to?: string | null;
  cc_addrs: string[];
  body_text: string;
  body_html?: string | null;
  attachments: AttachmentMeta[];
}

export interface ComposeAttachment {
  filename: string;
  content_type: string;
  data: number[];
}

export interface ComposeEmailInput {
  account_id: string;
  to_addrs: string[];
  cc_addrs: string[];
  subject: string;
  body_text: string;
  body_html?: string | null;
  in_reply_to?: string | null;
  thread_id?: string | null;
  draft_id?: string | null;
  attachments?: ComposeAttachment[];
}

export interface Contact {
  name: string;
  email: string;
  count: number;
}

export interface ScheduledAttachmentMeta {
  filename: string;
  content_type: string;
  size_bytes: number;
}

export interface ScheduledMessage {
  id: string;
  account_id: string;
  to_addrs: string[];
  cc_addrs: string[];
  subject: string;
  body_text: string;
  body_html: string | null;
  in_reply_to: string | null;
  thread_id: string | null;
  send_at: number;
  status: string;
  error: string | null;
  created_at: number;
  attachments: ScheduledAttachmentMeta[];
}

export interface CreateScheduledInput {
  account_id: string;
  to_addrs: string[];
  cc_addrs: string[];
  subject: string;
  body_text: string;
  body_html?: string | null;
  in_reply_to?: string | null;
  thread_id?: string | null;
  send_at: number;
  attachments?: ComposeAttachment[];
}

export interface UpdateScheduledInput {
  id: string;
  to_addrs: string[];
  cc_addrs: string[];
  subject: string;
  body_text: string;
  body_html?: string | null;
  in_reply_to?: string | null;
  thread_id?: string | null;
  send_at: number;
  attachments?: ComposeAttachment[] | null;
}

export type RuleMatchMode = "all" | "any";
export type RuleField = "from" | "to" | "subject" | "body";
export type RuleOperator = "contains" | "equals" | "starts_with" | "ends_with" | "regex";

export interface RuleCondition {
  field: RuleField;
  operator: RuleOperator;
  value: string;
}

export type RuleAction =
  | { type: "move_to_folder"; folder_id: string }
  | { type: "mark_as_read" }
  | { type: "star" }
  | { type: "apply_label"; label: string }
  | { type: "delete" };

export interface MailRule {
  id: string;
  account_id: string;
  name: string;
  enabled: boolean;
  priority: number;
  match_mode: RuleMatchMode;
  conditions: RuleCondition[];
  actions: RuleAction[];
  created_at: number;
}

export interface CreateRuleInput {
  account_id: string;
  name: string;
  enabled: boolean;
  priority: number;
  match_mode: RuleMatchMode;
  conditions: RuleCondition[];
  actions: RuleAction[];
}

export interface SystemPromptConfig {
  enabled: boolean;
  persona: string;
  tone: string;
  system_prompt: string;
  auto_send: boolean;
  require_approval_for_external: boolean;
  max_tokens: number;
  agent_id: string | null;
  permission_policy: "ask" | "auto" | string;
}

export type MailEvent =
  | {
      type: "new_message";
      payload: {
        account_id: string;
        folder_id: string;
        message_id: string;
        subject: string;
        from_addr: string;
      };
    }
  | {
      type: "messages_updated";
      payload: { account_id: string; message_ids: string[]; action: string };
    }
  | { type: "folder_updated"; payload: { account_id: string; folder_id: string } }
  | {
      type: "rule_executed";
      payload: { account_id: string; rule_ids: string[]; message_id: string };
    }
  | { type: "sync_status"; payload: { account_id: string; status: string; detail?: string | null } }
  | { type: "agent_event"; payload: { account_id: string; message_id: string; summary: string } }
  | { type: "scheduled_updated"; payload: { account_id: string } }
  | { type: "heartbeat"; payload: { ts: number } };

export interface StorageStats {
  db_size_bytes: number;
  free_bytes: number;
  page_size: number;
  message_count: number;
  attachment_count: number;
  attachment_bytes: number;
  account_count: number;
  folder_count: number;
}

export interface IntegrationRecord {
  id: string;
  connected: boolean;
  config: Record<string, string>;
  updated_at: number;
}

export interface IntegrationTestResult {
  ok: boolean;
  message: string;
}

export interface IntegrationActionResult {
  message: string;
  url: string | null;
}

export interface IntegrationItem {
  id: string;
  name: string;
  description: string;
  connected: boolean;
  scopes: string[];
  config: Record<string, string>;
}

export interface AgentInfo {
  id: string;
  name: string;
  description: string;
  installed: boolean;
  status: "ready" | "not_installed" | "error" | string;
  version: string | null;
  command: string;
  args: string[];
  install_method: "npm" | "manual" | string;
  install_url: string | null;
  custom: boolean;
  error: string | null;
}

export interface AgentConfigOptionValue {
  value: string;
  name?: string;
  description?: string;
}

export interface AgentConfigOption {
  id: string;
  name?: string;
  description?: string;
  category?: string;
  type?: string;
  currentValue?: string;
  options?: AgentConfigOptionValue[];
}

export interface AgentMode {
  id: string;
  name?: string;
  description?: string;
}

export interface AgentModes {
  currentModeId?: string;
  availableModes?: AgentMode[];
}

export interface AgentSessionStart {
  session_id: string;
  resumed?: boolean;
  modes: AgentModes | null;
  config_options: AgentConfigOption[] | null;
  agent_capabilities: unknown;
  session_meta: unknown;
  mcp_enabled: boolean;
}

export interface AgentAttachmentInput {
  name: string;
  mimeType: string;
  dataBase64: string;
}

export interface AgentPermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

export type AgentEvent =
  | {
      type: "update";
      session_id: string;
      update: Record<string, unknown>;
    }
  | {
      type: "permission";
      request_id: string;
      session_id: string;
      tool_call: Record<string, unknown>;
      options: AgentPermissionOption[];
    }
  | {
      type: "permission_auto";
      request_id: string;
      session_id: string;
      tool_call: Record<string, unknown>;
      option_id: string;
    }
  | { type: "prompt_done"; session_id: string; stop_reason: string | null }
  | { type: "exited"; session_id: string; message: string }
  | { type: "error"; message: string };

export interface AgentAuditEntry {
  id: string;
  session_id: string | null;
  account_id: string | null;
  message_id: string | null;
  tool_name: string;
  input_summary: string;
  result_summary: string;
  approved_by: string;
  created_at: number;
}

export interface AgentActivityItem {
  messageId: string;
  accountId: string;
  summary: string;
  ts: number;
}

export interface AgentTokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
  cachedReadTokens?: number;
  totalTokens?: number;
}

export interface AgentContextUsage {
  used: number;
  size: number;
  cost?: { amount?: number; currency?: string } | null;
}
