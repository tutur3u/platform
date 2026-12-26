export const FEEDBACK_SUBJECT_MAX_RUNES = 160;
export const FEEDBACK_DETAILS_MAX_RUNES = 8000;
export const FEEDBACK_MEDIA_MAX_BYTES = 2_097_152;

export const ALLOWED_FEEDBACK_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

export type FeedbackMediaMimeType =
  (typeof ALLOWED_FEEDBACK_MIME_TYPES)[number];

export interface ProductFeedbackMedia {
  contentType: string;
  byteSize: number;
  /** Base64-encoded image payload for upload. */
  data: string;
  uri?: string;
  label?: string;
}

export interface ProductFeedbackDraft {
  title: string;
  body: string;
  media: ProductFeedbackMedia | null;
}

export interface ProductFeedbackReceipt {
  id: string;
  createdAt: string;
}

export interface ProductFeedbackErrorLike {
  statusCode?: number;
}

/**
 * Counts Unicode code points so surrogate pairs match server character bounds.
 */
export function countCodePoints(text: string): number {
  return Array.from(text).length;
}

export function isValidFeedbackMedia(media: ProductFeedbackMedia): boolean {
  if (media.byteSize <= 0 || media.byteSize > FEEDBACK_MEDIA_MAX_BYTES) {
    return false;
  }
  if (media.data.trim().length === 0) {
    return false;
  }
  return (ALLOWED_FEEDBACK_MIME_TYPES as readonly string[]).includes(
    media.contentType
  );
}

const DETERMINISTIC_REJECTION_CODES = new Set([400, 401, 403, 413, 429]);

export function isDeterministicRejectionStatus(
  statusCode: number | undefined
): boolean {
  return (
    statusCode !== undefined && DETERMINISTIC_REJECTION_CODES.has(statusCode)
  );
}

export function extractErrorStatusCode(error: unknown): number | undefined {
  if (error !== null && typeof error === 'object' && 'statusCode' in error) {
    const statusCode = (error as ProductFeedbackErrorLike).statusCode;
    return typeof statusCode === 'number' ? statusCode : undefined;
  }
  return undefined;
}
