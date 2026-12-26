import type { Locale, Messages } from '../../l10n';
import type { IconName, SorbetHueName } from '../../ui';
import type {
  MailAiDraftMode,
  MailAiDraftRequest,
  MailAttachmentItem,
  MailAttachmentState,
  MailFolderRecord,
  MailMoveDestination,
  MailSystemFolderKey,
} from './organizeTypes';

/** 25 MiB attachment upload limit (`mail_composer.dart:246`). */
export const MAIL_MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/** 4 MiB image thumbnail limit (`mail_attachment_tile.dart:80`). */
export const MAIL_MAX_THUMBNAIL_BYTES = 4 * 1024 * 1024;

/** 1 MiB inline text preview limit (`mail_attachment_preview.dart:124`). */
export const MAIL_MAX_INLINE_TEXT_BYTES = 1024 * 1024;

/** Server validation limits (`apps/mail/src/lib/mail/schemas.ts`). */
export const MAIL_ORG_MAX_NAME = 80;
export const MAIL_ORG_MAX_DESCRIPTION = 500;
export const MAIL_ORG_MAX_AI_INSTRUCTIONS = 4000;
export const MAIL_AI_DRAFT_MAX_INSTRUCTIONS = 4000;
export const MAIL_AI_DRAFT_MAX_RECIPIENTS = 50;
export const MAIL_MAX_EMAIL_LENGTH = 254;

const SIMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const IMAGE_THUMBNAIL_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif',
]);

const PREVIEWABLE_MIMES = new Set([...IMAGE_THUMBNAIL_MIMES, 'text/plain']);

const VALID_SORBET_HUES = new Set<SorbetHueName>([
  'blue',
  'green',
  'orange',
  'red',
  'yellow',
  'purple',
  'pink',
  'teal',
  'gray',
]);

const PASSAGE_REWRITE_PREFIX =
  'Rewrite only the selected passage. Return only its replacement, without greeting, subject, signature, or quoted history.';

export function mailAttachmentMimeType(contentType?: string | null): string {
  if (!contentType) return '';
  const [mime = ''] = contentType.split(';');
  return mime.trim().toLowerCase();
}

export function mailAttachmentHasImageThumbnail(
  file: Pick<MailAttachmentItem, 'contentType'>
): boolean {
  return IMAGE_THUMBNAIL_MIMES.has(mailAttachmentMimeType(file.contentType));
}

export function canPreviewMailAttachment(
  file: Pick<MailAttachmentItem, 'contentType' | 'fileName'>
): boolean {
  const mime = mailAttachmentMimeType(file.contentType);
  if (PREVIEWABLE_MIMES.has(mime)) return true;
  return (
    mime === 'application/octet-stream' &&
    file.fileName.trim().toLowerCase().endsWith('.txt')
  );
}

export function isAttachmentOversize(sizeBytes?: number | null): boolean {
  return (
    typeof sizeBytes === 'number' &&
    Number.isFinite(sizeBytes) &&
    sizeBytes > MAIL_MAX_ATTACHMENT_BYTES
  );
}

export function isThumbnailEligible(
  file: Pick<MailAttachmentItem, 'contentType' | 'sizeBytes'>
): boolean {
  const size = file.sizeBytes;
  return (
    mailAttachmentHasImageThumbnail(file) &&
    typeof size === 'number' &&
    Number.isFinite(size) &&
    size > 0 &&
    size <= MAIL_MAX_THUMBNAIL_BYTES
  );
}

export function isInlineTextTooLarge(sizeBytes?: number | null): boolean {
  return (
    typeof sizeBytes === 'number' &&
    Number.isFinite(sizeBytes) &&
    sizeBytes > MAIL_MAX_INLINE_TEXT_BYTES
  );
}

export function formatAttachmentSize(
  sizeBytes: number | null | undefined,
  locale: Locale = 'en'
): string {
  if (
    typeof sizeBytes !== 'number' ||
    !Number.isFinite(sizeBytes) ||
    sizeBytes <= 0
  ) {
    return '';
  }
  const isMb = sizeBytes >= 1024 * 1024;
  const value = isMb ? sizeBytes / (1024 * 1024) : sizeBytes / 1024;
  const unit = isMb ? 'MB' : 'KB';
  try {
    const formatted = new Intl.NumberFormat(
      locale === 'vi' ? 'vi-VN' : 'en-US',
      {
        maximumFractionDigits: 1,
      }
    ).format(value);
    return `${formatted} ${unit}`;
  } catch {
    const rounded = Math.round(value * 10) / 10;
    return `${rounded} ${unit}`;
  }
}

export function resolveAttachmentState(
  file: Pick<MailAttachmentItem, 'state' | 'sizeBytes'>,
  offline: boolean,
  options?: { readonly isUpload?: boolean }
): MailAttachmentState {
  if (
    file.state === 'oversize' ||
    (options?.isUpload === true && isAttachmentOversize(file.sizeBytes))
  ) {
    return 'oversize';
  }
  if (file.state) {
    if (offline && file.state === 'ready') {
      return 'offline-unavailable';
    }
    return file.state;
  }
  return offline ? 'offline-unavailable' : 'ready';
}

export function getAttachmentIcon(contentType?: string | null): IconName {
  const mime = mailAttachmentMimeType(contentType);
  if (mime.startsWith('image/')) return 'image-outline';
  if (mime === 'application/pdf') return 'document-text-outline';
  if (mime.startsWith('video/')) return 'videocam-outline';
  if (mime.startsWith('audio/')) return 'musical-notes-outline';
  return 'document-outline';
}

export function getSystemFolderIcon(folder: MailSystemFolderKey): IconName {
  switch (folder) {
    case 'starred':
      return 'star-outline';
    case 'drafts':
      return 'document-outline';
    case 'sent':
      return 'send-outline';
    case 'archive':
      return 'archive-outline';
    case 'spam':
      return 'alert-circle-outline';
    case 'blocked':
      return 'ban-outline';
    case 'trash':
      return 'trash-outline';
    case 'snoozed':
      return 'time-outline';
    case 'muted':
      return 'volume-mute-outline';
    case 'inbox':
    default:
      return 'mail-outline';
  }
}

export function getSystemFolderLabel(
  folder: MailSystemFolderKey,
  m: Messages
): string {
  switch (folder) {
    case 'inbox':
      return m.mailInbox;
    case 'snoozed':
      return m.mailSnoozed;
    case 'muted':
      return m.mailMuted;
    case 'starred':
      return m.mailStarred;
    case 'sent':
      return m.mailSent;
    case 'drafts':
      return m.mailDrafts;
    case 'archive':
      return m.mailArchive;
    case 'spam':
      return m.mailSpam;
    case 'blocked':
      return m.mailBlocked;
    case 'trash':
      return m.mailTrash;
  }
}

/**
 * Destinations for moving a message from `sourceFolder`, never listing the
 * folder it is already in. Matches `mail_move_destinations.dart:24-45`.
 */
export function buildMailMoveDestinations(
  sourceFolder: string | null | undefined,
  folders: readonly MailFolderRecord[]
): MailMoveDestination[] {
  const result: MailMoveDestination[] = [];
  if (sourceFolder !== 'inbox') {
    result.push({
      action: 'restore',
      folderId: null,
      name: null,
      systemKey: 'inbox',
    });
  }
  if (sourceFolder !== 'archive') {
    result.push({
      action: 'archive',
      folderId: null,
      name: null,
      systemKey: 'archive',
    });
  }
  if (sourceFolder !== 'trash') {
    result.push({
      action: 'trash',
      folderId: null,
      name: null,
      systemKey: 'trash',
    });
  }
  for (const folder of folders) {
    const trimmedName = folder.name.trim();
    if (
      folder.kind === 'custom' &&
      folder.id.length > 0 &&
      trimmedName.length > 0 &&
      sourceFolder !== folder.id &&
      sourceFolder !== `folder:${folder.id}`
    ) {
      result.push({
        action: 'move_to_folder',
        folderId: folder.id,
        name: trimmedName,
        systemKey: null,
      });
    }
  }
  return result;
}

function parseHexRgb(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  return [r, g, b];
}

/**
 * Resolves a label color string (Sorbet hue name or 6-digit hex) to one of the
 * nine Sorbet hues supported by `APP/src/ui`.
 */
export function resolveLabelHue(color?: string | null): SorbetHueName {
  if (!color) return 'gray';
  const normalized = color.trim().toLowerCase();
  if (VALID_SORBET_HUES.has(normalized as SorbetHueName)) {
    return normalized as SorbetHueName;
  }
  const rgb = parseHexRgb(normalized);
  if (!rgb) return 'gray';
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta < 24) return 'gray';
  let hue = 0;
  if (max === r) {
    hue = ((g - b) / delta) % 6;
  } else if (max === g) {
    hue = (b - r) / delta + 2;
  } else {
    hue = (r - g) / delta + 4;
  }
  hue = Math.round(hue * 60);
  if (hue < 0) hue += 360;

  if (hue < 18 || hue >= 342) return 'red';
  if (hue < 44) return 'orange';
  if (hue < 72) return 'yellow';
  if (hue < 155) return 'green';
  if (hue < 195) return 'teal';
  if (hue < 252) return 'blue';
  if (hue < 298) return 'purple';
  return 'pink';
}

export function resolveAiDraftMode(
  currentBody: string,
  selectedPassage?: string
): MailAiDraftMode {
  if (
    (selectedPassage && selectedPassage.length > 0) ||
    currentBody.trim().length > 0
  ) {
    return 'rewrite';
  }
  return 'draft';
}

export function getMaxAiDraftInstructionsLength(
  selectedPassage?: string
): number {
  const selectionOnly = Boolean(selectedPassage && selectedPassage.length > 0);
  return selectionOnly
    ? MAIL_AI_DRAFT_MAX_INSTRUCTIONS - PASSAGE_REWRITE_PREFIX.length - 1
    : MAIL_AI_DRAFT_MAX_INSTRUCTIONS;
}

export function filterValidAiDraftRecipients(
  recipients?: readonly string[]
): string[] {
  if (!recipients || recipients.length === 0) return [];
  const valid: string[] = [];
  const seen = new Set<string>();
  for (const raw of recipients) {
    const normalized = raw.trim().toLowerCase();
    if (
      normalized.length === 0 ||
      normalized.length > MAIL_MAX_EMAIL_LENGTH ||
      !SIMPLE_EMAIL_PATTERN.test(normalized) ||
      seen.has(normalized)
    ) {
      continue;
    }
    seen.add(normalized);
    valid.push(normalized);
    if (valid.length >= MAIL_AI_DRAFT_MAX_RECIPIENTS) break;
  }
  return valid;
}

export function buildAiDraftRequest(params: {
  instructions: string;
  currentSubject: string;
  currentBody: string;
  selectedPassage?: string;
  recipients?: readonly string[];
  threadId?: string;
}): MailAiDraftRequest {
  const trimmedInstructions = params.instructions.trim();
  const selectionOnly = Boolean(
    params.selectedPassage && params.selectedPassage.length > 0
  );
  const mode = resolveAiDraftMode(params.currentBody, params.selectedPassage);
  return {
    mode,
    instructions: selectionOnly
      ? `${PASSAGE_REWRITE_PREFIX} ${trimmedInstructions}`
      : trimmedInstructions,
    bodyText: selectionOnly
      ? (params.selectedPassage ?? '')
      : params.currentBody,
    subject: params.currentSubject,
    recipients: filterValidAiDraftRecipients(params.recipients),
    ...(params.threadId ? { threadId: params.threadId } : {}),
  };
}

export function resolveActionErrorMessage(
  error: unknown,
  fallback: string
): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  return fallback;
}
