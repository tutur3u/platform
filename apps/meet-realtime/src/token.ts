import { meetRealtimeTokenPayloadSchema } from '../../../packages/realtime/src/meet/primitives';
import type { MeetRealtimeTokenPayload } from '../../../packages/realtime/src/meet';
import { verifyMeetRealtimeToken } from '../../../packages/realtime/src/meet/token';

function getMeetRealtimeTokenSecret(
  secret = process.env.MEET_REALTIME_TOKEN_SECRET
) {
  const resolvedSecret = secret;

  if (resolvedSecret?.trim()) {
    return resolvedSecret.trim();
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Meet realtime token validation requires MEET_REALTIME_TOKEN_SECRET in production'
    );
  }

  return 'meet-local-development-token-secret';
}

export function verifyMeetRealtimeJoinToken(
  token: string,
  secret?: string
): MeetRealtimeTokenPayload | null {
  return verifyMeetRealtimeToken(token, getMeetRealtimeTokenSecret(secret));
}

export function readForwardedRoomToken(headers: Headers) {
  const value = headers.get('x-meet-token');
  if (!value) return null;
  try {
    const parsed = meetRealtimeTokenPayloadSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
