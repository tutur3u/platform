import { parseHttpUrl } from '../../logic/shared/url';

/** Minimum supported duration display granularity (1 minute). */
export const MIN_DRIVE_EXPORT_LINK_TTL_SECONDS = 60;

/** Signed preview URL lifetime requested by Drive (1 hour), from drive_repository.dart. */
export const DRIVE_PREVIEW_SIGNED_URL_TTL_SECONDS = 60 * 60;

export interface DrivePreviewFile {
  readonly path: string;
  readonly name: string;
  readonly size?: number | null;
  readonly contentType?: string | null;
  readonly updatedAtLabel?: string | null;
}

/**
 * File type recognised by the host from the file's own first bytes (magic bytes).
 * `'unknown'` means the bytes did not match PNG, JPEG, WebP, GIF, or PDF.
 */
export type DriveSniffedFileType =
  | 'png'
  | 'jpeg'
  | 'webp'
  | 'gif'
  | 'pdf'
  | 'unknown';

export interface DrivePreviewResource {
  readonly scopeKey: string;
  readonly filePath: string;
  readonly signedUrl: string;
  /** Required file type recognised by the host from the file's own first bytes. */
  readonly sniffedType: DriveSniffedFileType;
}

export type DrivePreviewKind =
  | 'image'
  | 'pdf'
  | 'blocked-web-document'
  | 'unsupported';

export interface DrivePreviewClassification {
  readonly kind: DrivePreviewKind;
  readonly typeLabel: string | null;
  readonly extension: string | null;
}

export interface DriveExportLinkItem {
  readonly path: string;
  readonly relativePath: string;
  readonly url: string;
  readonly size?: number | null;
  readonly contentType?: string | null;
}

export interface DriveExportLinksData {
  readonly scopeKey: string;
  readonly folderPath: string;
  readonly folderName?: string;
  readonly generatedAt?: string;
  readonly files: readonly DriveExportLinkItem[];
}

export type DriveExportLinksStatus =
  | 'confirm'
  | 'loading'
  | 'ready'
  | 'empty'
  | 'error'
  | 'no-permission';

export interface DriveExportDurationSpec {
  readonly unit: 'days' | 'hours' | 'minutes';
  readonly count: number;
}

const BLOCKED_WEB_MIME_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'image/svg',
  'application/svg+xml',
]);

const BLOCKED_WEB_EXTENSIONS = new Set([
  'html',
  'htm',
  'xhtml',
  'shtml',
  'mhtml',
  'mht',
  'svg',
  'svgz',
]);

const SNIFFED_IMAGE_MIME_LABELS: Record<
  Exclude<DriveSniffedFileType, 'pdf' | 'unknown'>,
  string
> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

const URL_OR_TOKEN_LEAK_PATTERN =
  /(:\/\/|\/storage\/export\/|\/storage\/share|\btoken=|\bsig=|\bsignature=|x-amz-signature)/i;

export function normalizeDrivePath(path: string | null | undefined): string {
  if (!path) return '';
  return path.trim().replace(/^\/+|\/+$/g, '');
}

/**
 * Checks a URL through the shared URL parser and accepts only HTTPS addresses.
 */
export function resolveSafeHttpsUrl(
  raw: string | null | undefined
): string | null {
  const parsed = parseHttpUrl(raw);
  if (parsed === null || parsed.scheme !== 'https') {
    return null;
  }
  return parsed.href;
}

/**
 * Returns only the validated HTTPS host (and explicit port when present) for
 * compact UI display without exposing path tokens or query parameters.
 */
export function formatSafeHttpsOriginLabel(
  raw: string | null | undefined
): string | null {
  const parsed = parseHttpUrl(raw);
  if (parsed === null || parsed.scheme !== 'https') {
    return null;
  }
  return parsed.port !== null ? `${parsed.host}:${parsed.port}` : parsed.host;
}

/**
 * Prevents URLs or bearer link tokens from appearing in user-facing error text.
 */
export function sanitizeDriveErrorText(
  raw: string | null | undefined,
  fallback: string
): string {
  const trimmed = raw?.trim() ?? '';
  if (trimmed.length === 0) return fallback;
  if (URL_OR_TOKEN_LEAK_PATTERN.test(trimmed)) return fallback;
  return trimmed;
}

export function normalizeMimeType(
  contentType: string | null | undefined
): string | null {
  if (!contentType) return null;
  const base = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return base.length > 0 ? base : null;
}

export function extractFileExtension(
  nameOrPath: string | null | undefined
): string | null {
  if (!nameOrPath) return null;
  const cleaned = nameOrPath.trim().split('/').pop() ?? '';
  const dotIdx = cleaned.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === cleaned.length - 1) return null;
  const ext = cleaned.slice(dotIdx + 1).toLowerCase();
  return /^[a-z0-9]+$/.test(ext) ? ext : null;
}

/**
 * Classifies whether a Drive file can be previewed inline.
 * Web-page and SVG endings in either the name or path are always refused.
 * Inline preview is allowed only when the host recognised PNG, JPEG, WebP,
 * GIF, or PDF from the file's own first bytes; name, extension, and server
 * MIME type alone never permit inline rendering.
 */
export function classifyDrivePreview(
  file: Pick<DrivePreviewFile, 'name' | 'path' | 'contentType'>,
  sniffedType: DriveSniffedFileType
): DrivePreviewClassification {
  const mime = normalizeMimeType(file.contentType);
  const nameExt = extractFileExtension(file.name);
  const pathExt = extractFileExtension(file.path);
  const ext = nameExt ?? pathExt;

  const fallbackLabel = mime ?? (ext ? ext.toUpperCase() : null);

  const hasBlockedNameExt =
    nameExt !== null && BLOCKED_WEB_EXTENSIONS.has(nameExt);
  const hasBlockedPathExt =
    pathExt !== null && BLOCKED_WEB_EXTENSIONS.has(pathExt);

  if (
    hasBlockedNameExt ||
    hasBlockedPathExt ||
    (mime !== null && BLOCKED_WEB_MIME_TYPES.has(mime))
  ) {
    const blockedExt = hasBlockedNameExt
      ? nameExt
      : hasBlockedPathExt
        ? pathExt
        : ext;
    const webLabel =
      blockedExt === 'svg' || blockedExt === 'svgz' || mime?.includes('svg')
        ? (mime ?? 'SVG')
        : (mime ?? 'HTML');
    return {
      kind: 'blocked-web-document',
      typeLabel: webLabel,
      extension: blockedExt,
    };
  }

  if (
    sniffedType === 'png' ||
    sniffedType === 'jpeg' ||
    sniffedType === 'webp' ||
    sniffedType === 'gif'
  ) {
    return {
      kind: 'image',
      typeLabel: SNIFFED_IMAGE_MIME_LABELS[sniffedType],
      extension: ext,
    };
  }

  if (sniffedType === 'pdf') {
    return {
      kind: 'pdf',
      typeLabel: 'application/pdf',
      extension: ext,
    };
  }

  return {
    kind: 'unsupported',
    typeLabel: fallbackLabel,
    extension: ext,
  };
}

export function isMatchingDrivePreview(
  preview: DrivePreviewResource | null | undefined,
  scopeKey: string,
  filePath: string | null | undefined
): preview is DrivePreviewResource {
  if (!preview || !filePath) return false;
  return (
    preview.scopeKey === scopeKey &&
    normalizeDrivePath(preview.filePath) === normalizeDrivePath(filePath)
  );
}

export function isMatchingDriveExportLinks(
  data: DriveExportLinksData | null | undefined,
  scopeKey: string,
  folderPath: string
): data is DriveExportLinksData {
  if (!data) return false;
  return (
    data.scopeKey === scopeKey &&
    normalizeDrivePath(data.folderPath) === normalizeDrivePath(folderPath)
  );
}

/**
 * Resolves a human-readable duration unit and count only from a server-confirmed
 * TTL in seconds passed by the host. Returns null when no confirmed duration is
 * available so the UI never names an unconfirmed time.
 */
export function resolveExportLinkDurationSpec(
  ttlSeconds: number | null
): DriveExportDurationSpec | null {
  if (
    typeof ttlSeconds !== 'number' ||
    !Number.isFinite(ttlSeconds) ||
    ttlSeconds <= 0
  ) {
    return null;
  }

  const seconds = Math.max(
    MIN_DRIVE_EXPORT_LINK_TTL_SECONDS,
    Math.floor(ttlSeconds)
  );

  if (seconds >= 86400) {
    return { unit: 'days', count: Math.round(seconds / 86400) };
  }
  if (seconds >= 3600) {
    return { unit: 'hours', count: Math.round(seconds / 3600) };
  }
  return { unit: 'minutes', count: Math.max(1, Math.round(seconds / 60)) };
}
