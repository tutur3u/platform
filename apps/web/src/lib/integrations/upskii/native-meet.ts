import 'server-only';

import { createHmac } from 'node:crypto';
import {
  type UpskiiNativeAction,
  upskiiNativeState,
  type UpskiiNativeState,
} from '@tuturuuu/internal-api/upskii-native';
import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  callRoomService,
  type MeetCallRouteAccess,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import {
  upskiiLiveControl,
  upskiiLiveDisplayName,
  upskiiLivePolicy,
} from '@tuturuuu/realtime/meet/upskii-live-schema';
import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';
import { z } from 'zod';
import { canUserLinkUpskii } from './access';
import {
  isUpskiiMeetMutationScope,
  isUpskiiReadScope,
  UPSKII_MEET_MUTATION_SCOPES,
} from './constants';
import { upskiiApiOrigin } from './content';
import {
  createExternalAccountLinkStore,
  type ExternalAccountLinkRow,
} from './link-store';

const providerPath = '/api/upskii/integrations/tuturuuu/v1/meet';
const roomContext = z.object({
  itemId: z.string().regex(/^[\w-]{1,128}$/u),
  kind: z.enum(['lesson', 'assessment']),
  presenterAccountId: z.uuid(),
  canReview: z.boolean(),
  live: upskiiLivePolicy
    .pick({ revision: true, questionCount: true, allowGuests: true })
    .extend({
      mode: z.enum(['host-paced', 'self-paced']),
      leaderboard: z.boolean(),
      startAt: z.number().int(),
      deadlineAt: z.number().int(),
      questionIndex: z.number().int().min(0).max(99),
      closed: z.boolean(),
      revealed: z.boolean(),
      serverNow: z.number().int(),
    })
    .optional(),
});
type RoomContext = z.infer<typeof roomContext>;

function sameRoomContext(
  before: RoomContext,
  current: RoomContext,
  canReview: boolean
) {
  if (
    current.itemId !== before.itemId ||
    current.kind !== before.kind ||
    current.presenterAccountId !== before.presenterAccountId ||
    (canReview && !current.canReview)
  )
    return false;
  const run = before.live;
  const live = current.live;
  if (!run || !live) return !run && !live;
  return (
    live.revision === run.revision &&
    live.questionIndex === run.questionIndex &&
    live.closed === run.closed &&
    live.revealed === run.revealed &&
    run.serverNow < run.startAt === live.serverNow < live.startAt
  );
}

const providerResult = upskiiNativeState.omit({ allowedActions: true }).extend({
  approvedAccountId: z.uuid().optional(),
  livePolicy: upskiiLivePolicy.optional(),
  liveRevision: upskiiLivePolicy.shape.revision.optional(),
});
type Link = Pick<
  ExternalAccountLinkRow,
  'id' | 'external_subject' | 'external_email' | 'user_id' | 'scopes'
>;

function linkedActor(link: Link) {
  return {
    linkId: link.id,
    upskiiUserId: link.external_subject,
    tuturuuuUserId: link.user_id,
    scopes: [
      ...new Set(
        link.scopes.filter(
          (scope) =>
            isUpskiiReadScope(scope) || isUpskiiMeetMutationScope(scope)
        )
      ),
    ].sort(),
  };
}

function sameLink(before: Link, current: Link | null) {
  return (
    current !== null &&
    current.external_email === before.external_email &&
    JSON.stringify(linkedActor(before)) === JSON.stringify(linkedActor(current))
  );
}

const unavailable = {
  content: { kind: 'unavailable' },
  requests: [],
} satisfies UpskiiNativeState;

export function upskiiNativeConfig() {
  const secret = process.env.UPSKII_MEET_NATIVE_SECRET?.trim();
  return process.env.MEET_UPSKII_NATIVE_ENABLED === 'true' &&
    secret &&
    /^[A-Za-z0-9_-]{43,128}$/u.test(secret)
    ? { secret }
    : null;
}

export function upskiiLiveEnabled() {
  return process.env.MEET_UPSKII_LIVE_ENABLED === 'true';
}

export async function runUpskiiNative({
  access,
  admin,
  operation,
  presentationKey,
  live,
  coHost,
  recheckGuest,
  secret,
  signal,
}: {
  access: MeetCallRouteAccess;
  admin: Parameters<typeof createExternalAccountLinkStore>[0];
  operation: UpskiiNativeAction;
  presentationKey: string;
  live?: true;
  coHost?: boolean;
  recheckGuest?: () => Promise<unknown>;
  secret: string;
  signal: AbortSignal;
}): Promise<UpskiiNativeState> {
  signal.throwIfAborted();
  const guest = access.guest === true;
  if (live && !upskiiLiveEnabled())
    throw new MeetCallAccessError(404, 'Upskii live unavailable');
  const control = upskiiLiveControl.safeParse(operation);
  const roomOptions = coHost ? { coHost: true } : undefined;
  const roomControl = (policy?: z.infer<typeof upskiiLivePolicy>) =>
    callRoomService(
      access,
      {
        action: 'upskii.native.live',
        presentationKey,
        operation,
        ...(policy ? { policy } : {}),
      },
      roomOptions
    );
  if (control.success && (!live || guest))
    throw new MeetCallAccessError(403, 'Upskii access denied');
  if (control.success && operation.action !== 'live_launch') {
    await roomControl();
    return unavailable;
  }
  const launch = operation.action === 'live_launch';
  const liveInput = live && !launch ? { live } : {};
  const context = roomContext.parse(
    await callRoomService(
      access,
      {
        action: 'upskii.native.context',
        presentationKey,
        operation: operation.action,
        ...liveInput,
      },
      ...(roomOptions ? [roomOptions] : [])
    )
  );
  const run = context.live;
  if (
    (live && !launch && !run) ||
    (context.kind !== 'assessment' &&
      (operation.action === 'start' || operation.action === 'submit'))
  )
    throw new MeetCallAccessError(409, 'No assessment is presented');
  if (
    guest &&
    (!recheckGuest ||
      !run?.allowGuests ||
      (operation.action !== 'state' &&
        operation.action !== 'start' &&
        operation.action !== 'submit'))
  )
    throw new MeetCallAccessError(403, 'Upskii guest access denied');
  if (
    run &&
    operation.action === 'submit' &&
    operation.leaderboardOptIn &&
    !run.leaderboard
  )
    throw new MeetCallAccessError(400, 'Upskii leaderboard unavailable');

  const store = createExternalAccountLinkStore(admin);
  const actor = guest ? null : await store.findActiveByUser(access.user.id);
  if (
    !guest &&
    !(await canUserLinkUpskii(
      admin,
      access.user.id,
      actor ? { upskiiEmail: actor.external_email } : undefined
    ))
  ) {
    if (launch) throw new MeetCallAccessError(403, 'Upskii access denied');
    return { content: { kind: 'early_access' }, requests: [] };
  }
  if (!guest && !actor) {
    if (launch) throw new MeetCallAccessError(403, 'Upskii access denied');
    return { content: { kind: 'link_required' }, requests: [] };
  }

  const readScope =
    context.kind === 'lesson'
      ? 'upskii:lessons:read'
      : 'upskii:assessments:read';
  if (actor && !actor.scopes.includes(readScope)) {
    if (operation.action === 'state') return unavailable;
    throw new MeetCallAccessError(403, 'Upskii access denied');
  }
  type AllowedAction = keyof typeof UPSKII_MEET_MUTATION_SCOPES;
  const allowedActions: AllowedAction[] = guest
    ? ['start', 'submit']
    : (Object.keys(UPSKII_MEET_MUTATION_SCOPES) as AllowedAction[]).filter(
        (action) =>
          actor?.scopes.includes(UPSKII_MEET_MUTATION_SCOPES[action]) &&
          (action !== 'approve' || context.canReview) &&
          ((action !== 'start' && action !== 'submit') ||
            context.kind === 'assessment')
      );
  if (
    operation.action !== 'state' &&
    !allowedActions.includes(
      launch ? 'start' : (operation.action as AllowedAction)
    )
  )
    throw new MeetCallAccessError(403, 'Upskii consent required');

  const presenter =
    context.presenterAccountId === access.user.id
      ? actor
      : await store.findActiveByUser(context.presenterAccountId);
  if (!presenter?.scopes.includes(readScope)) {
    if (operation.action === 'state') return unavailable;
    throw new MeetCallAccessError(403, 'Upskii access denied');
  }

  if (
    presenter !== actor &&
    !(await canUserLinkUpskii(admin, presenter.user_id, {
      upskiiEmail: presenter.external_email,
    }))
  ) {
    if (operation.action === 'state') return unavailable;
    throw new MeetCallAccessError(403, 'Upskii access denied');
  }

  const canReview = allowedActions.includes('approve');
  signal.throwIfAborted();
  const recheck = (receipt?: 'started' | 'submitted') =>
    callRoomService(access, {
      action: 'upskii.native.context',
      presentationKey,
      operation: 'recheck',
      ...liveInput,
      ...(receipt ? { receipt } : {}),
    });
  if (
    run &&
    !sameRoomContext(context, roomContext.parse(await recheck()), canReview)
  )
    throw new MeetCallAccessError(409, 'Upskii live assessment changed');
  signal.throwIfAborted();
  const guestDisplayName =
    guest && operation.action === 'submit' && operation.leaderboardOptIn
      ? upskiiLiveDisplayName.safeParse(access.displayName).data
      : undefined;
  if (
    guest &&
    operation.action === 'submit' &&
    operation.leaderboardOptIn &&
    !guestDisplayName
  )
    throw new MeetCallAccessError(400, 'Upskii display name unavailable');
  const body = JSON.stringify({
    version: 1,
    meetingId: access.meeting.id,
    presentationKey,
    item: { id: context.itemId, kind: context.kind },
    actor: actor
      ? linkedActor(actor)
      : {
          kind: 'guest',
          guestId: createHmac('sha256', secret)
            .update(`upskii-live-guest:${access.meeting.id}:${access.user.id}`)
            .digest('base64url'),
          ...(guestDisplayName ? { displayName: guestDisplayName } : {}),
        },
    presenter: linkedActor(presenter),
    canReview,
    operation: launch ? { ...operation, action: 'live_prepare' } : operation,
    ...(run
      ? {
          live: {
            revision: run.revision,
            mode: run.mode,
            startAt: run.startAt,
            deadlineAt: run.deadlineAt,
            questionIndex: run.questionIndex,
            closed: run.closed,
            revealed: run.revealed,
            leaderboard: run.leaderboard,
          },
        }
      : {}),
  });
  if (Buffer.byteLength(body) > 104 * 1024)
    throw new MeetCallAccessError(413, 'Upskii request too large');
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createHmac('sha256', secret)
    .update(`v1\nPOST\n${providerPath}\n${timestamp}\n`)
    .update(body)
    .digest('base64url');
  const response = await fetch(new URL(providerPath, upskiiApiOrigin()), {
    method: 'POST',
    body,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'X-Tuturuuu-Timestamp': timestamp,
      Authorization: `TuturuuuMeet v1=${signature}`,
    },
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new MeetCallAccessError(
      [400, 403, 409, 429].includes(response.status) ? response.status : 503,
      'Upskii activity unavailable'
    );
  }

  const bytes = await readBoundedResponseBytes({
    response,
    maxBytes: 768 * 1024,
  });
  const {
    content,
    requests,
    approvedAccountId,
    livePolicy,
    liveRevision,
    liveQuestionIndex,
    leaderboard,
  } = providerResult.parse(JSON.parse(new TextDecoder().decode(bytes)));
  const committedSubmission =
    operation.action === 'submit' &&
    content.kind === 'assessment' &&
    content.attempt.status === 'submitted' &&
    content.attempt.id === operation.attemptId;
  if (operation.action === 'submit' && !committedSubmission)
    throw new MeetCallAccessError(503, 'Upskii submission unconfirmed');

  const currentQuestionId =
    content.kind === 'assessment' && content.attempt.status === 'in_progress'
      ? content.attempt.questions[0]?.id
      : undefined;
  if (
    run &&
    (liveRevision !== run.revision ||
      content.kind === 'lesson' ||
      (content.kind === 'assessment' &&
        content.attempt.status === 'in_progress' &&
        (run.closed ||
          run.serverNow < run.startAt ||
          (run.mode === 'host-paced' &&
            (liveQuestionIndex !== run.questionIndex ||
              content.attempt.questions.length !== 1 ||
              Object.keys(content.attempt.answers ?? {}).some(
                (id) => id !== currentQuestionId
              ))))))
  )
    throw new MeetCallAccessError(503, 'Upskii live response unavailable');

  // No provider fields cross the browser boundary until live admission and
  // the signed grants have been checked again.
  try {
    signal.throwIfAborted();
    if (guest && !(await recheckGuest?.()))
      throw new MeetCallAccessError(403, 'Upskii guest access changed');
    const links =
      !actor || presenter === actor ? [presenter] : [actor, presenter];
    const stillEligible = await Promise.all(
      links.map(async (link) => {
        const [current, eligible] = await Promise.all([
          store.findActiveByUser(link.user_id),
          canUserLinkUpskii(admin, link.user_id, {
            upskiiEmail: link.external_email,
          }),
        ]);
        return eligible && sameLink(link, current);
      })
    );
    if (stillEligible.includes(false))
      throw new MeetCallAccessError(403, 'Upskii access changed');
    if (launch) {
      if (!livePolicy)
        throw new MeetCallAccessError(503, 'Upskii live policy unavailable');
      signal.throwIfAborted();
      await roomControl(livePolicy);
      return unavailable;
    }
    const receipt =
      run &&
      content.kind === 'assessment' &&
      (operation.action === 'start' ||
        operation.action === 'state' ||
        committedSubmission)
        ? content.attempt.status === 'submitted'
          ? 'submitted'
          : content.attempt.status === 'in_progress'
            ? 'started'
            : undefined
        : undefined;
    const joined = operation.action === 'join' && content.kind === 'pending';
    const approved =
      operation.action === 'approve' && canReview && approvedAccountId;
    signal.throwIfAborted();
    const current = roomContext.parse(
      await (joined || approved
        ? callRoomService(access, {
            action: 'upskii.native.notify',
            presentationKey,
            ...liveInput,
            ...(approved ? { approvedAccountId: approved } : {}),
          }).catch(() => {
            console.warn('Upskii Meet notification unavailable', {
              meetingId: access.meeting.id,
              action: operation.action,
            });
            signal.throwIfAborted();
            return recheck();
          })
        : recheck(receipt))
    );
    signal.throwIfAborted();
    if (!sameRoomContext(context, current, canReview))
      throw new MeetCallAccessError(403, 'Upskii access changed');
  } catch (error) {
    if (launch) throw error;
    if (committedSubmission)
      return { content: { kind: 'submission_received' }, requests: [] };
    return unavailable;
  }
  if (run) {
    if (
      content.kind === 'assessment' &&
      content.attempt.status === 'submitted' &&
      !run.revealed
    ) {
      content.attempt.score = null;
      content.attempt.maxScore = null;
    }
    return {
      content,
      requests: canReview ? requests : [],
      allowedActions,
      ...(run.mode === 'host-paced'
        ? { liveQuestionIndex: run.questionIndex }
        : {}),
      ...(run.revealed && run.leaderboard && leaderboard
        ? { leaderboard }
        : {}),
    };
  }
  return { content, requests: canReview ? requests : [], allowedActions };
}
