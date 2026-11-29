import {
  InternalApiError,
  withForwardedInternalApiAuth,
} from '@tuturuuu/internal-api/client';
import {
  getMeetEventRoomJoin,
  MEET_EVENT_ROOM_JOIN_REFUSALS,
  type MeetEventRoomJoin,
  type MeetEventRoomJoinRefusal,
  meetEventRoomErrorCode,
} from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { eventRoomSlug } from '@tuturuuu/utils/meet-event-room-contract';

type HeaderAccessor = Pick<Headers, 'get'>;

export type EventRoomJoinResolution =
  | { status: 'ready'; callPath: string }
  | {
      [Status in MeetEventRoomJoinRefusal]: { status: Status };
    }[MeetEventRoomJoinRefusal];

export type EventRoomBlockedResolution = Exclude<
  EventRoomJoinResolution,
  { status: 'ready' } | { status: 'not_found' }
>;

export interface EventRoomJoinDependencies {
  join: (
    slug: string,
    requestHeaders: HeaderAccessor
  ) => Promise<MeetEventRoomJoin>;
}

const defaultDependencies: EventRoomJoinDependencies = {
  join: (slug, requestHeaders) =>
    getMeetEventRoomJoin(slug, withForwardedInternalApiAuth(requestHeaders)),
};

/** Status each refusal must arrive with; anything else is a failure. */
const REFUSAL_STATUS: Record<MeetEventRoomJoinRefusal, number> = {
  feature_disabled: 503,
  not_found: 404,
  room_archived: 410,
  room_disabled: 410,
  sign_in_required: 401,
  access_denied: 403,
};

const CALL_PATH = /^\/r\/[A-Za-z0-9_-]+$/u;

function refusal(error: unknown): MeetEventRoomJoinRefusal | null {
  if (!(error instanceof InternalApiError)) return null;
  const code = meetEventRoomErrorCode(error);
  const match = MEET_EVENT_ROOM_JOIN_REFUSALS.find((item) => item === code);
  if (match && REFUSAL_STATUS[match] === error.status) return match;
  return error.status === 404 ? 'not_found' : null;
}

/**
 * Resolves an event room slug for the current viewer. A malformed slug settles
 * as `not_found` without a request. Unexpected failures, including
 * `503 unavailable`, propagate to the route error boundary.
 */
export async function resolveEventRoomJoin(
  slug: string,
  requestHeaders: HeaderAccessor,
  dependencies: EventRoomJoinDependencies = defaultDependencies
): Promise<EventRoomJoinResolution> {
  const parsed = eventRoomSlug.safeParse(slug);
  if (!parsed.success) return { status: 'not_found' };
  try {
    const room = await dependencies.join(parsed.data, requestHeaders);
    if (!CALL_PATH.test(room.callPath))
      throw new Error('Event room join returned an invalid call path');
    return { status: 'ready', callPath: room.callPath };
  } catch (error) {
    const status = refusal(error);
    if (status) return { status };
    throw error;
  }
}

/** Locale-aware path inside the Meet app (`en` has no prefix). */
export function meetLocalePath(locale: string, path: string) {
  return `${locale === 'en' ? '' : `/${locale}`}${path}`;
}
