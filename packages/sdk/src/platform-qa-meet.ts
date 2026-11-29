import {
  createInternalApiClient,
  encodePathSegment,
  type InternalApiClientOptions,
} from '@tuturuuu/internal-api/client';
import type { QaSessionCookie } from './platform-qa-users';

export interface MeetQaGuestSessionResult {
  sessionId: string;
  runId: string;
  meetingId: string;
  guestId: string;
  displayName: string;
  qaTag: string;
  expiresAt: string;
  origin: string;
  turnstileVerified: boolean;
  excludeAnalytics: true;
  excludeBilling: true;
  cookies: QaSessionCookie[];
}

export interface MeetQaGuestRevokeResult {
  ok: true;
  revokedIds: string[];
  revokedCount: number;
}

/** Derives the Meet origin from a platform baseUrl (e.g. tuturuuu.com -> meet.tuturuuu.com). */
export function resolveMeetOrigin(
  baseUrl?: string,
  explicitOrigin?: string
): string {
  if (explicitOrigin) return new URL(explicitOrigin).origin;
  if (!baseUrl) return 'https://meet.tuturuuu.com';
  const parsed = new URL(baseUrl);
  if (
    parsed.hostname === 'tuturuuu.com' ||
    parsed.hostname === 'www.tuturuuu.com'
  ) {
    return 'https://meet.tuturuuu.com';
  }
  if (parsed.hostname.startsWith('meet.')) {
    return parsed.origin;
  }
  if (parsed.hostname.endsWith('.tuturuuu.com')) {
    return `https://meet.${parsed.hostname.split('.').slice(1).join('.')}`;
  }
  return parsed.origin;
}

/** API-only client for disposable, server-tagged verified Meet QA guest sessions. */
export class MeetQaGuestClient {
  private api;
  constructor(options: InternalApiClientOptions) {
    this.api = createInternalApiClient(options);
  }

  issueGuestSession(
    meetingId: string,
    payload: {
      displayName?: string;
      ttlSeconds?: number;
      runId?: string;
    } = {}
  ) {
    return this.api.json<MeetQaGuestSessionResult>(
      `/api/meet-call/${encodePathSegment(meetingId)}/guest/qa-session`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        cache: 'no-store',
      }
    );
  }

  revokeGuestSession(
    meetingId: string,
    target: {
      sessionId?: string;
      runId?: string;
      expiredOnly?: boolean;
    }
  ) {
    return this.api.json<MeetQaGuestRevokeResult>(
      `/api/meet-call/${encodePathSegment(meetingId)}/guest/qa-session`,
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(target),
        cache: 'no-store',
      }
    );
  }
}
