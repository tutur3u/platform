import type {
  CreateMailOrganizationPayload,
  MailLabel as InternalMailLabel,
  MailAttachment,
  MailBootstrapResponse,
  MailMailbox,
  MailMailboxMember,
  MailMailboxRole,
  MailMailboxSettings,
  MailMessageDetail,
  MailMessageSummary,
  MailRecipient,
  MailThreadSummary,
  UpdateMailMailboxSettingsPayload,
  UpdateMailOrganizationPayload,
} from '@tuturuuu/internal-api';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export type {
  CreateMailOrganizationPayload,
  MailAttachment,
  MailBootstrapResponse,
  MailMailbox,
  MailMailboxMember,
  MailMailboxRole,
  MailMailboxSettings,
  MailMessageDetail,
  MailMessageSummary,
  MailRecipient,
  MailThreadSummary,
  UpdateMailMailboxSettingsPayload,
  UpdateMailOrganizationPayload,
};

export type MailLabel = InternalMailLabel & { mailboxId: string };
export type ListMailMessagesParams =
  import('@tuturuuu/internal-api').ListMailMessagesParams & {
    folderId?: string;
  };
export type MailFolderDefinition = {
  id: string;
  kind: 'custom' | 'system';
  mailboxId: string;
  name: string;
  slug: string;
};
export type BulkUpdateMailPayload = {
  snoozedUntil?: string;
  action:
    | import('@tuturuuu/internal-api').UpdateMailMessageStatePayload['action']
    | 'add_label'
    | 'clear_folder'
    | 'move_to_folder'
    | 'remove_label';
  folderId?: string;
  labelId?: string;
  messageIds: string[];
};
export type MailThread = {
  snoozedUntil?: string | null;
  muted?: boolean;
  id: string;
  lastMessageAt: string | null;
  mailboxId: string;
  messageCount: number;
  status: 'active' | 'archived' | 'spam' | 'trash';
  subject: string;
  unreadCount: number;
};
export type MailThreadDetail = {
  messages: MailMessageDetail[];
  thread: MailThread;
};

export type MailRouteContext = {
  /** Set for GET and HEAD. Access checks then leave the mailbox as it is. */
  readOnly?: true;
  readBudget?: import('./read-budget').MailReadBudget;
  normalizedWsId: string;
  supabase: TypedSupabaseClient;
  user: {
    email?: string | null;
    id: string;
  };
};

export type MailboxAccess = {
  mailbox: MailMailbox;
  role: MailMailboxRole;
};
