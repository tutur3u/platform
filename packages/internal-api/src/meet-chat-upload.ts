import {
  encodePathSegment,
  getInternalApiClient,
  resolveInternalApiUrl,
} from './client';
import { InternalApiError } from './internal-api-error';

type MeetChatFileReceipt = {
  id: string;
  name: string;
  size: number;
  contentType: string;
};

export type MeetChatFileUploadOptions = {
  clientUploadId: string;
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
};

export function uploadMeetChatFile(
  meetingId: string,
  file: File,
  options: MeetChatFileUploadOptions
) {
  const path = `/api/meet-call/${encodePathSegment(meetingId)}/files`;
  const form = new FormData();
  form.set('file', file);
  const headers = {
    'X-Meet-Chat-Upload-Id': options.clientUploadId,
    'X-Meet-Chat-Upload-Bytes': String(file.size),
  };
  if (typeof XMLHttpRequest === 'undefined' || !options.onProgress)
    return getInternalApiClient().json<MeetChatFileReceipt>(path, {
      method: 'POST',
      body: form,
      headers,
      signal: options.signal,
    });
  const url = resolveInternalApiUrl(path);
  return new Promise<MeetChatFileReceipt>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.withCredentials = true;
    for (const [name, value] of Object.entries(headers))
      xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable)
        options.onProgress?.(event.loaded, event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as MeetChatFileReceipt);
        } catch (error) {
          reject(error);
        }
        return;
      }
      let code: string | undefined;
      let message = `Internal API request failed: ${xhr.status}`;
      try {
        const body = JSON.parse(xhr.responseText) as {
          code?: string;
          error?: string;
          message?: string;
        };
        code = body.code;
        message = body.message || body.error || message;
      } catch {
        // The status still selects the composer error.
      }
      reject(new InternalApiError(message, xhr.status, code));
    };
    xhr.onerror = () => reject(new InternalApiError('Upload failed', 0));
    xhr.onabort = () =>
      reject(new DOMException('Upload cancelled', 'AbortError'));
    options.signal?.addEventListener('abort', () => xhr.abort(), {
      once: true,
    });
    xhr.send(form);
  });
}

export function releaseMeetChatFile(meetingId: string, clientUploadId: string) {
  return getInternalApiClient().json<{ ok: boolean }>(
    `/api/meet-call/${encodePathSegment(meetingId)}/files`,
    {
      method: 'DELETE',
      body: JSON.stringify({ clientUploadId }),
    }
  );
}
