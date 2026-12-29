export type AssistantConversationGroup = 'today' | 'thisWeek' | 'earlier';

export interface AssistantConversationSummary {
  id: string;
  title: string;
  preview?: string | null;
  updatedAtLabel: string;
  group: AssistantConversationGroup;
  isActive?: boolean;
  canArchive?: boolean;
}

export type AssistantMessageRole = 'user' | 'assistant';

export type AssistantMessageStatus =
  | 'sending'
  | 'streaming'
  | 'sent'
  | 'failed'
  | 'denied';

export type AssistantToolStepStatus = 'running' | 'done' | 'failed';

export interface AssistantToolStep {
  id: string;
  label: string;
  status: AssistantToolStepStatus;
  summary?: string | null;
  detailText?: string | null;
  resultCount?: number | null;
  resultUrl?: string | null;
}

export interface AssistantAttachmentItem {
  id: string;
  name: string;
  status: 'preparing' | 'uploading' | 'ready' | 'failed';
  progressPercent?: number | null;
  errorReason?: string | null;
}

export interface AssistantMessageItem {
  id: string;
  role: AssistantMessageRole;
  content: string;
  status: AssistantMessageStatus;
  createdAtLabel?: string | null;
  thinkingText?: string | null;
  toolSteps?: readonly AssistantToolStep[];
  attachments?: readonly AssistantAttachmentItem[];
  denialMessage?: string | null;
  canReport?: boolean;
}

export interface AssistantModelOption {
  id: string;
  label: string;
  provider: string;
  locked?: boolean;
  isFavorite?: boolean;
}

export interface AssistantStarterPrompt {
  id: string;
  title: string;
  caption: string;
  prompt: string;
}

export type MiraReportReason =
  | 'inaccurate'
  | 'harmful'
  | 'hate'
  | 'sexual'
  | 'other';
