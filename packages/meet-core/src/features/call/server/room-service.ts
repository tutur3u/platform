import {
  canDescribeMeetAiRefusal,
  meetAiRefusal,
  meetAiRefusalMessages,
} from '../../live-assistant/server/refusals';
import 'server-only';
import { meetRealtimeServiceHeaders } from '../lib/realtime-service-headers';
import {
  MeetAiRefusalCode,
  readMeetAiRefusal,
  type MeetAiRefusal,
} from '@tuturuuu/internal-api/meet-ai-refusal';
import { QUIZ_ARENA_REFUSAL_CODES } from '@tuturuuu/realtime/meet';
import {
  ANALYSIS_LEASE_MS,
  POLL_ANALYSIS_BUSY,
} from '@tuturuuu/realtime/meet/room-polls';
import { WorkspaceStorageError } from '@tuturuuu/storage-core/storage-download-error';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { AccountServiceError } from '@tuturuuu/utils/account-benefits-server';
import { isQaTestAccount } from '@tuturuuu/utils/qa-test-account';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { getMeetCallAccess, MeetCallAccessError } from '../lib/call-access';
import { getMeetCallSession } from '../lib/call-session';
import {
  getMeetGuestCallAccess,
  type MeetGuestCallAccess,
} from '../lib/guest-access';
import { readMeetGuestCookie } from '../lib/guest-cookie';
import { isVerifiedMeetStaffUser } from './same-room-audio';

export type SignedInMeetCallAccess = Awaited<
  ReturnType<typeof getMeetCallAccess>
>;
export type MeetCallRouteAccess =
  | (SignedInMeetCallAccess & { guest?: false })
  | MeetGuestCallAccess;

export async function resolveMeetCallRouteAccess(
  meetingId: string,
  requestHeaders: Headers,
  guestCookie?: string | null,
  allowGuest = false
): Promise<MeetCallRouteAccess> {
  try {
    const access = await getMeetCallAccess(meetingId, 'Participant');
    return { ...access, guest: false as const };
  } catch (error) {
    if (
      allowGuest &&
      error instanceof MeetCallAccessError &&
      error.status === 401
    ) {
      const guest = await getMeetGuestCallAccess(
        meetingId,
        guestCookie,
        requestHeaders
      );
      if (guest) return guest;
    }
    throw error;
  }
}

const ROOM_READ_RETRY_MS = 250;
const ROOM_UNAVAILABLE = 'room_unavailable';

/** Room refusal codes a Meet Worker caller may see; anything else is dropped. */
export const ROOM_REFUSAL_CODES: ReadonlySet<string> = new Set([
  'account_confirmation_required',
  'ASSESSMENT_ANALYSIS_BUSY',
  'ASSESSMENT_ANALYSIS_NEEDS_MORE_ANSWERS',
  'ASSESSMENT_ANALYSIS_STALE',
  'ASSESSMENT_ANALYSIS_UNAVAILABLE',
  POLL_ANALYSIS_BUSY,
  'POLL_ANALYSIS_ARCHIVED',
  'POLL_ANALYSIS_COOLDOWN',
  'POLL_ANALYSIS_STALE',
  'MEET_SELF_MODE_LOCKED',
  'MEET_SELF_NOTICE_REQUIRED',
  'MEET_SELF_NOTICE_STALE',
  'MEET_SELF_PROTOCOL_MISMATCH',
  'MEET_SELF_RATE_LIMITED',
  'MEET_SELF_SESSION_ENDED',
  'MEET_SELF_SESSION_LIVE',
  'MEET_SELF_UNAVAILABLE',
  // Without it a refused transcript start reads as an unavailable room.
  'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  'MIRA_PRIVATE_JOIN_REQUIRED',
  'MIRA_PRIVATE_REQUEST_FAILED',
  'MIRA_PRIVATE_REQUEST_PENDING',
  'MIRA_ATTENDEE_ABSENT',
  'MIRA_ATTENDEE_BUDGET',
  'MIRA_ATTENDEE_ENDED',
  'MIRA_ATTENDEE_FORBIDDEN',
  'MIRA_ATTENDEE_MUTED',
  MeetAiRefusalCode.MiraAttendeeLimitReached,
  'MIRA_ATTENDEE_RATE_LIMITED',
  'MIRA_ATTENDEE_REQUEST_REQUIRED',
  'MIRA_ATTENDEE_STOPPED',
  'MIRA_DEPLOYMENT_DISABLED',
  'MIRA_ROOM_ALREADY_UPDATED',
  'MIRA_ROOM_CONSENT_REQUIRED',
  'MIRA_ROOM_JOIN_OVER_OFF',
  'MIRA_ROOM_NOTICE_MODE_STALE',
  'MIRA_ROOM_PENDING_EXPIRED',
  'MIRA_ROOM_STALE',
  // A refused Quiz Arena play, so the player's screen can name the reason.
  ...QUIZ_ARENA_REFUSAL_CODES,
]);

/**
 * A room-service call that failed. It keeps the room action's name for logs
 * and for routes that map it to their own refusal; never the command body.
 */
export class MeetRoomServiceError extends MeetCallAccessError {
  attendeeLimit?: Extract<
    MeetAiRefusal,
    { code: 'mira_attendee_limit_reached' }
  >;

  constructor(
    status: number,
    public action: string,
    code?: string,
    retryAfterSeconds?: number
  ) {
    super(status, 'Room action is unavailable', code, retryAfterSeconds);
    this.name = 'MeetRoomServiceError';
  }
}

const ROOM_ACTION = Symbol.for('tuturuuu.meet.roomServiceAction');
const LOGGED = Symbol.for('tuturuuu.meet.failureLogged');

/**
 * Records that `error` was logged, so a route and `meetCallRoomRoute` do not
 * log it again. `callRoomService` marks every failure it logs, so a failure
 * a caller swallows is still logged once, by the room client.
 */
export function markFailureLogged<T>(error: T): T {
  if (error && typeof error === 'object') Reflect.set(error, LOGGED, true);
  return error;
}

/** Whether `error` was already logged (`markFailureLogged`). */
export function wasFailureLogged(error: unknown) {
  return (
    !!error && typeof error === 'object' && Reflect.get(error, LOGGED) === true
  );
}

/**
 * A `Retry-After` header as whole seconds, at least 1 and at most an hour:
 * delay seconds or an HTTP date. Anything else reads as absent.
 */
export function parseRetryAfter(value: string | null, now = Date.now()) {
  if (!value) return undefined;
  const trimmed = value.trim();
  const seconds = /^\d+$/u.test(trimmed)
    ? Number(trimmed)
    : (Date.parse(trimmed) - now) / 1000;
  if (!Number.isFinite(seconds)) return undefined;
  return Math.min(3600, Math.max(1, Math.ceil(seconds)));
}

/** The longest wait a poll analysis lease can ask for, in seconds. */
const POLL_ANALYSIS_LEASE_SECONDS = Math.ceil(ANALYSIS_LEASE_MS / 1000);

/**
 * The busy refusal's retry hint: the room's `Retry-After`, else a finite
 * numeric body hint, as whole seconds from 1 up to the analysis lease.
 * Anything else, including a non-finite number, reads as absent.
 */
export function pollAnalysisRetryAfter(header: string | null, body: unknown) {
  const seconds =
    parseRetryAfter(header) ??
    (typeof body === 'number' && Number.isFinite(body)
      ? Math.ceil(body)
      : undefined);
  return seconds === undefined
    ? undefined
    : Math.min(POLL_ANALYSIS_LEASE_SECONDS, Math.max(1, seconds));
}

function tagRoomServiceAction(error: unknown, action: string) {
  if (error && typeof error === 'object')
    Reflect.set(error, ROOM_ACTION, action);
  return error;
}

/** The room action a room-service failure came from, if it came from one. */
export function roomServiceFailureAction(error: unknown) {
  if (error instanceof MeetRoomServiceError) return error.action;
  const action =
    error && typeof error === 'object'
      ? Reflect.get(error, ROOM_ACTION)
      : undefined;
  return typeof action === 'string' ? action : undefined;
}

function roomActionName(command: unknown) {
  const action =
    command && typeof command === 'object' && 'action' in command
      ? command.action
      : undefined;
  return typeof action === 'string' && /^[\w.-]{1,64}$/u.test(action)
    ? action
    : 'unknown';
}

export async function callRoomService<T>(
  access: MeetCallRouteAccess,
  command: unknown,
  options?: {
    classroomTools?: true;
    coHost?: boolean;
    sameRoomAudioStaff?: true;
    /** Safe to repeat: one retry when the room answers 5xx or is unreachable. */
    retryRead?: true;
  }
): Promise<T> {
  const anonymousGuest = 'guest' in access && access.guest === true;
  const action = roomActionName(command);
  const session = await getMeetCallSession({
    guest: anonymousGuest,
    eventRoom: access.eventRoom,
    scenarioRoom: 'scenarioRoom' in access && access.scenarioRoom === true,
    guestEventProof: anonymousGuest ? access.eventProof : undefined,
    guestTurnstileVerified: anonymousGuest
      ? access.turnstileVerified
      : undefined,
    ...(anonymousGuest && access.qaTest
      ? {
          qaTest: true as const,
          ...(access.qaTag ? { qaTag: access.qaTag } : {}),
          ...(access.excludeAnalytics
            ? { excludeAnalytics: true as const }
            : {}),
          ...(access.excludeBilling ? { excludeBilling: true as const } : {}),
        }
      : !anonymousGuest && isQaTestAccount(access.user)
        ? {
            qaTest: true as const,
            excludeAnalytics: true as const,
            excludeBilling: true as const,
          }
        : {}),
    meetingId: access.meeting.id,
    wsId: access.meeting.ws_id,
    userId: access.user.id,
    isHost: access.isHost,
    displayName: access.displayName,
    admission: access.admission,
    avatarUrl: 'avatarUrl' in access ? access.avatarUrl : undefined,
    service: true,
    ...(!anonymousGuest &&
    (action === 'ai.reserve' ||
      action === 'mira.attendee.limits.get' ||
      action === 'mira.attendee.limits.set') &&
    (await isVerifiedMeetStaffUser(access.user.id, access.user.email))
      ? { miraAttendeeStaff: true as const }
      : {}),
    ...(options?.classroomTools ? { classroomTools: true } : {}),
    // A workspace admin in someone else's meeting acts as co-host.
    ...(options?.coHost ? { coHost: true } : {}),
    ...(options?.sameRoomAudioStaff ? { sameRoomAudioStaff: true } : {}),
    workspaceMember: access.canReadWorkspace,
  }).catch((error: unknown) => {
    throw tagRoomServiceAction(error, action);
  });
  const url = new URL(session.realtimeUrl);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  url.pathname = '/room-service';
  url.search = '';
  // Ending a room rewrites its state and tears down its media while the ended
  // screen already reads it, so a read can land mid-teardown. Reads are
  // repeated once; an unreachable room is reported as retryable, never as a
  // generic 500.
  const attempts = options?.retryRead ? 2 : 1;
  let response: Response | undefined;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const last = attempt === attempts;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: meetRealtimeServiceHeaders(session.token),
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(10000),
        cache: 'no-store',
      });
    } catch (error) {
      if (!options?.retryRead || last)
        console.error('Meet room service unreachable', {
          action,
          code: options?.retryRead
            ? ROOM_UNAVAILABLE
            : 'room_service_unreachable',
          name: error instanceof Error ? error.name : 'unknown',
        });
      // Only reads are reported as retryable; other callers keep their error,
      // tagged with the room action so a route can still type it.
      if (!options?.retryRead)
        throw markFailureLogged(tagRoomServiceAction(error, action));
      if (last)
        throw markFailureLogged(
          new MeetRoomServiceError(503, action, undefined, 1)
        );
      await new Promise((resolve) => setTimeout(resolve, ROOM_READ_RETRY_MS));
      continue;
    }
    if (response.status < 500 || last) break;
    await response.body?.cancel().catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, ROOM_READ_RETRY_MS));
  }
  if (!response?.ok) {
    // Only an allowlisted room refusal code passes through, never its message.
    const body =
      response && response.status < 500
        ? await response.json().catch(() => undefined)
        : (await response?.body?.cancel().catch(() => undefined), undefined);
    const code =
      typeof body?.code === 'string' && ROOM_REFUSAL_CODES.has(body.code)
        ? body.code
        : undefined;
    const status = response?.status ?? 503;
    if (status >= 500)
      console.error('Meet room service failed', {
        action,
        status,
        code: status === 503 ? ROOM_UNAVAILABLE : 'room_service_failed',
      });
    // The room's own retry hint passes through when it is busy or down.
    // A held analysis lease answers 409 with a hint bounded by the lease.
    const busy = code === POLL_ANALYSIS_BUSY;
    const retryAfter = busy
      ? pollAnalysisRetryAfter(
          response?.headers.get('Retry-After') ?? null,
          body?.retryAfterSeconds
        )
      : response && (status === 429 || status >= 500)
        ? parseRetryAfter(response.headers.get('Retry-After'))
        : undefined;
    const failure = new MeetRoomServiceError(
      status,
      action,
      code,
      retryAfter ?? (options?.retryRead && status >= 500 ? 1 : undefined)
    );
    const detail = readMeetAiRefusal(body);
    if (detail?.code === MeetAiRefusalCode.MiraAttendeeLimitReached)
      failure.attendeeLimit = detail;
    throw status >= 500 ? markFailureLogged(failure) : failure;
  }
  return response.json() as Promise<T>;
}
export async function personalWorkspace(userId: string) {
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db
    .from('workspaces')
    .select('id, deleted')
    .eq('creator_id', userId)
    .eq('personal', true)
    .single();
  if (error || !data || data.deleted === true)
    throw new MeetCallAccessError(503, 'Personal workspace is unavailable');
  return data.id;
}
export async function meetCallRoomRoute(
  request: Request,
  meetingId: string,
  allowGuest: boolean,
  run: (access: MeetCallRouteAccess) => Promise<unknown>,
  options?: { aiRefusals: true }
) {
  let access: MeetCallRouteAccess | undefined;
  try {
    if (
      request.method !== 'GET' &&
      request.headers.get('origin') !== new URL(request.url).origin
    )
      throw new MeetCallAccessError(403, 'Invalid origin');
    const cookieStore = await cookies();
    access = await resolveMeetCallRouteAccess(
      meetingId,
      request.headers,
      readMeetGuestCookie(cookieStore, meetingId),
      allowGuest
    );
    const result = await run(access);
    if (result instanceof Response) {
      result.headers.set('Cache-Control', 'private, no-store');
      return result;
    }
    return Response.json(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    const status =
      error instanceof AccountServiceError ||
      error instanceof MeetCallAccessError ||
      error instanceof WorkspaceStorageError
        ? error.status
        : error instanceof z.ZodError || error instanceof SyntaxError
          ? 400
          : 500;
    const accessError =
      error instanceof MeetCallAccessError ? error : undefined;
    const retryAfterSeconds = accessError?.retryAfterSeconds;
    const refusal =
      status === 400
        ? { code: 'invalid_request', message: 'Invalid room request' }
        : status === 503
          ? {
              code: ROOM_UNAVAILABLE,
              message: 'Room action is unavailable',
            }
          : undefined;
    const attendeeLimit =
      options?.aiRefusals && error instanceof MeetRoomServiceError
        ? error.attendeeLimit
        : undefined;
    const publicErrorCode =
      accessError?.code === MeetAiRefusalCode.MiraAttendeeLimitReached
        ? attendeeLimit?.code
        : accessError?.code;
    if (status >= 500 && !wasFailureLogged(error))
      console.error('Meet room action failed', {
        name: error instanceof Error ? error.name : 'unknown',
        action: roomServiceFailureAction(error),
        status,
        code: publicErrorCode ?? refusal?.code ?? 'room_action_failed',
      });
    const aiRefusal =
      attendeeLimit ??
      (options?.aiRefusals &&
      status !== 400 &&
      status !== 413 &&
      canDescribeMeetAiRefusal(publicErrorCode)
        ? await meetAiRefusal({
            status,
            code: publicErrorCode,
            viewer:
              access && !('guest' in access && access.guest)
                ? {
                    userId: access.user.id,
                    workspaceId: access.meeting.ws_id,
                    meetingId,
                    isHost: access.isHost,
                    payerWorkspaceId: accessError?.meetAiPayerWorkspaceId,
                  }
                : undefined,
            terminalReceipt: accessError?.retryWithNewRequestId,
            providerTemporary: accessError?.meetAiProviderTemporary,
          })
        : undefined);
    return Response.json(
      {
        code: publicErrorCode ?? aiRefusal?.code ?? refusal?.code,
        ...(aiRefusal ? { refusal: aiRefusal } : {}),
        ...(attendeeLimit
          ? { limit: attendeeLimit.limit, canRaise: attendeeLimit.canRaise }
          : {}),
        error: aiRefusal
          ? meetAiRefusalMessages[aiRefusal.code]
          : (accessError?.message ?? refusal?.message ?? 'Room action failed'),
        retryAfterSeconds,
      },
      {
        status,
        headers: {
          'Cache-Control': 'private, no-store',
          ...(retryAfterSeconds === undefined
            ? {}
            : { 'Retry-After': String(retryAfterSeconds) }),
        },
      }
    );
  }
}

export async function roomRoute(
  request: Request,
  meetingId: string,
  run: (access: SignedInMeetCallAccess) => Promise<unknown>,
  options?: { aiRefusals: true }
) {
  return meetCallRoomRoute(
    request,
    meetingId,
    false,
    async (access) => {
      if ('guest' in access && access.guest)
        throw new MeetCallAccessError(401, 'Sign in to join');
      return run(access);
    },
    options
  );
}

/** Poll list and vote accept verified anonymous guest cookies. */
export async function guestPollRoomRoute(
  request: Request,
  meetingId: string,
  run: (access: MeetCallRouteAccess) => Promise<unknown>,
  options?: { aiRefusals: true }
) {
  return meetCallRoomRoute(request, meetingId, true, run, options);
}
