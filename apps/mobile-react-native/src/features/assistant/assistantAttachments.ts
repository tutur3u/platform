import { formatMessage, getMessages, type Locale } from '../../l10n';
import type {
  AssistantAttachmentCategory,
  AssistantAttachmentFailureKind,
  AssistantChatAttachment,
  InspectedAssistantAttachment,
} from './chatTypes';
import { resolveSafeToolUrl } from './toolUrl';

/** Maximum attachment size matching `assistantAttachmentFailureTooLarge` (32 MB). */
export const MAX_ASSISTANT_ATTACHMENT_BYTES = 32 * 1024 * 1024;

const IMAGE_PICKER_NAME_PATTERN = /^image_picker_[0-9a-f-]{20,}/i;

const EXTENSION_MIME_MAP: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  aac: 'audio/aac',
  flac: 'audio/flac',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip',
  html: 'text/html',
  htm: 'text/html',
  xhtml: 'application/xhtml+xml',
  svg: 'image/svg+xml',
  js: 'application/javascript',
  mjs: 'application/javascript',
  exe: 'application/x-msdownload',
  sh: 'application/x-sh',
  apk: 'application/vnd.android.package-archive',
};

const UNSAFE_ACTIVE_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/x-javascript',
  'application/x-msdownload',
  'application/x-sh',
  'application/vnd.android.package-archive',
]);

const SAFE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/bmp',
]);

const SAFE_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/x-m4v',
  'video/webm',
  'video/x-matroska',
]);

const SAFE_AUDIO_MIMES = new Set([
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'audio/aac',
  'audio/flac',
  'audio/x-m4a',
]);

/** Matches Flutter `assistantMimeTypeFromExtension` (`assistant_file_mime.dart`). */
export function assistantMimeTypeFromExtension(extension: string): string {
  const clean = extension.trim().toLowerCase().replace(/^\.+/, '');
  if (clean.length === 0) return 'application/octet-stream';
  return EXTENSION_MIME_MAP[clean] ?? 'application/octet-stream';
}

export function normalizeMimeType(raw: string | null | undefined): string {
  if (!raw) return 'application/octet-stream';
  const base = raw.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(base)) {
    return 'application/octet-stream';
  }
  return base;
}

export function extractSanitizedFileName(raw: string): string {
  const withoutControls = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  const segments = withoutControls.split(/[/\\]/).filter(Boolean);
  const last = segments[segments.length - 1] ?? '';
  return last.length > 0 ? last : 'Attachment';
}

export function extractFileExtension(fileName: string): string | null {
  const clean = extractSanitizedFileName(fileName);
  const dot = clean.lastIndexOf('.');
  if (dot <= 0 || dot === clean.length - 1) return null;
  const ext = clean.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,12}$/.test(ext) ? ext : null;
}

function mimeFamily(mime: string): string {
  const slash = mime.indexOf('/');
  return slash === -1 ? mime : mime.slice(0, slash);
}

function isCompatibleMime(a: string, b: string): boolean {
  if (a === b) return true;
  if (
    (a === 'audio/mp4' && b === 'audio/x-m4a') ||
    (a === 'audio/x-m4a' && b === 'audio/mp4')
  ) {
    return true;
  }
  if (
    (a === 'image/jpg' && b === 'image/jpeg') ||
    (a === 'image/jpeg' && b === 'image/jpg')
  ) {
    return true;
  }
  return false;
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) {
    return kb < 10 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
  }
  const mb = kb / 1024;
  return mb < 10 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`;
}

export function isAttachmentFailureRetryable(
  failure: AssistantAttachmentFailureKind | null | undefined
): boolean {
  return failure === 'network' || failure === 'server';
}

export function assistantAttachmentFailureMessage(
  failure: AssistantAttachmentFailureKind | null | undefined,
  locale: Locale = 'en'
): string {
  const m = getMessages(locale);
  switch (failure) {
    case 'tooLarge':
      return m.assistantAttachmentFailureTooLarge;
    case 'unsupported':
      return m.assistantAttachmentFailureUnsupported;
    case 'forbidden':
      return m.assistantAttachmentFailureForbidden;
    case 'network':
      return m.assistantAttachmentFailureNetwork;
    case 'newChatRequired':
      return m.assistantAttachmentFailureNewChatRequired;
    case 'server':
    default:
      return m.assistantAttachmentFailureServer;
  }
}

function classifySafeCategory(mime: string): AssistantAttachmentCategory {
  if (SAFE_IMAGE_MIMES.has(mime)) return 'image';
  if (SAFE_VIDEO_MIMES.has(mime)) return 'video';
  if (SAFE_AUDIO_MIMES.has(mime)) return 'audio';
  if (
    mime === 'application/pdf' ||
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime.includes('word') ||
    mime.includes('excel') ||
    mime.includes('spreadsheet') ||
    mime.includes('presentation') ||
    mime.includes('powerpoint')
  ) {
    return 'document';
  }
  return 'file';
}

/**
 * Inspects an attachment without trusting the sender's declared MIME type alone.
 * Cross-checks declared MIME against filename extension and optional byte-sniffed
 * `detectedType`. Any mismatch or active/HTML/SVG type is downgraded so it is never
 * rendered as trusted media.
 */
export function inspectAssistantAttachment(
  attachment: AssistantChatAttachment,
  locale: Locale = 'en'
): InspectedAssistantAttachment {
  const m = getMessages(locale);
  const rawName = extractSanitizedFileName(attachment.name);
  const ext = extractFileExtension(rawName);
  const extensionType = ext ? (EXTENSION_MIME_MAP[ext] ?? null) : null;
  const declaredType = normalizeMimeType(attachment.type);
  const detectedType = attachment.detectedType
    ? normalizeMimeType(attachment.detectedType)
    : null;

  const unsafeType =
    UNSAFE_ACTIVE_MIMES.has(declaredType) ||
    (extensionType !== null && UNSAFE_ACTIVE_MIMES.has(extensionType)) ||
    (detectedType !== null && UNSAFE_ACTIVE_MIMES.has(detectedType));

  let typeMismatch = false;
  if (detectedType !== null) {
    if (
      declaredType !== 'application/octet-stream' &&
      !isCompatibleMime(declaredType, detectedType)
    ) {
      typeMismatch = true;
    }
    if (
      extensionType !== null &&
      extensionType !== 'application/octet-stream' &&
      !isCompatibleMime(extensionType, detectedType)
    ) {
      typeMismatch = true;
    }
  } else if (extensionType !== null) {
    if (
      declaredType !== 'application/octet-stream' &&
      !isCompatibleMime(declaredType, extensionType) &&
      mimeFamily(declaredType) !== mimeFamily(extensionType)
    ) {
      typeMismatch = true;
    }
  } else if (
    declaredType !== 'application/octet-stream' &&
    (SAFE_IMAGE_MIMES.has(declaredType) ||
      SAFE_VIDEO_MIMES.has(declaredType) ||
      SAFE_AUDIO_MIMES.has(declaredType))
  ) {
    // Media MIME claimed without a matching extension or magic-byte verification.
    typeMismatch = true;
  }

  let effectiveType: string;
  if (unsafeType || typeMismatch) {
    effectiveType = 'application/octet-stream';
  } else if (detectedType !== null) {
    effectiveType = detectedType;
  } else if (extensionType !== null) {
    effectiveType = extensionType;
  } else {
    effectiveType = 'application/octet-stream';
  }

  const category =
    unsafeType || typeMismatch ? 'file' : classifySafeCategory(effectiveType);

  let displayName = rawName;
  if (!unsafeType && !typeMismatch && IMAGE_PICKER_NAME_PATTERN.test(rawName)) {
    if (category === 'video') {
      displayName = m.assistantVideoAttachment;
    } else if (category === 'image') {
      displayName = m.assistantPhotoAttachment;
    }
  }

  const sizeBytes =
    Number.isFinite(attachment.size) && attachment.size >= 0
      ? Math.round(attachment.size)
      : 0;
  const sizeLabel = formatAttachmentSize(sizeBytes);
  const isTooLarge = sizeBytes > MAX_ASSISTANT_ATTACHMENT_BYTES;

  const isMedia =
    category === 'image' || category === 'video' || category === 'audio';
  const rawRemoteUrl = attachment.signedUrl ?? attachment.previewUrl ?? null;
  const safeRemoteLink = resolveSafeToolUrl(rawRemoteUrl);
  const hasLocalPath =
    typeof attachment.localPath === 'string' &&
    attachment.localPath.trim().length > 0 &&
    !attachment.localPath.includes('\0');
  const safeMediaUrl = isMedia
    ? hasLocalPath
      ? attachment.localPath!.trim()
      : (safeRemoteLink?.href ?? null)
    : null;
  const canPreviewMedia =
    isMedia && !unsafeType && !typeMismatch && safeMediaUrl !== null;

  const safeDocumentLink =
    !isMedia &&
    !unsafeType &&
    attachment.uploadState === 'uploaded' &&
    safeRemoteLink !== null
      ? safeRemoteLink
      : null;

  const typeLabel =
    typeMismatch || unsafeType
      ? m.assistantAttachmentTypeUnverified
      : effectiveType === 'application/octet-stream' &&
          declaredType !== 'application/octet-stream'
        ? m.assistantAttachmentTypeUnverified
        : effectiveType;

  const retryable =
    attachment.uploadState === 'error' &&
    isAttachmentFailureRetryable(attachment.failure ?? 'server');

  return {
    id: attachment.id,
    displayName,
    rawName,
    sizeBytes,
    sizeLabel,
    declaredType,
    extensionType,
    detectedType,
    effectiveType,
    typeLabel,
    category,
    typeMismatch,
    unsafeType,
    isTooLarge,
    canPreviewMedia,
    safeMediaUrl,
    safeDocumentLink,
    retryable,
  };
}

export type AttachmentSendGuardResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

/**
 * Mirrors Flutter `assistant_page_submission.dart:54-79`:
 * blocks sending while any attachment is uploading or in error state,
 * keeping typed text and attachments intact.
 */
export function validateAttachmentsBeforeSend(
  attachments: readonly AssistantChatAttachment[],
  locale: Locale = 'en'
): AttachmentSendGuardResult {
  const m = getMessages(locale);
  if (attachments.some((item) => item.uploadState === 'uploading')) {
    return { ok: false, message: m.assistantAttachmentUploadPending };
  }
  const failed = attachments.filter((item) => item.uploadState === 'error');
  if (failed.length === 1) {
    const single = failed[0]!;
    const inspected = inspectAssistantAttachment(single, locale);
    return {
      ok: false,
      message: formatMessage(
        m.assistantAttachmentNotSentOne,
        {
          name: inspected.displayName,
          reason: assistantAttachmentFailureMessage(single.failure, locale),
        },
        locale
      ),
    };
  }
  if (failed.length > 1) {
    return {
      ok: false,
      message: formatMessage(
        m.assistantAttachmentNotSentMany,
        { count: failed.length },
        locale
      ),
    };
  }
  return { ok: true };
}
