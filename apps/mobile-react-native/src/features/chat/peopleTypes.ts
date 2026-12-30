import type { ChatConversationKind, ChatMessageRow } from './types';

export interface ChatUserProfile {
  id: string;
  displayName: string;
  avatarUrl?: string | null;
  handle?: string | null;
}

export type ChatConversationMemberRole =
  | 'admin'
  | 'assistant'
  | 'member'
  | 'owner'
  | (string & {});

export interface ChatConversationMemberItem {
  id: string;
  conversationId: string;
  userId: string;
  user: ChatUserProfile;
  role: ChatConversationMemberRole;
  muted?: boolean;
  pinned?: boolean;
  lastReadAt?: string | null;
}

export interface ChatConversationDetail {
  id: string;
  wsId?: string;
  kind: ChatConversationKind;
  title?: string | null;
  description?: string | null;
  members: readonly ChatConversationMemberItem[];
  memberCount: number;
  isReadOnlyAgent?: boolean;
  muted?: boolean;
}

export interface ChatReactionSummaryItem {
  emoji: string;
  count: number;
  userIds: readonly string[];
}

export interface ChatDetailsMessageItem extends ChatMessageRow {
  senderId?: string | null;
  kind?: 'user' | 'assistant' | 'system';
  deletedAt?: string | null;
  reactions?: readonly ChatReactionSummaryItem[];
}

export interface ChatSharedAttachment {
  id: string;
  filename: string;
  contentType?: string | null;
  sizeBytes?: number | null;
  uploaderId?: string | null;
}

export interface ChatSharedLinkItem {
  messageId: string;
  url: string;
  senderId?: string | null;
  sender?: ChatUserProfile | null;
  createdAt?: string | null;
}

export interface ChatSharedContentData {
  photos: readonly ChatSharedAttachment[];
  files: readonly ChatSharedAttachment[];
  links: readonly ChatSharedLinkItem[];
}

export type ChatAiThinkingMode = 'fast' | 'thinking';

export type ChatAiCreditSource = 'workspace' | 'personal';

export const CHAT_AI_MODEL_ID_MAX_LENGTH = 255;
export const CHAT_AI_SYSTEM_PROMPT_MAX_LENGTH = 10000;

export interface ChatAiSettingsData {
  conversationId: string;
  enabled?: boolean;
  autoReply?: boolean;
  creditSource?: ChatAiCreditSource | (string & {});
  creditWsId?: string | null;
  personalWorkspaceId?: string | null;
  modelId?: string | null;
  systemPrompt?: string | null;
  thinkingMode: ChatAiThinkingMode;
  updatedAt?: string | null;
  [key: string]: unknown;
}

export interface ChatAiSettingsDraft {
  modelId: string | null;
  systemPrompt: string;
  thinkingMode: ChatAiThinkingMode;
  creditSource?: ChatAiCreditSource;
  creditWsId?: string | null;
}

export interface ChatAiTokenUsageData {
  totalTokens: number;
  costUsd: number;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
  cachedOutputTokens?: number;
}

export interface ChatAiMessageUsageItem {
  id: string;
  role: string;
  contentPreview?: string;
  usage: ChatAiTokenUsageData;
  model?: string | null;
}

export interface ChatAiObservabilityData {
  totals: ChatAiTokenUsageData;
  messages: readonly ChatAiMessageUsageItem[];
}

export type ChatFriendRequestStatus = 'pending' | 'accepted' | 'declined';

export interface ChatFriendRequestItem {
  id: string;
  requesterUserId: string;
  recipientUserId: string;
  requester: ChatUserProfile;
  recipient: ChatUserProfile;
  status: ChatFriendRequestStatus;
  pendingSync?: boolean;
}

export interface ChatFriendRequestsData {
  incoming: readonly ChatFriendRequestItem[];
  outgoing: readonly ChatFriendRequestItem[];
  accepted: readonly ChatFriendRequestItem[];
}

/** Wire-order reasons matching Flutter `ChatReportReason`. */
export const CHAT_REPORT_REASONS = [
  'spam',
  'harassment',
  'hate',
  'sexual',
  'violence',
  'impersonation',
  'other',
] as const;

export type ChatReportReason = (typeof CHAT_REPORT_REASONS)[number];

export const CHAT_REPORT_MAX_DETAILS_LENGTH = 1000;

export type ChatReportSubjectType = 'user' | 'message';

export interface ChatReportMessageRef {
  id: string;
  conversationId: string;
  preview?: string;
}

export interface ChatReportDraft {
  subjectType: ChatReportSubjectType;
  reportedUserId?: string;
  conversationId?: string;
  messageId?: string;
  reason: ChatReportReason;
  details?: string;
  alsoBlock: boolean;
}

export interface ChatReportReceipt {
  reportId: string;
  blocked: boolean;
}

export interface ChatBlockedUserItem {
  userId: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  createdAt?: string | null;
}
