import { InternalApiError } from '@tuturuuu/internal-api/client';

export type DocsErrorReason =
  | 'offline'
  | 'sign_in'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'server'
  | 'unknown';

export type DocsErrorDetail = {
  reason: DocsErrorReason;
  /** Shown verbatim so people can report it; null when the reason is enough. */
  reference: string | null;
};

/** Maps a failed Docs request to the reason a person can act on. */
export function docsErrorDetail(
  error: unknown,
  online = typeof navigator === 'undefined' ? true : navigator.onLine
): DocsErrorDetail {
  if (error instanceof InternalApiError) {
    const reference = `${error.code ?? 'HTTP'} · ${error.status}`;
    if (error.status === 401) return { reason: 'sign_in', reference: null };
    if (error.status === 403) return { reason: 'forbidden', reference: null };
    if (error.status === 404 || error.status === 410)
      return { reason: 'not_found', reference };
    if (error.status === 429) return { reason: 'rate_limited', reference };
    if (error.status >= 500) return { reason: 'server', reference };
    return { reason: 'unknown', reference };
  }
  // fetch rejects with a TypeError when the request never reached a server.
  if (!online || error instanceof TypeError)
    return { reason: 'offline', reference: null };
  const message = error instanceof Error ? error.message.slice(0, 120) : null;
  return { reason: 'unknown', reference: message || null };
}

/**
 * Web refuses a rename or delete while the doc has a live editing room; the
 * person resolves it from the editor.
 */
export function isDocsRoomActive(error: unknown) {
  return (
    error instanceof InternalApiError &&
    error.status === 409 &&
    error.code === 'DOCS_ROOM_ACTIVE'
  );
}
