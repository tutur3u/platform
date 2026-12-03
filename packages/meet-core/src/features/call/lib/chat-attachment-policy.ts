/** In-meeting chat files. The proxy and the route share this cap. */
export const MEET_CHAT_FILE_MAX_BYTES = 25 * 1024 * 1024;
export const MEET_CHAT_FILE_MAX_COUNT = 5;
/** Multipart framing around one file. The proxy rejects a larger Content-Length unread. */
export const MEET_CHAT_FILE_HEADROOM_BYTES = 64 * 1024;
export const MEET_CHAT_FILE_REQUEST_MAX_BYTES =
  MEET_CHAT_FILE_MAX_BYTES + MEET_CHAT_FILE_HEADROOM_BYTES;

export const MEET_CHAT_FILE_UPLOAD_PATH = /^\/api\/meet-call\/[^/]+\/files$/u;

const MEET_CHAT_FILE_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'application/pdf',
  'text/plain',
  'application/zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
] as const;

export type MeetChatFileContentType =
  (typeof MEET_CHAT_FILE_CONTENT_TYPES)[number];

export type ChatFileRejection =
  | 'file_too_large'
  | 'file_too_many'
  | 'file_type';

export function isMeetChatFileUpload(method: string, pathname: string) {
  return (
    method.toUpperCase() === 'POST' && MEET_CHAT_FILE_UPLOAD_PATH.test(pathname)
  );
}

/** Byte cap for this POST, or undefined so the caller keeps its default. */
export function meetChatFileProxyLimit(method: string, pathname: string) {
  return isMeetChatFileUpload(method, pathname)
    ? MEET_CHAT_FILE_REQUEST_MAX_BYTES
    : undefined;
}

export function isAllowedChatFileType(
  contentType: string
): contentType is MeetChatFileContentType {
  return (MEET_CHAT_FILE_CONTENT_TYPES as readonly string[]).includes(
    contentType
  );
}

export function rejectChatFile(
  file: { size: number; type: string },
  existingCount: number
): ChatFileRejection | null {
  if (existingCount >= MEET_CHAT_FILE_MAX_COUNT) return 'file_too_many';
  if (!file.size || file.size > MEET_CHAT_FILE_MAX_BYTES)
    return 'file_too_large';
  if (!isAllowedChatFileType(file.type)) return 'file_type';
  return null;
}

export function formatChatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
