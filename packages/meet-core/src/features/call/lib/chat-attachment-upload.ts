export type ChatUploadErrorKey =
  | 'file_too_large'
  | 'file_type'
  | 'file_quota'
  | 'file_join'
  | 'file_blocked'
  | 'file_retry';

export type ChatUploadItem = {
  key: string;
  name: string;
  size: number;
  contentType: string;
  previewUrl?: string;
  status: 'uploading' | 'ready' | 'failed';
  progress: number;
  id?: string;
  errorKey?: ChatUploadErrorKey;
};

function recordField(error: object, key: string) {
  if (!Object.hasOwn(error, key)) return undefined;
  return Reflect.get(error, key);
}

export function chatUploadErrorKey(error: unknown): ChatUploadErrorKey {
  if (!error || typeof error !== 'object') return 'file_retry';
  const status = recordField(error, 'status');
  const code = recordField(error, 'code');
  if (status === 413 || code === 'file_too_large') return 'file_too_large';
  if (status === 415 || code === 'file_type') return 'file_type';
  if (status === 429 || code === 'file_quota') return 'file_quota';
  // A non-JSON 403 comes from the edge security filter, not from Meet's
  // participant check, so it must not tell a joined person to join.
  if (code === 'edge_blocked') return 'file_blocked';
  if (status === 403 || code === 'file_join') return 'file_join';
  return 'file_retry';
}

export function isChatUploadAbort(error: unknown) {
  return error instanceof Error && error.name === 'AbortError';
}

export function chatUploadsBlockSend(items: readonly ChatUploadItem[]) {
  return items.some((item) => item.status === 'uploading');
}

export function readyChatUploadIds(items: readonly ChatUploadItem[]) {
  return items.flatMap((item) =>
    item.status === 'ready' && item.id ? [item.id] : []
  );
}

export function appendChatUpload(
  items: readonly ChatUploadItem[],
  item: ChatUploadItem
) {
  return [...items, item];
}

export function patchChatUpload(
  items: readonly ChatUploadItem[],
  key: string,
  patch: Partial<ChatUploadItem>
) {
  return items.map((item) => (item.key === key ? { ...item, ...patch } : item));
}

export function removeChatUpload(
  items: readonly ChatUploadItem[],
  key: string
) {
  return items.filter((item) => item.key !== key);
}

export function withoutSentChatUploads(
  items: readonly ChatUploadItem[],
  sentIds: ReadonlySet<string>
) {
  return items.filter((item) => !item.id || !sentIds.has(item.id));
}
