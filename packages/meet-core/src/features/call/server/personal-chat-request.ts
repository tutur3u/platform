import 'server-only';
import { Effect, Schedule } from '@tuturuuu/utils/effect';
import { MeetCallAccessError } from '../lib/call-access';
import { answerPersonalMeetChat } from './personal-assistant';
import { isPrivateChatBillingFailureSettled } from './private-chat-billing-receipt';
import { callRoomService, type SignedInMeetCallAccess } from './room-service';

const terminalGenerationFailures = new Set([
  'MIRA_PRIVATE_CONTENT_FILTERED',
  'MIRA_PRIVATE_MODEL_UNAVAILABLE',
  'MIRA_PRIVATE_OUTPUT_LIMIT',
  'MIRA_PRIVATE_PROVIDER_FAILED',
  'MIRA_PRIVATE_RATE_LIMITED',
  'CREDIT_CHECK_FAILED',
  'DAILY_LIMIT_REACHED',
  'MODEL_NOT_ALLOWED',
]);

type Access = SignedInMeetCallAccess;
type Input = Parameters<typeof answerPersonalMeetChat>[1] & {
  requestId: string;
  startedAt: number;
};
/**
 * One typed Private Mira turn, at most once per request id. The room records
 * two receipt writes per turn, and no fewer will do: `personal.begin`
 * reserves the request before anything is generated or billed, so a retry of
 * the same id can never generate or bill twice, and `personal.finish` stores
 * the answer, so a retry after a lost reply recovers it instead of being
 * refused. `personal.release` replaces the finish only when credits are
 * unavailable, and the finish is retried only on failure. The other room
 * calls in a turn are the route's consent reads, which change no room state.
 */
export async function requestPersonalMeetChat(
  access: Access,
  input: Input,
  provider?: Parameters<typeof answerPersonalMeetChat>[2]
) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(input))
  );
  const fingerprint = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
  const finishFailed = () =>
    callRoomService<{ ok?: boolean }>(access, {
      action: 'personal.finish',
      id: input.requestId,
    }).catch(() => undefined);
  const receipt = await callRoomService<{ started?: boolean; text?: string }>(
    access,
    {
      action: 'personal.begin',
      id: input.requestId,
      startedAt: input.startedAt,
      fingerprint,
    }
  ).catch(async (cause: unknown) => {
    if (
      cause instanceof MeetCallAccessError &&
      cause.code === 'MIRA_PRIVATE_REQUEST_PENDING' &&
      (await isPrivateChatBillingFailureSettled({
        userId: access.user.id,
        meetingId: access.meeting.id,
        workspaceId: access.meeting.ws_id,
        requestId: input.requestId,
      }).catch(() => false)) &&
      (await finishFailed())?.ok
    ) {
      const refusal = new MeetCallAccessError(
        503,
        'Private Mira could not complete this turn',
        'MIRA_PRIVATE_REQUEST_FAILED'
      );
      refusal.retryWithNewRequestId = true;
      throw refusal;
    }
    throw cause;
  });
  if (typeof receipt.text === 'string') return { text: receipt.text };
  if (!receipt.started)
    throw new MeetCallAccessError(409, 'Request already attempted');
  let answer: Awaited<ReturnType<typeof answerPersonalMeetChat>>;
  try {
    answer = await answerPersonalMeetChat(
      { userId: access.user.id, meeting: access.meeting },
      input,
      provider
    );
  } catch (error) {
    if (
      error instanceof MeetCallAccessError &&
      (error.code === 'MIRA_CREDITS_UNAVAILABLE' ||
        error.code === 'CREDITS_EXHAUSTED')
    ) {
      await callRoomService(access, {
        action: 'personal.release',
        id: input.requestId,
        fingerprint,
      }).catch(() => undefined);
    } else if (
      error instanceof MeetCallAccessError &&
      (error.aiBillingSettled ||
        (error.code && terminalGenerationFailures.has(error.code)))
    ) {
      // The next attempt can use a new ID only after the room reports a
      // terminal receipt. An uncertain write keeps the original receipt ID.
      const finished = await finishFailed();
      if (finished?.ok) error.retryWithNewRequestId = true;
    }
    throw error;
  }
  // Attempt recovery storage before responding, but do not hide a paid answer.
  // An uncertain receipt stays pending and cannot generate or bill again.
  const finish = {
    action: 'personal.finish',
    id: input.requestId,
    text: answer.text,
  };
  await Effect.runPromise(
    Effect.tryPromise({
      try: () => callRoomService(access, finish),
      catch: (error) => error,
    }).pipe(
      Effect.retry({ times: 2, schedule: Schedule.exponential('100 millis') }),
      Effect.catchAll(() =>
        Effect.sync(() => {
          console.warn('Meet private answer recovery storage unavailable');
        })
      )
    )
  );
  return answer;
}
