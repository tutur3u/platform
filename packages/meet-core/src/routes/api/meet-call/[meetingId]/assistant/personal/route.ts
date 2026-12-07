import {
  type AssistantStream,
  streamAssistantResponse,
} from '../../../../../../features/call/server/assistant-stream';
import {
  createAssistantTiming,
  type AssistantTiming,
} from '../../../../../../features/call/server/assistant-timing';
import { workspaceOptInErrorCode } from '../../../../../../features/live-assistant/server/refusals';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  markFailureLogged,
  roomRoute,
  roomServiceFailureAction,
  wasFailureLogged,
  type SignedInMeetCallAccess,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import { z } from 'zod';
import { requireMeetAiDataConsent } from '../../../../../../features/call/server/ai-data-consent';
import { readPersonalChatBody } from '../../../../../../features/call/server/personal-chat-body';
import { isScenarioAssistantAccess } from '../../../../../../features/call/server/scenario-assistant';
import { readMiraDemoAuthority } from '../../../../../../features/live-assistant/server/demo-authority';
import {
  readPrivateMiraChoice,
  requirePrivateMiraChoice,
  requirePrivateMiraChoiceState,
} from '../../../../../../features/live-assistant/server/private-consent';
import { forwardSharedTutorChat } from '../../../../../../features/live-assistant/server/private-share';

const input = z.object({
  requestId: z.uuid(),
  startedAt: z.number().int(),
  question: z.string().trim().min(1).max(2000),
  timezone: z.string().min(1).max(100),
  history: z
    .array(
      z.object({
        body: z.string().max(2000),
        assistant: z.boolean(),
      })
    )
    .max(12),
});

/** Stable failure codes the Private Mira panel words in EN and VI. */
const PRIVATE_MIRA_ROOM_UNAVAILABLE = 'MIRA_PRIVATE_ROOM_UNAVAILABLE';
const PRIVATE_MIRA_FAILED = 'MIRA_PRIVATE_FAILED';

type Stage = { name: string };

/** The failed room action, or none when the failure cannot be classified. */
function failureAction(error: unknown) {
  try {
    return roomServiceFailureAction(error);
  } catch {
    return undefined;
  }
}

/** Whether the room client already logged this failure. */
function alreadyLogged(error: unknown) {
  try {
    return wasFailureLogged(error);
  } catch {
    return false;
  }
}

/**
 * Private Mira never answers a bare generic 500: a failed room action is a
 * retryable 503 (a busy room keeps its 429) carrying the room's Retry-After,
 * and any other server failure carries a stable code. Refusals keep their own
 * status and code. Each failure is logged once: by the room client when it
 * came from a room action (it marks what it logs), otherwise here, with the
 * stage, the room action and the error class; never the question, history or
 * answer. The mapped error carries the mark, so the route wrapper skips it.
 */
function privateMiraFailure(error: unknown, stage: Stage) {
  if (error instanceof z.ZodError || error instanceof SyntaxError) return error;
  const accessError = error instanceof MeetCallAccessError ? error : undefined;
  // Refusals (the access gate, consent, authority) keep their own status
  // before anything inspects the failure further; only an uncoded 429 may be
  // the room saying it is busy.
  if (
    accessError &&
    accessError.status < 500 &&
    !(accessError.status === 429 && !accessError.code)
  )
    return error;
  const action = failureAction(error);
  const busy = !!action && accessError?.status === 429 && !accessError.code;
  if (
    accessError &&
    !busy &&
    (accessError.status < 500 || (accessError.code && !action))
  )
    return error;
  const retryAfterSeconds = accessError?.retryAfterSeconds;
  if (busy)
    return new MeetCallAccessError(
      429,
      'Private Mira is busy. Please try again.',
      'MIRA_PRIVATE_RATE_LIMITED',
      retryAfterSeconds
    );
  if (!alreadyLogged(error))
    console.error('Private Mira answer failed', {
      stage: stage.name,
      action,
      name: error instanceof Error ? error.name : 'unknown',
    });
  if (action)
    return markFailureLogged(
      new MeetCallAccessError(
        503,
        'Private Mira is temporarily unavailable. Please try again.',
        PRIVATE_MIRA_ROOM_UNAVAILABLE,
        retryAfterSeconds
      )
    );
  return markFailureLogged(
    new MeetCallAccessError(
      accessError ? accessError.status : 500,
      'Private Mira is temporarily unavailable.',
      PRIVATE_MIRA_FAILED,
      retryAfterSeconds
    )
  );
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  const timing = createAssistantTiming('private');
  const admittedStarted = performance.now();
  const { meetingId } = await params;
  return streamAssistantResponse(
    request,
    async (stream) => {
      const run = async (access: SignedInMeetCallAccess) => {
        timing.record('admission', performance.now() - admittedStarted);
        const stage: Stage = { name: 'request' };
        try {
          return await answerPrivateMira(
            request,
            meetingId,
            access,
            stage,
            timing,
            stream
          );
        } catch (error) {
          throw privateMiraFailure(error, stage);
        }
      };
      try {
        return await roomRoute(request, meetingId, run, { aiRefusals: true });
      } finally {
        timing.finish();
      }
    },
    'private'
  );
}

async function answerPrivateMira(
  request: Request,
  meetingId: string,
  access: SignedInMeetCallAccess,
  stage: Stage,
  timing: AssistantTiming,
  stream?: AssistantStream
) {
  const body = await readPersonalChatBody(request);
  if (
    body &&
    typeof body === 'object' &&
    ('audience' in body || 'body' in body)
  )
    throw new MeetCallAccessError(
      403,
      'Room AI chat is unavailable. Use Private Mira after choosing Continue.'
    );
  const payload = input.safeParse(body);
  if (!payload.success)
    throw new MeetCallAccessError(400, 'Invalid private Mira message');

  stage.name = 'bindings';
  // `await` first: a runtime whose `getCloudflareContext` answers without a
  // Promise must not turn every question into a TypeError.
  const cloudflare = await Promise.resolve()
    .then(() => getCloudflareContext({ async: true }))
    .catch(() => null);
  const env = cloudflare?.env as
    | {
        MEET_AI_DISABLED?: string;
        GOOGLE_GENERATIVE_AI_API_KEY?: string;
      }
    | undefined;
  if (env?.MEET_AI_DISABLED !== 'false' && env?.MEET_AI_DISABLED !== '0')
    throw new MeetCallAccessError(
      403,
      'Private Mira is disabled',
      'MIRA_DEPLOYMENT_DISABLED'
    );
  const consentStarted = performance.now();
  stage.name = 'consent';
  await requireMeetAiDataConsent(request, access.user.id);
  stage.name = 'authority';
  const [consent, authority] = await Promise.all([
    requirePrivateMiraChoice(access),
    readMiraDemoAuthority({
      accountId: access.user.id,
      workspaceId: access.meeting.ws_id,
      meetingId,
      workspaceMember: access.canReadWorkspace,
      admitted: true,
      disabledBinding: env.MEET_AI_DISABLED,
    }),
  ]);
  timing.record(
    'room_authority_and_consent',
    performance.now() - consentStarted
  );
  if (!authority.allowed)
    throw new MeetCallAccessError(
      'optIn' in authority && authority.optIn === 'unreadable' ? 503 : 403,
      'Private Mira is unavailable for this workspace or account',
      authority.reason === 'workspace'
        ? workspaceOptInErrorCode(
            'optIn' in authority ? authority.optIn : undefined
          )
        : authority.reason === 'workspace_disabled'
          ? 'MIRA_WORKSPACE_DISABLED_UNAVAILABLE'
          : authority.reason === 'plan'
            ? 'MIRA_PLAN_REQUIRED'
            : 'MIRA_ACCOUNT_UNAVAILABLE'
    );
  // Read with every consent check, so the latest one decides the forward.
  const tutorShare: { on: boolean; at?: number } = { on: false };
  async function checkConsent() {
    const current = await requirePrivateMiraChoiceState(access);
    tutorShare.on = current.shared;
    tutorShare.at = current.sharedAt;
    if (current.choice.revision !== consent.revision)
      throw new MeetCallAccessError(
        403,
        'Private Mira choice changed',
        'MIRA_CONSENT_REQUIRED'
      );
  }
  async function checkProgressConsent() {
    const { choice } = await readPrivateMiraChoice(access);
    if (
      choice?.choice !== 'continue' ||
      choice.revision !== consent.revision ||
      choice.accountId !== access.user.id ||
      choice.meetingId !== meetingId
    )
      throw new MeetCallAccessError(
        403,
        'Private Mira choice changed',
        'MIRA_CONSENT_REQUIRED'
      );
  }
  stage.name = 'answer';
  const scenario = isScenarioAssistantAccess(access);
  const { requestPersonalMeetChat } =
    await import('../../../../../../features/call/server/personal-chat-request');
  const answer = await requestPersonalMeetChat(access, payload.data, {
    apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY,
    checkConsent,
    ...(scenario
      ? {}
      : {
          allowPublicSearch: async () => {
            await checkConsent();
            return !tutorShare.on;
          },
        }),
    checkProgressConsent,
    timing,
    stream,
    signal: stream?.signal ?? request.signal,
  });
  stage.name = 'recheck';
  await checkConsent();
  // Only while the owner shares their tutor chat, and never on the answer's
  // path: the room keeps it only while the share still holds.
  if (tutorShare.on && !answer.grounding && answer.text) {
    const forward = forwardSharedTutorChat(
      access,
      [
        ...payload.data.history,
        { body: payload.data.question, assistant: false },
        { body: answer.text, assistant: true },
      ],
      tutorShare.at
    );
    cloudflare?.ctx?.waitUntil(forward);
  }
  return answer;
}
