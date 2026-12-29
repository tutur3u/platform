import type {
  MailAttachmentItem,
  MailFolderRecord,
  MailFolderSelection,
  MailLabelRecord,
  MailMailboxSummary,
  MailSystemFolderKey,
} from './organizeTypes';

/**
 * Image MIME types allowed for inline rendering in Mail previews and thumbnails.
 * Every other type — including HTML, SVG, XHTML, XML, BMP, AVIF, PDF, and text —
 * must show name, type, and size with an external open action instead.
 */
export type MailSafeImageMime =
  | 'image/png'
  | 'image/jpeg'
  | 'image/webp'
  | 'image/gif';

/**
 * Local attachment payload returned by an authenticated host loader callback.
 * Never carries a remote or tokenized URL.
 */
export interface MailAttachmentLocalData {
  /** Local file URI (for example `file://...`) returned by the host cache/loader. */
  localUri?: string;
  /** Raw attachment bytes used to verify the actual file signature. */
  bytes?: Uint8Array;
  /** Base64-encoded attachment bytes used to verify the file signature and render safely. */
  base64?: string;
  /** Content-sniffed MIME type reported by the local host loader when bytes are kept on disk. */
  detectedMimeType?: string;
  /** Verified byte length of the loaded local payload. */
  byteLength?: number;
}

export type MailAttachmentLoader = (
  attachment: MailAttachmentItem
) => Promise<MailAttachmentLocalData>;

export type MailAttachmentFallbackReason =
  | 'unsupported-type'
  | 'dangerous-type'
  | 'unverified-type'
  | 'oversize'
  | 'unsafe-uri';

export type MailAttachmentPreviewResolution =
  | {
      kind: 'image';
      mime: MailSafeImageMime;
      uri: string;
    }
  | {
      kind: 'fallback';
      reason: MailAttachmentFallbackReason;
      declaredMime: string;
    };

export type MailSidebarMode = 'expanded' | 'rail' | 'hidden';

export interface MailSidebarMailbox extends MailMailboxSummary {
  /** Whether the signed-in person is permitted to see this mailbox. Defaults to true when omitted. */
  canView?: boolean;
  /** Optional allow-list of system folders visible for this mailbox. */
  visibleSystemFolders?: readonly MailSystemFolderKey[];
}

export interface MailSidebarFolder extends MailFolderRecord {
  /** Whether the signed-in person is permitted to see this folder. Defaults to true when omitted. */
  canView?: boolean;
}

export interface MailSidebarLabel extends MailLabelRecord {
  /** Whether the signed-in person is permitted to see this label. Defaults to true when omitted. */
  canView?: boolean;
}

export interface MailSidebarSelection extends MailFolderSelection {}

export type MailLabelTriState = 'unchecked' | 'indeterminate' | 'checked';

export interface MailLabelTarget {
  id: string;
  labelIds: readonly string[];
}

export interface MailLabelChange {
  action: 'add_label' | 'remove_label';
  labelId: string;
}

export type MailBulkTargetKind = 'threads' | 'messages';

/**
 * Exact bulk actions supported by Flutter Mail (`mail_workspace_toolbar.dart`,
 * `mail_workspace_bulk.dart`) and the Mail server bulk schemas.
 */
export type MailBulkAction =
  | 'add_label'
  | 'archive'
  | 'mark_read'
  | 'mark_unread'
  | 'remove_label'
  | 'restore'
  | 'star'
  | 'trash'
  | 'unstar'
  | 'snooze'
  | 'unsnooze'
  | 'mute'
  | 'unmute';

export type MailBulkSelectPreset =
  | 'all'
  | 'unread'
  | 'read'
  | 'starred'
  | 'unstarred';

export type MailSnoozePresetHours = 1 | 24 | 168;

export interface MailSelectableItem {
  id: string;
  unread?: boolean;
  unreadCount?: number;
  starred?: boolean;
  labelIds?: readonly string[];
}

/**
 * Exact request payload per bulk step (`mail_bulk.dart:14-24` and server
 * `mailThreadBulkPayloadSchema` / `mailBulkPayloadSchema`).
 * Contains at most 100 IDs per step and no unknown server fields.
 */
export interface MailBulkStepPayload {
  action: MailBulkAction;
  targetKind: MailBulkTargetKind;
  threadIds?: readonly string[];
  messageIds?: readonly string[];
  snoozedUntil?: string;
  labelId?: string;
}

export interface MailBulkStepResult {
  succeededIds?: readonly string[];
  failedIds?: readonly string[];
}

export type MailBulkStepExecutor = (
  payload: MailBulkStepPayload
) => Promise<MailBulkStepResult | void>;

export interface MailBulkExecutionSummary {
  action: MailBulkAction;
  total: number;
  succeededCount: number;
  failedIds: readonly string[];
  cancelled: boolean;
}
