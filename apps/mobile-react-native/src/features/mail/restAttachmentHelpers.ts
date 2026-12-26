import {
  MAIL_MAX_ATTACHMENT_BYTES,
  MAIL_MAX_THUMBNAIL_BYTES,
  mailAttachmentMimeType,
} from './organizeHelpers';
import type { MailAttachmentItem } from './organizeTypes';
import type {
  MailAttachmentLocalData,
  MailAttachmentPreviewResolution,
  MailSafeImageMime,
} from './restTypes';

/** Exact Flutter maximum auto-loaded thumbnails in attachment grid (`mail_reader_thread_header.dart:152`). */
export const MAIL_MAX_AUTO_THUMBNAILS = 4;

const SAFE_IMAGE_MIMES = new Set<MailSafeImageMime>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const SAFE_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
]);

const DANGEROUS_MIME_PATTERNS = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'image/svg',
  'text/xml',
  'application/xml',
  'application/rss+xml',
  'application/atom+xml',
  'text/xsl',
]);

const DANGEROUS_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.xht',
  '.svg',
  '.svgz',
  '.xml',
]);

const SENSITIVE_ERROR_PATTERN =
  /(?:https?:\/\/|file:\/\/[^\s]*[?#]|bearer\s+[a-z0-9._-]+|(?:[?&]|^|\s)(?:token|access_token|id_token|refresh_token|sig|signature|auth|authorization|apikey|api_key|key|secret|x-amz-[a-z-]+)\s*=|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/i;

function getFileExtension(fileName?: string | null): string {
  if (!fileName) return '';
  const trimmed = fileName.trim().toLowerCase();
  const dotIndex = trimmed.lastIndexOf('.');
  if (dotIndex <= 0 || dotIndex === trimmed.length - 1) return '';
  return trimmed.slice(dotIndex);
}

/**
 * Returns true for HTML, SVG, XHTML, or XML in any case — by MIME type or filename.
 */
export function isDangerousPreviewType(
  contentType?: string | null,
  fileName?: string | null
): boolean {
  const mime = mailAttachmentMimeType(contentType);
  if (
    DANGEROUS_MIME_PATTERNS.has(mime) ||
    mime.includes('svg') ||
    mime.includes('html') ||
    mime.includes('xhtml') ||
    mime.endsWith('+xml') ||
    mime.endsWith('/xml')
  ) {
    return true;
  }
  const ext = getFileExtension(fileName);
  return DANGEROUS_EXTENSIONS.has(ext);
}

export function isSafeImageMime(mime: string): mime is MailSafeImageMime {
  return SAFE_IMAGE_MIMES.has(mime as MailSafeImageMime);
}

/**
 * Pre-flight eligibility check before calling the local image loader.
 * Still requires content-level verification on the returned local data.
 */
export function isDeclaredSafeImage(
  file: Pick<MailAttachmentItem, 'contentType' | 'fileName'>
): boolean {
  if (isDangerousPreviewType(file.contentType, file.fileName)) {
    return false;
  }
  const mime = mailAttachmentMimeType(file.contentType);
  if (!isSafeImageMime(mime)) {
    return false;
  }
  const ext = getFileExtension(file.fileName);
  if (ext.length > 0 && !SAFE_IMAGE_EXTENSIONS.has(ext)) {
    return false;
  }
  return true;
}

/**
 * Thumbnail auto-load eligibility: safe image MIME/extension and known size
 * strictly within the 4 MiB Flutter thumbnail cap (`mail_attachment_tile.dart:80`).
 */
export function isSafeThumbnailEligible(
  file: Pick<MailAttachmentItem, 'contentType' | 'fileName' | 'sizeBytes'>
): boolean {
  const size = file.sizeBytes;
  return (
    isDeclaredSafeImage(file) &&
    typeof size === 'number' &&
    Number.isFinite(size) &&
    size > 0 &&
    size <= MAIL_MAX_THUMBNAIL_BYTES
  );
}

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Decodes the leading bytes of a base64 string without relying on Node `Buffer`
 * or browser `atob`, for safe magic-byte inspection across React Native runtimes.
 */
export function decodeBase64PrefixBytes(
  base64: string,
  maxBytes = 32
): Uint8Array | null {
  const cleaned = base64.replace(/\s+/g, '');
  if (cleaned.length < 4) return null;

  const out: number[] = [];
  for (let i = 0; i + 3 < cleaned.length && out.length < maxBytes; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(cleaned[i] ?? '');
    const c1 = BASE64_ALPHABET.indexOf(cleaned[i + 1] ?? '');
    const ch2 = cleaned[i + 2] ?? '';
    const ch3 = cleaned[i + 3] ?? '';
    const c2 = ch2 === '=' ? -1 : BASE64_ALPHABET.indexOf(ch2);
    const c3 = ch3 === '=' ? -1 : BASE64_ALPHABET.indexOf(ch3);
    if (
      c0 < 0 ||
      c1 < 0 ||
      (ch2 !== '=' && c2 < 0) ||
      (ch3 !== '=' && c3 < 0)
    ) {
      return null;
    }
    const triple =
      (c0 << 18) | (c1 << 12) | ((c2 < 0 ? 0 : c2) << 6) | (c3 < 0 ? 0 : c3);
    out.push((triple >> 16) & 0xff);
    if (ch2 !== '=' && out.length < maxBytes) {
      out.push((triple >> 8) & 0xff);
    }
    if (ch3 !== '=' && out.length < maxBytes) {
      out.push(triple & 0xff);
    }
    if (ch2 === '=' || ch3 === '=') break;
  }

  return new Uint8Array(out);
}

/**
 * Sniffs raw file bytes and returns a safe image MIME ONLY for PNG, JPEG,
 * WebP, or GIF signatures. HTML, SVG, XHTML, XML, BMP, AVIF, PDF, and unknown
 * payloads return `null`.
 */
export function sniffSafeImageMimeFromBytes(
  bytes: Uint8Array
): MailSafeImageMime | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }

  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Validates that an image URI refers only to local data without any remote
 * host, query string, or credential token.
 */
export function isSafeLocalImageUri(uri: string | null | undefined): boolean {
  if (!uri) return false;
  const trimmed = uri.trim();
  if (trimmed.length === 0) return false;
  const lower = trimmed.toLowerCase();

  if (lower.startsWith('file://')) {
    if (trimmed.includes('?') || trimmed.includes('#')) return false;
    if (SENSITIVE_ERROR_PATTERN.test(trimmed)) return false;
    return trimmed.length > 'file://'.length;
  }

  if (lower.startsWith('data:')) {
    const match =
      /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
        trimmed
      );
    if (!match) return false;
    const prefix = decodeBase64PrefixBytes(match[2] ?? '', 16);
    if (!prefix) return false;
    const sniffed = sniffSafeImageMimeFromBytes(prefix);
    return sniffed !== null && sniffed === (match[1] ?? '').toLowerCase();
  }

  return false;
}

/**
 * Verifies local attachment data before rendering an image.
 * Never trusts sender-provided `contentType` alone.
 */
export function resolveSafeImagePreview(
  file: Pick<MailAttachmentItem, 'contentType' | 'fileName' | 'sizeBytes'>,
  data: MailAttachmentLocalData | null | undefined,
  maxBytes: number = MAIL_MAX_ATTACHMENT_BYTES
): MailAttachmentPreviewResolution {
  const declaredMime = mailAttachmentMimeType(file.contentType);

  if (isDangerousPreviewType(file.contentType, file.fileName)) {
    return { kind: 'fallback', reason: 'dangerous-type', declaredMime };
  }

  if (
    (typeof file.sizeBytes === 'number' &&
      Number.isFinite(file.sizeBytes) &&
      file.sizeBytes > maxBytes) ||
    (typeof data?.byteLength === 'number' &&
      Number.isFinite(data.byteLength) &&
      data.byteLength > maxBytes)
  ) {
    return { kind: 'fallback', reason: 'oversize', declaredMime };
  }

  if (!isDeclaredSafeImage(file)) {
    return { kind: 'fallback', reason: 'unsupported-type', declaredMime };
  }

  if (!data) {
    return { kind: 'fallback', reason: 'unverified-type', declaredMime };
  }

  let verifiedMime: MailSafeImageMime | null = null;
  const cleanBase64 = data.base64 ? data.base64.replace(/\s+/g, '') : '';

  if (data.bytes && data.bytes.length > 0) {
    if (data.bytes.length > maxBytes) {
      return { kind: 'fallback', reason: 'oversize', declaredMime };
    }
    verifiedMime = sniffSafeImageMimeFromBytes(data.bytes);
    if (!verifiedMime) {
      return { kind: 'fallback', reason: 'unverified-type', declaredMime };
    }
  } else if (cleanBase64.length > 0) {
    const estimatedBytes = Math.floor((cleanBase64.length * 3) / 4);
    if (estimatedBytes > maxBytes) {
      return { kind: 'fallback', reason: 'oversize', declaredMime };
    }
    const prefix = decodeBase64PrefixBytes(cleanBase64, 16);
    if (!prefix) {
      return { kind: 'fallback', reason: 'unverified-type', declaredMime };
    }
    verifiedMime = sniffSafeImageMimeFromBytes(prefix);
    if (!verifiedMime) {
      return { kind: 'fallback', reason: 'unverified-type', declaredMime };
    }
  } else if (data.detectedMimeType) {
    if (isDangerousPreviewType(data.detectedMimeType, file.fileName)) {
      return { kind: 'fallback', reason: 'dangerous-type', declaredMime };
    }
    const detected = mailAttachmentMimeType(data.detectedMimeType);
    if (!isSafeImageMime(detected)) {
      return { kind: 'fallback', reason: 'unverified-type', declaredMime };
    }
    verifiedMime = detected;
  } else {
    return { kind: 'fallback', reason: 'unverified-type', declaredMime };
  }

  if (data.localUri !== undefined) {
    if (!isSafeLocalImageUri(data.localUri)) {
      return { kind: 'fallback', reason: 'unsafe-uri', declaredMime };
    }
    return { kind: 'image', mime: verifiedMime, uri: data.localUri.trim() };
  }

  if (cleanBase64.length > 0) {
    const dataUri = `data:${verifiedMime};base64,${cleanBase64}`;
    if (!isSafeLocalImageUri(dataUri)) {
      return { kind: 'fallback', reason: 'unsafe-uri', declaredMime };
    }
    return { kind: 'image', mime: verifiedMime, uri: dataUri };
  }

  return { kind: 'fallback', reason: 'unsafe-uri', declaredMime };
}

/**
 * Strips/redacts any error text that could contain a URL or auth token so
 * protected addresses never appear in UI text or error banners.
 */
export function sanitizeMailError(error: unknown, fallback: string): string {
  const message =
    typeof error === 'string'
      ? error.trim()
      : error instanceof Error
        ? error.message.trim()
        : '';
  if (!message || SENSITIVE_ERROR_PATTERN.test(message)) {
    return fallback;
  }
  return message;
}

/**
 * Computes bounded thumbnail aspect ratio matching Flutter
 * `mailAttachmentAspectRatio` (`mail_attachment_tile.dart:25-51`).
 */
export function computeAttachmentAspectRatio(
  file: Pick<MailAttachmentItem, 'width' | 'height' | 'contentType'>
): number {
  const parseParam = (name: 'width' | 'height'): number | null => {
    const type = file.contentType ?? '';
    const match = new RegExp(`(?:^|;)\\s*${name}=\\s*"?([0-9.]+)`, 'i').exec(
      type
    );
    if (!match?.[1]) return null;
    const parsed = Number.parseFloat(match[1]);
    return Number.isFinite(parsed) ? parsed : null;
  };

  const width =
    typeof file.width === 'number' && Number.isFinite(file.width)
      ? file.width
      : parseParam('width');
  const height =
    typeof file.height === 'number' && Number.isFinite(file.height)
      ? file.height
      : parseParam('height');

  if (
    width !== null &&
    height !== null &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0 &&
    width <= 32768 &&
    height <= 32768
  ) {
    return width / height;
  }
  return 3 / 2;
}

/**
 * Responsive attachment grid column count matching Flutter
 * `mailAttachmentGridColumns` (`mail_reader_thread_header.dart:169-174`).
 */
export function computeAttachmentGridColumns(width: number): 1 | 2 | 3 {
  if (width >= 640) return 3;
  if (width >= 400) return 2;
  return 1;
}
