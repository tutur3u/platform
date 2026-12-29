import type { SorbetHueName } from '../../ui';

/**
 * Web & Flutter Mail system folders, in sidebar order.
 * Matches `mail_workspace_sidebar.dart:11-22`.
 */
export const MAIL_SYSTEM_FOLDERS = [
  'inbox',
  'snoozed',
  'muted',
  'starred',
  'sent',
  'drafts',
  'archive',
  'spam',
  'blocked',
  'trash',
] as const;

export type MailSystemFolderKey = (typeof MAIL_SYSTEM_FOLDERS)[number];

/**
 * Mail organization kinds supported in this module.
 * Mailbox/label member management and role access are intentionally excluded.
 */
export type MailOrganizationKind = 'labels' | 'folders';

export type MailOrganizationItemKind = 'system' | 'custom';

export interface MailLabelRecord {
  id: string;
  name: string;
  kind?: MailOrganizationItemKind;
  slug?: string;
  /** Optional hex color or Sorbet hue name; rendered safely through Sorbet hues. */
  color?: string | null;
  description?: string;
  aiInstructions?: string;
  aiEnabled?: boolean;
  aiAutoApply?: boolean;
  /** Non-editable server fields preserved verbatim on save. */
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface MailFolderRecord {
  id: string;
  name: string;
  kind?: MailOrganizationItemKind;
  slug?: string;
  /** Non-editable server fields preserved verbatim on save. */
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface MailLabelSavePayload {
  id?: string;
  name?: string;
  description?: string;
  aiInstructions?: string;
  aiEnabled?: boolean;
  aiAutoApply?: boolean;
  color?: string | null;
}

export interface MailFolderSavePayload {
  id?: string;
  name?: string;
}

export type MailMailboxStatus = 'active' | 'suspended' | 'disabled' | string;

export interface MailMailboxSummary {
  id: string;
  address: string;
  displayName?: string;
  status?: MailMailboxStatus;
  unreadCount?: number;
  /** Derived by caller from mailbox status/policy; never inferred from cached role. */
  canSend?: boolean;
}

export interface MailFolderSelection {
  systemFolder: MailSystemFolderKey;
  customFolderId: string | null;
  labelId: string | null;
}

export type MailMoveDestination =
  | {
      action: 'restore';
      folderId: null;
      name: null;
      systemKey: 'inbox';
    }
  | {
      action: 'archive';
      folderId: null;
      name: null;
      systemKey: 'archive';
    }
  | {
      action: 'trash';
      folderId: null;
      name: null;
      systemKey: 'trash';
    }
  | {
      action: 'move_to_folder';
      folderId: string;
      name: string;
      systemKey: null;
    };

export type MailAttachmentState =
  | 'ready'
  | 'cached'
  | 'loading'
  | 'downloading'
  | 'uploading'
  | 'offline-unavailable'
  | 'error'
  | 'oversize';

export interface MailAttachmentItem {
  id: string;
  messageId?: string;
  fileName: string;
  contentType?: string;
  sizeBytes?: number | null;
  sizeLabel?: string;
  state?: MailAttachmentState;
  errorMessage?: string;
  width?: number | null;
  height?: number | null;
}

export type MailAiDraftMode = 'draft' | 'rewrite';

export interface MailAiDraftRequest {
  mode: MailAiDraftMode;
  instructions: string;
  bodyText: string;
  subject: string;
  recipients: readonly string[];
  threadId?: string;
}

export interface MailAiDraftResult {
  subject: string;
  content: string;
}

export interface MailAiDraftApplyPayload {
  subject?: string;
  content: string;
  selectionOnly: boolean;
}

export interface MailLabelBadgeMeta {
  hue: SorbetHueName;
}
