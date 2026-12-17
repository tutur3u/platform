import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  callRoomService,
  guestPollRoomRoute,
  meetCallRoomRoute,
  roomRoute,
  type MeetCallRouteAccess,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import {
  miraAttendeeLimitsInput,
  MIRA_ROOM_CAPABILITIES,
  MIRA_ROOM_NOTICE_VERSION,
  type MiraRoomView,
} from '@tuturuuu/realtime/meet';
import { getTranslations } from 'next-intl/server';
import { connection } from 'next/server';
import { z } from 'zod';
import {
  meetAiGateEnv,
  meetAiWorkerEnv,
} from '../../../../../features/meeting-ai/server/workspace-gate';
import { MEETING_APP } from '../../../../../runtime';
import { miraConfirmationLocale } from '../../../../../features/live-assistant/account-confirmation';
import { hashMiraNotice } from '../../../../../features/live-assistant/mira-notice-hash';
import { MiraTtlCache } from '../../../../../features/live-assistant/mira-ttl-cache';
import {
  confirmMiraAccount,
  readMiraAccountConfirmation,
  requireMiraAccountConfirmation,
  usesMiraAccountConfirmation,
  withdrawMiraAccount,
} from '../../../../../features/live-assistant/server/account-confirmation';
import {
  readPrivateMiraChoice,
  stopPrivateMiraSessions,
} from '../../../../../features/live-assistant/server/private-consent';
import { revokePrivateMiraShare } from '../../../../../features/live-assistant/server/private-share';
import {
  acceptRoomMira,
  endRoomMira,
} from '../../../../../features/live-assistant/server/room-mira-acceptance';
import { notifyMiraOwnerOfEnableRequest } from '../../../../../features/live-assistant/server/mira-owner-notice';
import { meetAiRefusal } from '../../../../../features/live-assistant/server/refusals';
import { readRoomMiraAvailability } from '../../../../../features/live-assistant/server/room-mira-authority';
import { requireMiraChoiceNotice } from '../../../../../features/live-assistant/server/room-mira-notice-hash';
import { isMeetMiraSearchEnabled } from '../../../../../features/call/server/mira-search-flag';
import { requireCurrentMiraNoticeMode } from '../../../../../features/live-assistant/server/room-mira-notice-mode';
import {
  meetRoomVoiceRoute,
  prepareRoomVoiceRevocation,
} from '../../../../../features/live-assistant/server/room-voice-route';
import { applyRoomMiraChoice } from '../../../../../features/live-assistant/server/room-mira-choice';
import {
  canStoreMiraNoticeMode,
  readMiraBoxTickedByDefault,
  readOpenMiraAcceptanceRevision,
  readOwnMiraLastChoice,
} from '../../../../../features/live-assistant/server/room-mira-evidence';

const isGuest = (access: MeetCallRouteAccess) =>
  'guest' in access && access.guest === true;

const command = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('choice'),
      choice: z.enum(['on', 'off']),
      version: z.literal(MIRA_ROOM_NOTICE_VERSION),
      acceptanceRevision: z.number().int().nonnegative(),
      // `auto_on` parses only so it can be refused with 403: an account
      // confirmation never turns Mira on for a meeting.
      source: z.enum(['join', 'confirm', 'toggle', 'auto_on']),
      expectedActorId: z.uuid().optional(),
      // SHA-256 hex of the exact notice text shown, and its locale.
      textHash: z.string().regex(/^[0-9a-f]{64}$/),
      locale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/),
      // The notice shown: room capture (default) or per-speaker capture.
      noticeMode: z.enum(['room', 'self']).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('accept'),
      capabilities: z
        .array(z.enum(MIRA_ROOM_CAPABILITIES))
        .min(1)
        .max(MIRA_ROOM_CAPABILITIES.length),
      audienceAdultConfirmed: z.literal(true),
      expectedActorId: z.uuid().optional(),
      // The acceptance revision the caller saw; null while Mira was off.
      expectedRevision: z.number().int().positive().nullable().optional(),
    })
    .strict(),
  z.object({ action: z.literal('end') }).strict(),
  z.object({ action: z.literal('report_minor') }).strict(),
  z
    .object({
      action: z.literal('request_fix'),
      blocker: z.literal('workspace_terms'),
    })
    .strict(),
  z
    .object({
      action: z.literal('confirm_account'),
      expectedActorId: z.uuid(),
      locale: miraConfirmationLocale,
    })
    .strict(),
  z
    .object({
      action: z.literal('withdraw_account'),
      expectedActorId: z.uuid(),
      locale: miraConfirmationLocale,
    })
    .strict(),
]);

/** A storage check that cannot run counts as unable to store: fail closed. */
const canStoreModeOrFalse = () => canStoreMiraNoticeMode().catch(() => false);

const lastChoices = new MiraTtlCache<'on' | 'off' | null | undefined>();
const choiceKey = (access: MeetCallRouteAccess) =>
  `${access.meeting.id}:${access.user.id}`;

async function applyOwnChoice(
  access: MeetCallRouteAccess,
  input: Parameters<typeof applyRoomMiraChoice>[1],
  requireNoticeMode: boolean,
  accountFlow: boolean
) {
  const revoke =
    input.choice === 'off'
      ? await prepareRoomVoiceRevocation(access)
      : undefined;
  try {
    await applyRoomMiraChoice(access, input, requireNoticeMode, accountFlow);
    await revoke?.('refresh');
  } finally {
    lastChoices.delete(choiceKey(access));
  }
}

async function readView(access: MeetCallRouteAccess) {
  const [view, boxTickedByDefault, accountConfirmation] = await Promise.all([
    callRoomService<MiraRoomView>(access, { action: 'mira.room.read' }),
    // A failed default lookup shows the box unticked, never fails the view.
    readMiraBoxTickedByDefault(access.meeting.ws_id).catch(() => false),
    usesMiraAccountConfirmation()
      ? readMiraAccountConfirmation(access)
      : undefined,
  ]);
  // Signed-in requesters may ask Mira to search the web for one question.
  const search =
    !isGuest(access) && isMeetMiraSearchEnabled()
      ? { search: true as const }
      : {};
  // The evidence ledger can outlive the room snapshot. Never automatically
  // include someone whose last durable choice was off.
  if (!accountConfirmation)
    return { available: true as const, ...view, boxTickedByDefault, ...search };
  const lastChoice =
    accountConfirmation === 'confirmed' &&
    view.acceptance &&
    view.lastChoice === null
      ? await lastChoices.read(
          choiceKey(access),
          () =>
            readOwnMiraLastChoice({
              meetingId: access.meeting.id,
              participantId: access.user.id,
              guest: false,
              explicitOnly: true,
            }),
          (choice) => choice !== undefined
        )
      : view.lastChoice;
  return {
    available: true as const,
    ...view,
    boxTickedByDefault,
    ...search,
    accountConfirmation,
    lastChoice: lastChoice ?? null,
    ...(lastChoice === undefined ? { autoJoinBlocked: true } : {}),
  };
}

/**
 * Room Mira for every admitted participant, anonymous guests included. Each
 * account records only its own choice; the host or a co-host accepts for the
 * meeting. Only aggregate counts are returned, never who is on or off.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  const { meetingId } = await params;
  if (new URL(request.url).searchParams.get('settings') === 'room-voice')
    return meetRoomVoiceRoute(request, meetingId);
  if (new URL(request.url).searchParams.get('settings') === 'attendee-limits')
    return meetCallRoomRoute(request, meetingId, true, async (access) => {
      await requireAttendeeLimitsEnabled();
      return callRoomService(access, { action: 'mira.attendee.limits.get' });
    });
  return guestPollRoomRoute(request, meetingId, async (access) => {
    try {
      if (
        !(await readRoomMiraAvailability(
          access,
          isGuest(access) ? undefined : { refuseDisabled: true }
        ))
      )
        return { available: false, ...(await meetAiSwitchedOff()) };
    } catch (error) {
      if (
        !(error instanceof MeetCallAccessError) ||
        error.code !== 'room_mira_disabled'
      )
        throw error;
      const refusal = await meetAiRefusal({
        status: error.status,
        code: error.code,
        viewer: {
          userId: access.user.id,
          workspaceId: access.meeting.ws_id,
          meetingId,
          isHost: access.isHost,
        },
      });
      return { available: false, refusal };
    }
    try {
      return await readView(access);
    } catch (error) {
      // Not admitted yet: the join box needs only the workspace default.
      if (!(error instanceof MeetCallAccessError) || error.status !== 403)
        throw error;
      const [defaultTicked, joinRevision, joinLastChoice] = await Promise.all([
        // A failed lookup shows the box unticked, never fails the read.
        readMiraBoxTickedByDefault(access.meeting.ws_id).catch(() => false),
        readOpenMiraAcceptanceRevision(access.meeting.id),
        // Only the caller's own latest choice, so a rejoin never shows the
        // box ticked over an earlier off.
        readOwnMiraLastChoice({
          meetingId: access.meeting.id,
          participantId: access.user.id,
          guest: isGuest(access),
        }),
      ]);
      return {
        available: false,
        // An unknown own choice shows the box unticked, never ticked.
        joinDefault: defaultTicked && joinLastChoice !== undefined,
        joinRevision,
        ...(joinLastChoice === undefined ? {} : { joinLastChoice }),
      };
    }
  });
}

/**
 * Names the Meet AI switch when it keeps Mira off everywhere, so the room
 * says so instead of showing a control that cannot turn on. A missing Worker
 * context names nothing.
 */
async function meetAiSwitchedOff(): Promise<{ off?: 'deployment' }> {
  const env = await meetAiWorkerEnv();
  const disabled = env ? Reflect.get(env, 'MEET_AI_DISABLED') : undefined;
  return env && disabled !== 'false' && disabled !== '0'
    ? { off: 'deployment' }
    : {};
}

async function requireAttendeeLimitsEnabled() {
  const env = (await meetAiGateEnv()) as
    | { MEET_MIRA_ATTENDEE_ENABLED?: string }
    | undefined;
  if (env?.MEET_MIRA_ATTENDEE_ENABLED !== 'true')
    throw new MeetCallAccessError(
      403,
      'Mira attendee is unavailable',
      'MIRA_DEPLOYMENT_DISABLED'
    );
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  const { meetingId } = await params;
  return roomRoute(
    request,
    meetingId,
    async (access) => {
      await requireAttendeeLimitsEnabled();
      const input = miraAttendeeLimitsInput.safeParse(
        await request.json().catch(() => null)
      );
      if (!input.success)
        throw new MeetCallAccessError(400, 'Invalid attendee limits');
      return callRoomService(access, {
        action: 'mira.attendee.limits.set',
        settings: input.data,
      });
    },
    { aiRefusals: true }
  );
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  const { meetingId } = await params;
  if (new URL(request.url).searchParams.get('settings') === 'room-voice')
    return meetRoomVoiceRoute(request, meetingId);
  return guestPollRoomRoute(request, meetingId, async (access) => {
    const input = command.safeParse(await request.json().catch(() => null));
    if (!input.success) throw new MeetCallAccessError(400, 'Invalid request');
    const data = input.data;
    if (data.action === 'request_fix') {
      // Whether the owner was told is theirs to know, never the requester's.
      await notifyMiraOwnerOfEnableRequest(access);
      return { ok: true as const };
    }
    const accountFlow = usesMiraAccountConfirmation();
    if (data.action === 'confirm_account') {
      if (!accountFlow)
        throw new MeetCallAccessError(403, 'Mira confirmation is unavailable');
      // Require live presence before recording a confirmation from this call.
      await callRoomService(access, { action: 'mira.room.read' });
      await confirmMiraAccount(access, data.expectedActorId, data.locale);
      if (!(await readRoomMiraAvailability(access)))
        return { available: false };
      return readView(access);
    }
    if (data.action === 'withdraw_account') {
      if (MEETING_APP !== 'meet')
        throw new MeetCallAccessError(403, 'Mira confirmation is unavailable');
      if (access.guest || access.user.id !== data.expectedActorId)
        throw new MeetCallAccessError(403, 'Mira account changed');
      const t = await getTranslations({
        locale: data.locale,
        namespace: 'meet.mira_consent',
      });
      await applyOwnChoice(
        access,
        {
          choice: 'off',
          source: 'toggle',
          version: MIRA_ROOM_NOTICE_VERSION,
          acceptanceRevision: 0,
          textHash: await hashMiraNotice(t('withdraw_account')),
          locale: data.locale,
        },
        false,
        accountFlow
      );
      try {
        await withdrawMiraAccount(access, data.expectedActorId);
      } catch {
        throw new MeetCallAccessError(
          503,
          'Mira is off in this call. Retry withdrawing your confirmation.',
          'withdraw_incomplete'
        );
      }
      // A non-admitted account has no active private grant in this room.
      // The room read already enforces admission for the caller's own list.
      try {
        const privateChoice = await readPrivateMiraChoice(access).catch(
          (error: unknown) => {
            if (
              error instanceof MeetCallAccessError &&
              error.status === 403 &&
              error.code === undefined
            )
              return null;
            throw error;
          }
        );
        if (privateChoice)
          await stopPrivateMiraSessions(access, privateChoice.sessions);
      } catch {
        throw new MeetCallAccessError(
          503,
          'Retry stopping Private Mira in this call.',
          'withdraw_incomplete'
        );
      }
      // The withdrawal also revokes any tutor chat shared with Private Mira.
      // The room returns every registered session, admitted or not, to stop.
      await revokePrivateMiraShare(access, undefined, { always: true }).catch(
        () => {
          console.warn('Private Mira share revoke on withdrawal failed');
        }
      );
      if (!(await readRoomMiraAvailability(access)))
        return { available: false };
      return readView(access);
    }
    if (data.action === 'accept') {
      if (accountFlow && data.expectedActorId !== access.user.id)
        throw new MeetCallAccessError(403, 'Mira account changed');
      await acceptRoomMira(access, data.capabilities, data.expectedRevision);
      return readView(access);
    }
    if (data.action === 'end' || data.action === 'report_minor') {
      const revoke = await prepareRoomVoiceRevocation(access);
      await endRoomMira(
        access,
        data.action === 'end' ? 'turned_off' : 'minor_reported'
      );
      await revoke?.('stop');
      return readView(access);
    }
    if (data.expectedActorId && data.expectedActorId !== access.user.id)
      throw new MeetCallAccessError(403, 'Mira account changed');
    const { source } = data;
    if (source === 'auto_on')
      throw new MeetCallAccessError(
        403,
        'Automatic Mira activation is unavailable'
      );

    // Off always records, so anyone can turn Mira off for themselves.
    if (data.choice === 'on' && !(await readRoomMiraAvailability(access)))
      throw new MeetCallAccessError(403, 'Room Mira is unavailable');
    // On counts only under the notice for the room's current transcript
    // mode. In a per-speaker room it also needs storage for that mode, checked
    // before the room changes so a refusal leaves the room untouched.
    let requireNoticeMode = false;
    if (data.choice === 'on') {
      if (accountFlow) {
        await requireMiraAccountConfirmation(access);
        if (source === 'join')
          throw new MeetCallAccessError(
            409,
            'Refresh Meet before joining with Mira on',
            'mira_notice_required'
          );
        const { acceptance } = await callRoomService<MiraRoomView>(access, {
          action: 'mira.room.read',
        });
        if (
          acceptance?.accountConfirmationRequired !== true ||
          acceptance.revision !== data.acceptanceRevision
        )
          throw new MeetCallAccessError(
            409,
            'Mira acceptance changed',
            'MIRA_ROOM_STALE'
          );
      }
      // The hash must cover the whole notice shown for this flow and mode,
      // the assessment disclosure included, not one line of it.
      await requireMiraChoiceNotice(data, accountFlow);
      const current = await requireCurrentMiraNoticeMode(
        access,
        data.noticeMode
      );
      requireNoticeMode = current === 'self';
      if (requireNoticeMode && !(await canStoreModeOrFalse()))
        throw new MeetCallAccessError(503, 'Your choice could not be saved');
    }
    await applyOwnChoice(
      access,
      { ...data, source },
      requireNoticeMode,
      accountFlow
    );
    return readView(access);
  });
}
