import { FormatError, type Json, requireString } from './models';
import { isFileLink } from './message';
import { OfflineError } from './request';

/** Where the server wants one file, for a short time. */
export type UploadTarget = {
  id: string;
  url: string;
  headers: Record<string, string>;
};

export function parseUploadTarget(json: Json): UploadTarget {
  if (!isFileLink(json.signedUrl)) throw new FormatError('signedUrl');
  return {
    id: requireString(json, 'id'),
    url: json.signedUrl,
    headers: {
      'Content-Type': requireString(json, 'contentType'),
      ...(typeof json.token === 'string' && {
        Authorization: `Bearer ${json.token}`,
      }),
    },
  };
}

export type Upload = (
  uri: string,
  target: UploadTarget,
  onProgress: (part: number) => void,
  signal: AbortSignal
) => Promise<void>;

/** A phone with a weak signal still sends 100 MB, but not without end. */
const TIMEOUT_MS = 20 * 60_000;

/**
 * Sends a file of this phone straight to the center's storage. `fetch` says
 * nothing about progress, and React Native reads a body with a `uri` from disk.
 */
export const uploadFile: Upload = (uri, target, onProgress, signal) =>
  new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const fail = () => reject(new OfflineError());
    request.open('PUT', target.url);
    request.withCredentials = false;
    request.timeout = TIMEOUT_MS;
    for (const [name, value] of Object.entries(target.headers)) {
      request.setRequestHeader(name, value);
    }
    request.upload.onprogress = ({ loaded, total }) => {
      if (total > 0) onProgress(loaded / total);
    };
    request.onload = () =>
      request.status >= 200 && request.status < 300 ? resolve() : fail();
    request.onerror = fail;
    request.ontimeout = fail;
    request.onabort = fail;
    signal.addEventListener('abort', () => request.abort());
    if (signal.aborted) return fail();
    request.send({ uri } as unknown as XMLHttpRequestBodyInit);
  });
