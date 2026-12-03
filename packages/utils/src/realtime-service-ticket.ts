import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Service tickets minted by Meet and its realtime Worker for platform
 * callbacks. The API proxy otherwise treats every bearer token as a Supabase
 * access token and answers 401 before the route can verify the ticket, so a
 * verified ticket on exactly its own route is a trusted service request.
 *
 * Bounds: POST only; the route, the ticket audience and the ticket kind must
 * match one of the pairs below; the ticket must be unexpired. The route
 * verifies the same ticket again (and its topic, ids and version), so this only
 * exempts the proxy's session and anonymous-scanner checks. A ticket can be
 * replayed within its lifetime; the route's own checks decide the
 * outcome of a replay, and tickets are not single-use.
 */
const SERVICE_ROUTES: Record<
  string,
  { audience: string; kinds: ReadonlySet<string>; playground?: true }
> = {
  '/api/v1/internal/playground-execution/source': {
    audience: 'tuturuuu.meet.playground-source',
    kinds: new Set(['playground-source']),
    playground: true,
  },
  '/api/v1/internal/playground-execution/export': {
    audience: 'tuturuuu.meet.playground-export',
    kinds: new Set(['playground-export']),
    playground: true,
  },
  '/api/v1/realtime/meet/event-room-policy': {
    audience: 'tuturuuu.meet.event-room-policy',
    kinds: new Set(['event-room-policy']),
  },
  '/api/v1/realtime/documents/checkpoint': {
    audience: 'tuturuuu.channels',
    kinds: new Set(['document-checkpoint']),
  },
  '/api/v1/realtime/whiteboard/checkpoint': {
    audience: 'tuturuuu.meet.whiteboard',
    kinds: new Set(['checkpoint']),
  },
  '/api/v1/realtime/programming/checkpoint': {
    audience: 'tuturuuu.collaboration',
    kinds: new Set(['checkpoint', 'runner-files']),
  },
};
export const REALTIME_SERVICE_TICKET_ROUTES = new Set(
  Object.keys(SERVICE_ROUTES)
);

function decodeSignedPayload(
  token: string,
  secret: string
): Record<string, unknown> | null {
  if (token.length > 16384) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (
    !encoded ||
    !signature ||
    !/^[A-Za-z0-9_-]+$/.test(encoded) ||
    !/^[A-Za-z0-9_-]+$/.test(signature)
  )
    return null;
  const expected = createHmac('sha256', secret).update(encoded).digest();
  const received = Buffer.from(signature, 'base64url');
  if (
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  )
    return null;
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  return payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : null;
}

/** Verify a ticket for one exact route; null unless signature, audience, kind and expiry all match. */
export function verifyRealtimeServiceTicket(
  pathname: string,
  token: string | null | undefined,
  secret: string | undefined,
  now = Date.now()
): { kind: string; exp: number } | null {
  const route = SERVICE_ROUTES[pathname];
  if (!route || !token || !secret?.trim()) return null;
  if (route.playground && (secret.trim().length < 32 || token.length > 2048))
    return null;
  const payload = decodeSignedPayload(token, secret.trim());
  if (!payload) return null;
  const { aud, kind, exp } = payload;
  if (
    aud !== route.audience ||
    typeof kind !== 'string' ||
    !route.kinds.has(kind) ||
    typeof exp !== 'number' ||
    !Number.isFinite(exp) ||
    exp * 1000 <= now ||
    (route.playground && (!Number.isInteger(exp) || exp * 1000 > now + 60_000))
  )
    return null;
  return { kind, exp };
}

export function isTrustedRealtimeServiceRequest(
  pathname: string,
  headers: Headers,
  method: string | undefined,
  secret?: string
) {
  if (method !== 'POST') return false;
  const token = headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  const routeSecret =
    secret ??
    (SERVICE_ROUTES[pathname]?.playground
      ? process.env.PLAYGROUND_SOURCE_TICKET_SECRET
      : process.env.MEET_REALTIME_TOKEN_SECRET);
  return verifyRealtimeServiceTicket(pathname, token, routeSecret) !== null;
}

export function isTrustedDocsServiceRequest(
  pathname: string,
  headers: Headers,
  method?: string
) {
  if (method !== 'POST') return false;
  const operation =
    pathname === '/api/v1/realtime/docs/publish'
      ? 'publish'
      : pathname === '/api/v1/realtime/docs/stop'
        ? 'stop'
        : null;
  const secret = process.env.DOCS_REALTIME_SERVICE_SECRET?.trim();
  const token = headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!operation || !secret || !token) return false;
  const payload = decodeSignedPayload(token, secret);
  const now = Date.now();
  const exp = payload?.exp;
  return (
    payload?.aud === 'tuturuuu.docs.service' &&
    payload.operation === operation &&
    typeof exp === 'number' &&
    Number.isInteger(exp) &&
    exp * 1000 > now &&
    exp * 1000 <= now + 60_000
  );
}

/** The Meet room's outbox delivery route, inside the Meet Worker. */
export const MEET_SELF_OUTBOX_PATH = '/api/meet-ai/self/outbox';
/** The Meet room's chat-upload delete route, inside the Meet Worker. */
export const MEET_CHAT_UPLOAD_CLEANUP_PATH =
  '/api/meet-call/chat-upload-deletes';
/** Outbox credentials live 60 s plus 30 s of clock skew at most. */
const MEET_SELF_OUTBOX_MAX_LIFETIME_MS = 90_000;

/**
 * The realtime room's per-delivery outbox credential: HMAC-signed with the
 * shared realtime secret, audience `meet-service`, purpose `self-outbox`, a
 * room id, and an unexpired `exp` at most 90 s ahead. The route verifies the
 * same credential again and binds the body to its room.
 */
export function verifyMeetSelfOutboxTicket(
  token: string | null | undefined,
  secret: string | undefined,
  now = Date.now()
): { roomId: string; exp: number } | null {
  if (!token || !secret?.trim()) return null;
  const payload = decodeSignedPayload(token, secret.trim());
  if (!payload) return null;
  const { aud, purpose, roomId, exp } = payload;
  if (
    aud !== 'meet-service' ||
    purpose !== 'self-outbox' ||
    typeof roomId !== 'string' ||
    !roomId ||
    typeof exp !== 'number' ||
    !Number.isFinite(exp) ||
    exp * 1000 <= now ||
    exp * 1000 > now + MEET_SELF_OUTBOX_MAX_LIFETIME_MS
  )
    return null;
  return { roomId, exp };
}

/**
 * The realtime room's chat-upload cleanup credential: same lifetime and
 * audience as the outbox, purpose `chat-upload-delete`.
 */
export function verifyMeetChatUploadCleanupTicket(
  token: string | null | undefined,
  secret: string | undefined,
  now = Date.now()
): { roomId: string; exp: number } | null {
  if (!token || !secret?.trim()) return null;
  const payload = decodeSignedPayload(token, secret.trim());
  if (!payload) return null;
  const { aud, purpose, roomId, exp } = payload;
  if (
    aud !== 'meet-service' ||
    purpose !== 'chat-upload-delete' ||
    typeof roomId !== 'string' ||
    !roomId ||
    typeof exp !== 'number' ||
    !Number.isFinite(exp) ||
    exp * 1000 <= now ||
    exp * 1000 > now + MEET_SELF_OUTBOX_MAX_LIFETIME_MS
  )
    return null;
  return { roomId, exp };
}

/** Only a POST to the exact cleanup path with a valid cleanup credential. */
export function isTrustedMeetChatUploadCleanupRequest(
  pathname: string,
  headers: Headers,
  method: string | undefined,
  secret = process.env.MEET_REALTIME_TOKEN_SECRET,
  now = Date.now()
) {
  if (method !== 'POST' || pathname !== MEET_CHAT_UPLOAD_CLEANUP_PATH)
    return false;
  const token = headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  return verifyMeetChatUploadCleanupTicket(token, secret, now) !== null;
}

/** A room delivery the Meet proxy admits without a user session. */
export function isTrustedMeetRoomDeliveryRequest(
  pathname: string,
  headers: Headers,
  method: string | undefined,
  secret = process.env.MEET_REALTIME_TOKEN_SECRET,
  now = Date.now()
) {
  return (
    isTrustedMeetSelfOutboxRequest(pathname, headers, method, secret, now) ||
    isTrustedMeetChatUploadCleanupRequest(
      pathname,
      headers,
      method,
      secret,
      now
    )
  );
}

/** Only a POST to the exact outbox path with a valid outbox credential. */
export function isTrustedMeetSelfOutboxRequest(
  pathname: string,
  headers: Headers,
  method: string | undefined,
  secret = process.env.MEET_REALTIME_TOKEN_SECRET,
  now = Date.now()
) {
  if (method !== 'POST' || pathname !== MEET_SELF_OUTBOX_PATH) return false;
  const token = headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  return verifyMeetSelfOutboxTicket(token, secret, now) !== null;
}
