/**
 * Signed, meeting-bound identity for anonymous Meet guests.
 *
 * A guest has no Tuturuuu account, so the server mints a participant id
 * after a Turnstile check and stores it with the chosen display name in an
 * HttpOnly cookie. The HMAC key is derived from the realtime token secret with
 * a purpose label, so a guest cookie can never be replayed as a realtime token.
 */

import { MEET_STAFF_ROOM_DURATION_SECONDS } from '@tuturuuu/realtime/meet';

/** Prefix of the guest cookies; `guest-cookie.ts` adds the meeting. */
export const MEET_GUEST_COOKIE = '__Host-meet-guest';
/** Default guest identity lifetime for ordinary and event rooms. */
export const MEET_GUEST_TTL_SECONDS = 12 * 60 * 60;
/** Disposable QA guest sessions auto-expire within 60 minutes. */
export const MEET_QA_GUEST_MAX_TTL_SECONDS = 60 * 60;
export const MEET_GUEST_NAME_MAX = 60;

export type MeetGuestQaTag = {
  sessionId: string;
  runId: string;
  tag: string;
  excludeAnalytics: true;
  excludeBilling: true;
};

export type MeetGuestSession = {
  guestId: string;
  turnstileVerified?: true;
  staffMeeting?: true;
  eventProof?: number;
  meetingId: string;
  displayName: string;
  /** Expiry in Unix seconds. */
  exp: number;
  /** Immutable server-signed QA tag; never set by public guest join. */
  qa?: MeetGuestQaTag;
};

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const QA_RUN_ID = /^[a-z0-9]{8}$/u;

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '');
}

function fromBase64Url(value: string) {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function guestKey(secret: string) {
  const root = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const derived = await crypto.subtle.sign(
    'HMAC',
    root,
    encoder.encode('meet-guest-cookie:v1')
  );
  return crypto.subtle.importKey(
    'raw',
    derived,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/**
 * Keeps letters, numbers, spaces and common name punctuation; collapses
 * whitespace and strips control and bidi-override characters.
 */
export function normalizeMeetGuestName(value: unknown) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, MEET_GUEST_NAME_MAX)
    .trim();
}

export async function signMeetGuestSession(
  session: MeetGuestSession,
  secret: string
) {
  const body = toBase64Url(
    encoder.encode(
      JSON.stringify({
        v: 1,
        g: session.guestId,
        m: session.meetingId,
        n: session.displayName,
        e: session.exp,
        ...(session.staffMeeting ? { s: true } : {}),
        ...(session.eventProof ? { p: session.eventProof } : {}),
        ...(session.turnstileVerified ? { t: true } : {}),
        ...(session.qa
          ? {
              q: {
                s: session.qa.sessionId,
                r: session.qa.runId,
                t: session.qa.tag,
                a: true,
                b: true,
              },
            }
          : {}),
      })
    )
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    await guestKey(secret),
    encoder.encode(body)
  );
  return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

/** Returns the session only for this meeting, unexpired and correctly signed. */
export async function verifyMeetGuestSession(
  value: string | undefined | null,
  meetingId: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<MeetGuestSession | null> {
  if (!value || value.length > 1024) return null;
  const [body, signature, extra] = value.split('.');
  if (!body || !signature || extra !== undefined) return null;
  try {
    const valid = await crypto.subtle.verify(
      'HMAC',
      await guestKey(secret),
      fromBase64Url(signature),
      encoder.encode(body)
    );
    if (!valid) return null;
    const parsed = JSON.parse(
      new TextDecoder().decode(fromBase64Url(body))
    ) as {
      v?: unknown;
      g?: unknown;
      m?: unknown;
      n?: unknown;
      e?: unknown;
      t?: unknown;
      s?: unknown;
      p?: unknown;
      q?: unknown;
    };
    const displayName = normalizeMeetGuestName(parsed.n);
    let qa: MeetGuestQaTag | undefined;
    if (parsed.q !== undefined) {
      const q = parsed.q as Record<string, unknown> | null;
      if (
        !q ||
        typeof q !== 'object' ||
        typeof q.s !== 'string' ||
        !UUID.test(q.s) ||
        typeof q.r !== 'string' ||
        !QA_RUN_ID.test(q.r) ||
        q.t !== `qa-meet-guest:${q.r}` ||
        q.a !== true ||
        q.b !== true
      )
        return null;
      qa = {
        sessionId: q.s,
        runId: q.r,
        tag: q.t,
        excludeAnalytics: true,
        excludeBilling: true,
      };
    }
    const staffMeeting = !qa && parsed.s === true;
    const maxTtl = qa
      ? MEET_QA_GUEST_MAX_TTL_SECONDS
      : staffMeeting
        ? MEET_STAFF_ROOM_DURATION_SECONDS
        : MEET_GUEST_TTL_SECONDS;
    if (
      parsed.v !== 1 ||
      typeof parsed.g !== 'string' ||
      !UUID.test(parsed.g) ||
      parsed.m !== meetingId ||
      !displayName ||
      typeof parsed.e !== 'number' ||
      !Number.isSafeInteger(parsed.e) ||
      parsed.e <= nowSeconds ||
      parsed.e > nowSeconds + maxTtl
    )
      return null;
    return {
      guestId: parsed.g,
      meetingId,
      displayName,
      exp: parsed.e,
      ...(typeof parsed.p === 'number' &&
      Number.isSafeInteger(parsed.p) &&
      parsed.p > 0
        ? { eventProof: parsed.p }
        : {}),
      ...(staffMeeting ? { staffMeeting: true } : {}),
      ...(parsed.t === true ? { turnstileVerified: true } : {}),
      ...(qa ? { qa } : {}),
    };
  } catch {
    return null;
  }
}

/** HttpOnly, host-only and same-site: scripts and other sites never see it. */
export function meetGuestCookieHeader(
  name: string,
  value: string,
  maxAgeSeconds: number
) {
  return [
    `${name}=${value}`,
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
  ].join('; ');
}
