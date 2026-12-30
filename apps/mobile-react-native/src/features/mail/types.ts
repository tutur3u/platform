export type MailQuickFilter = 'all' | 'unread' | 'starred' | 'attachments';

export interface MailThreadSummary {
  id: string;
  senderName: string;
  subject: string;
  snippet: string;
  timeLabel: string;
  unread: boolean;
  starred: boolean;
  hasAttachments: boolean;
}

export interface MailAttachmentMeta {
  id: string;
  fileName: string;
  sizeLabel: string;
}

export interface MailMessageDetail {
  id: string;
  subject: string;
  from: string;
  to: readonly string[];
  cc?: readonly string[];
  dateLabel: string;
  /** Strictly plain text; never parsed as HTML and never rendered with remote images or auto-links. */
  bodyPlainText: string;
  attachments?: readonly MailAttachmentMeta[];
}

export interface MailComposeDraft {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  bodyPlainText: string;
}
