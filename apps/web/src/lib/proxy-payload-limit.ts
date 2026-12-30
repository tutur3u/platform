import { officeContentRequestLimit } from '@tuturuuu/utils/office-request-policy';
import {
  isTrustedDocsServiceRequest,
  isTrustedRealtimeServiceRequest,
} from '@tuturuuu/utils/realtime-service-ticket';
import { visionBoardRequestLimit } from '@tuturuuu/utils/vision-request-policy';
import {
  MAX_WIKI_ASSET_BYTES,
  MAX_WIKI_IMPORT_BYTES,
  MAX_WIKI_PAGE_PUT_BYTES,
} from '@tuturuuu/wiki-core/source/schemas';
import type { NextRequest } from 'next/server';
import { externalProjectUploadProxyPayloadLimit } from './external-projects/upload-proxy-payload-limit';
import { feedbackProxyPayloadLimit } from './product-feedback-limits';
import { profileMediaProxyPayloadLimit } from './profile-media-proxy';

/** Per-route body caps for the Web proxy guard; undefined keeps its default. */
export function webProxyPayloadLimit(
  req: Pick<NextRequest, 'headers' | 'method' | 'nextUrl'>
) {
  const { pathname } = req.nextUrl;
  if (isTrustedDocsServiceRequest(pathname, req.headers, req.method))
    return 512 * 1024;
  const officeLimit = officeContentRequestLimit(req);
  if (officeLimit !== undefined) return officeLimit;
  const visionLimit = visionBoardRequestLimit(req);
  if (visionLimit !== undefined) return visionLimit;
  const wikiAction =
    /^\/api\/v1\/workspaces\/[^/]+\/wiki\/spaces\/[a-z0-9][a-z0-9-]{1,62}\/(pages|import|assets)\/?$/.exec(
      pathname
    )?.[1];
  if (wikiAction === 'pages' && req.method === 'PUT')
    return MAX_WIKI_PAGE_PUT_BYTES;
  if (wikiAction === 'import' && req.method === 'POST')
    return MAX_WIKI_IMPORT_BYTES;
  if (wikiAction === 'assets' && req.method === 'POST')
    return MAX_WIKI_ASSET_BYTES;
  if (
    (pathname === '/api/v1/internal/playground-execution/export' ||
      pathname === '/api/v1/realtime/programming/checkpoint' ||
      pathname === '/api/v1/realtime/whiteboard/checkpoint') &&
    isTrustedRealtimeServiceRequest(pathname, req.headers, req.method)
  ) {
    return 3 * 1024 * 1024;
  }
  return (
    profileMediaProxyPayloadLimit(req.method, req.nextUrl) ??
    feedbackProxyPayloadLimit(req.method, req.nextUrl.pathname) ??
    externalProjectUploadProxyPayloadLimit(
      req.method,
      req.nextUrl.pathname,
      req.headers.get('content-type')
    )
  );
}
