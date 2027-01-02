import {
  encodePathSegment,
  getInternalApiClient,
} from '@tuturuuu/internal-api/client';
import { uploadFileWithSignedUrl } from '@tuturuuu/internal-api/storage';
import type { MessageMediaKind } from '@tuturuuu/users-core/lib/message-content';

const api = getInternalApiClient();
/** Where the files of a text are kept, as its API is named. */
export type MediaSource = 'parent-portal/announcements/media' | 'post-media';
const media = (wsId: string, source: MediaSource, path = '') =>
  `/api/v1/workspaces/${encodePathSegment(wsId)}/${source}${path}`;

export type MessageFileLink = { id: string; url: string };
export type MessageUpload = {
  id: string;
  signedUrl: string;
  token: string | null;
  contentType: string;
};

/** Links to the files of a text. A file that is not ready is left out. */
export const listMessageFiles = (
  wsId: string,
  source: MediaSource,
  ids: string[]
) =>
  api.json<{ media: MessageFileLink[] }>(
    media(wsId, source, `?ids=${encodeURIComponent(ids.join(','))}`),
    { cache: 'no-store' }
  );

export const startMessageUpload = (
  wsId: string,
  source: MediaSource,
  kind: MessageMediaKind,
  file: File
) =>
  api.json<MessageUpload>(media(wsId, source), {
    body: JSON.stringify({ kind, type: file.type, size: file.size }),
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    method: 'POST',
  });

/** Uploads the file, then asks the server to check it. */
export async function finishMessageUpload(
  wsId: string,
  source: MediaSource,
  upload: MessageUpload,
  file: File,
  onProgress: (percent: number) => void
) {
  await uploadFileWithSignedUrl(
    file,
    {
      signedUrl: upload.signedUrl,
      contentType: upload.contentType,
      path: upload.id,
      fullPath: null,
      ...(upload.token && { token: upload.token }),
    },
    fetch,
    ({ percent }) => onProgress(Math.min(99, Math.round(percent)))
  );
  return api.json<MessageFileLink>(
    media(wsId, source, `/${encodePathSegment(upload.id)}`),
    {
      body: '{}',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    }
  );
}
