import { type NextRequest, NextResponse } from 'next/server';
import { MAX_PAYLOAD_SIZE } from './constants';
import { whiteboardSaveByteLimit } from './whiteboard-request-policy';

/**
 * Routes whose handler admits the verified account (fail closed) before a
 * bounded body read. The proxy never reads these bodies: it rejects a declared
 * oversized length unread and leaves the stream to the admitted handler.
 */
const HANDLER_ADMITTED_BODY_ROUTES: ReadonlyArray<{
  method: string;
  pathname: string;
}> = [{ method: 'POST', pathname: '/api/v1/product-feedback' }];

/** Same path as `MEET_CHAT_FILE_UPLOAD_PATH`. The handler admits the participant first. */
const MEET_CHAT_FILE_UPLOAD_PATH = /^\/api\/meet-call\/[^/]+\/files$/u;

export function isHandlerAdmittedBodyRequest(
  req: Pick<NextRequest, 'method' | 'nextUrl'>
) {
  const method = req.method.toUpperCase();
  if (
    method === 'POST' &&
    MEET_CHAT_FILE_UPLOAD_PATH.test(req.nextUrl.pathname)
  )
    return true;
  return HANDLER_ADMITTED_BODY_ROUTES.some(
    (route) =>
      route.method === method && route.pathname === req.nextUrl.pathname
  );
}

function payloadTooLarge() {
  return NextResponse.json(
    { error: 'Payload Too Large', message: 'Request body exceeds limit' },
    {
      status: 413,
      headers: { 'Cache-Control': 'private, no-store' },
    }
  );
}

function byteLimitFor(req: NextRequest, maxBytes: number) {
  return whiteboardSaveByteLimit(req) ?? maxBytes;
}

async function requestBodyExceedsLimit(req: NextRequest, maxBytes: number) {
  const body = req.clone().body;
  if (!body) return false;
  const reader = body.getReader();
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return false;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        void reader.cancel().catch(() => {});
        return true;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Header-only cap: rejects a declared oversized or malformed Content-Length
 * without touching the body, so it can run before rate admission.
 */
export function guardApiProxyContentLength(
  req: NextRequest,
  maxBytes = MAX_PAYLOAD_SIZE
) {
  const header = req.headers.get('content-length');
  if (header === null) return null;
  const declared = header.trim();
  return !/^\d+$/.test(declared) ||
    Number(declared) > byteLimitFor(req, maxBytes)
    ? payloadTooLarge()
    : null;
}

/** Whiteboard saves have a dedicated cap; other routes default to 512 KiB. */
export async function guardApiProxyBody(
  req: NextRequest,
  maxBytes = MAX_PAYLOAD_SIZE
) {
  const lengthResponse = guardApiProxyContentLength(req, maxBytes);
  if (lengthResponse) return lengthResponse;
  return (await requestBodyExceedsLimit(req, byteLimitFor(req, maxBytes)))
    ? payloadTooLarge()
    : null;
}
