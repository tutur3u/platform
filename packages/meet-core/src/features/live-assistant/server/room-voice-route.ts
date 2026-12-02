import 'server-only';
import type {
  DurableObjectNamespace,
  AbortSignal as WorkerAbortSignal,
} from '@cloudflare/workers-types';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { checkAiCredits } from '@tuturuuu/ai/credits/check-credits';
import {
  resolveMeetAssistantLanguage,
  roomVoiceControl,
  type RoomMiraVoiceView,
} from '@tuturuuu/realtime/meet';
import { eventRoomTokenPolicy } from '@tuturuuu/utils/meet-event-room-contract';
import type { MeetAiProviderBrokerBinding } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import {
  meetAiBrokerPolicy,
  readLiveWorkspaceKeyRef,
  resolveLivePlatformKey,
} from '../../../cloudflare/live/workspace-key';
import {
  roomVoiceDailyLimit,
  type RoomVoiceTicket,
} from '../../../cloudflare/room-voice/contracts';
import { MEETING_APP } from '../../../runtime';
import { MeetCallAccessError } from '../../call/lib/call-access';
import { requireMeetAiDataConsent } from '../../call/server/ai-data-consent';
import {
  callRoomService,
  guestPollRoomRoute,
  type MeetCallRouteAccess,
} from '../../call/server/room-service';
import { passesMeetAiOperatorControls } from '../../meeting-ai/server/workspace-gate';
import { MEET_LIVE_MODEL } from '../contracts';
import { requestLocale } from '../language';
import { readLiveRequestBody } from '../request-body';
import {
  requireMiraAccountConfirmation,
  usesMiraAccountConfirmation,
} from './account-confirmation';
import { creditSourceUnavailable } from './meet-ai-credit-source';
import { resolveRoomAiPayer } from './meet-ai-settings';
import {
  requireRoomMiraAuthority,
  requireRoomMiraFence,
} from './room-mira-authority';

const scope = 'meeting-voice';
type VoiceView = {
  voice: RoomMiraVoiceView | null;
  consented: boolean;
  hasSourceSlot: boolean;
  sourceUserId?: string;
  sourceCapacityReached: boolean;
  canManage: boolean;
};
type VoiceEnv = {
  AI_BYOK_ENABLED?: string;
  MEET_ROOM_VOICE?: DurableObjectNamespace;
  MEET_ROOM_VOICE_ENABLED?: string;
  MEET_AI_DISABLED?: string;
  MEET_AI_DISABLED_WORKSPACE_IDS?: string;
  MEET_AI_PROTECTED_WORKSPACE_IDS?: string;
  AI_PROVIDER_BROKER?: MeetAiProviderBrokerBinding;
};

export async function prepareRoomVoiceRevocation(access: MeetCallRouteAccess) {
  if (MEETING_APP !== 'meet') return;
  try {
    const { env } = await getCloudflareContext({ async: true });
    const namespace = (env as VoiceEnv).MEET_ROOM_VOICE;
    if (!namespace) return;
    const { voice } = await callRoomService<VoiceView>(access, {
      action: 'state',
      scope,
    });
    if (!voice) return;
    const object = namespace.get(namespace.idFromName(access.meeting.id));
    return async (action: 'refresh' | 'stop') => {
      await object
        .fetch(`https://room-voice.internal/${action}`, {
          method: 'POST',
          body: JSON.stringify({ sessionId: voice.id }),
          // The runtime's signal; only its declared type differs.
          signal: AbortSignal.timeout(2_000) as unknown as WorkerAbortSignal,
        })
        .catch(() => undefined);
    };
  } catch {
    // The short-lived microphone lease lapses if the room cannot refresh.
    return;
  }
}

export function meetRoomVoiceRoute(request: Request, meetingId: string) {
  return guestPollRoomRoute(
    request,
    meetingId,
    async (access) => {
      const { env } = await getCloudflareContext({ async: true });
      const bindings = env as VoiceEnv;
      const namespace = bindings.MEET_ROOM_VOICE;
      const enabled =
        MEETING_APP === 'meet' &&
        !!namespace &&
        bindings.MEET_ROOM_VOICE_ENABLED === 'true' &&
        passesMeetAiOperatorControls(access.meeting.ws_id, bindings);
      if (!enabled)
        return {
          voice: null,
          consented: false,
          canManage: false,
          hasSourceSlot: false,
          sourceCapacityReached: false,
        };
      const view = await callRoomService<VoiceView>(access, {
        action: 'state',
        scope,
      });
      if (request.method === 'GET') return view;
      if (access.guest)
        throw new MeetCallAccessError(403, 'Sign in to use room voice');
      const body = await readLiveRequestBody(request, 2000);
      const control = body.ok ? roomVoiceControl.safeParse(body.data) : null;
      if (!control?.success)
        throw new MeetCallAccessError(
          body.ok ? 400 : body.status,
          'Invalid room voice control'
        );
      const command = control.data;
      const object = namespace.get(namespace.idFromName(meetingId));
      if (command.action === 'consent' && command.allowed) {
        await requireMeetAiDataConsent(request, access.user.id);
        if (usesMiraAccountConfirmation())
          await requireMiraAccountConfirmation(access);
      }
      if (command.action !== 'invite') {
        if (!view.voice)
          throw new MeetCallAccessError(409, 'Mira room voice has ended');
        const sessionId =
          command.action === 'consent' ? command.sessionId : view.voice.id;
        const updated = await callRoomService(access, {
          ...command,
          scope,
          sessionId,
        });
        const path = command.action === 'remove' ? 'stop' : 'refresh';
        await object
          .fetch(`https://room-voice.internal/${path}`, {
            method: 'POST',
            body: JSON.stringify({ sessionId }),
          })
          .catch(() => undefined);
        return updated;
      }
      if (!view.canManage)
        throw new MeetCallAccessError(
          403,
          'Only a room manager can invite Mira'
        );
      await requireMeetAiDataConsent(request, access.user.id);
      await requireRoomMiraAuthority(access);
      await requireRoomMiraFence(access);
      const payer = await resolveRoomAiPayer(access.meeting);
      const useWorkspaceKey = payer.sourceKind === 'workspace_key';
      const payerActorId =
        payer.sourceKind === 'personal' || payer.sourceKind === 'workspace'
          ? payer.authorizedBy
          : access.user.id;
      if (!payerActorId) throw creditSourceUnavailable();
      const keyRef = useWorkspaceKey
        ? await readLiveWorkspaceKeyRef(
            bindings.AI_PROVIDER_BROKER,
            payer.workspaceId
          )
        : undefined;
      if (useWorkspaceKey && !keyRef) throw creditSourceUnavailable();
      if (!useWorkspaceKey) {
        if (
          meetAiBrokerPolicy(bindings) === 'required' &&
          !(
            await resolveLivePlatformKey(
              bindings,
              payer.workspaceId,
              payerActorId,
              'meet_room_voice'
            )
          ).ok
        )
          throw new MeetCallAccessError(503, 'Room voice provider unavailable');
      }
      // Allowance enforces plan eligibility. The workspace-key session never opens a credit hold.
      const allowance = await checkAiCredits(
        payer.workspaceId,
        `google/${MEET_LIVE_MODEL}`,
        'voice_live',
        {
          userId: payerActorId,
        }
      );
      if (!allowance.allowed)
        throw new MeetCallAccessError(
          allowance.errorCode === 'CREDIT_CHECK_FAILED' ? 503 : 402,
          'Live AI credits unavailable in the paying workspace',
          allowance.errorCode ?? 'MIRA_CREDITS_UNAVAILABLE'
        );
      await payer.revalidate();
      const id = crypto.randomUUID();
      const { voice, language } = await callRoomService<{
        voice: RoomMiraVoiceView;
        language?: string;
      }>(access, {
        action: 'invite',
        scope,
        sessionId: id,
        mode: command.mode,
      });
      const ticket: RoomVoiceTicket = {
        id,
        meetingId,
        workspaceId: access.meeting.ws_id,
        ownerId: access.user.id,
        isHost: access.isHost,
        displayName: access.displayName,
        expiresAt: voice.expiresAt,
        mode: voice.mode,
        keyRef,
        // The room's meeting language wins; otherwise the inviting host's
        // UI locale sets the default.
        language: resolveMeetAssistantLanguage(
          language,
          requestLocale(request)
        ),
        payer: {
          workspaceId: payer.workspaceId,
          actorId: payerActorId,
          kind: payer.sourceKind ?? 'host_workspace',
        },
        eventRoom: access.eventRoom
          ? eventRoomTokenPolicy(access.eventRoom)
          : undefined,
      };
      let dailyLimit: ReturnType<typeof roomVoiceDailyLimit.parse> | undefined;
      try {
        const started = await object.fetch(
          'https://room-voice.internal/start',
          {
            method: 'POST',
            body: JSON.stringify(ticket),
          }
        );
        if (started.ok)
          return {
            voice,
            canManage: true,
            consented: false,
            hasSourceSlot: false,
            sourceCapacityReached: false,
          };
        if (started.status === 429) {
          const limit = roomVoiceDailyLimit.safeParse(await started.json());
          if (limit.success) dailyLimit = limit.data;
        }
      } catch {
        // Clean up the provisional room invitation on any failed start.
      }
      await callRoomService(access, {
        action: 'remove',
        scope,
        sessionId: id,
      }).catch(() => undefined);
      if (dailyLimit) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((Date.parse(dailyLimit.resetAt) - Date.now()) / 1000)
        );
        return Response.json(
          {
            ...dailyLimit,
            retryAfterSeconds,
            error: 'This room has reached its daily Mira voice start limit.',
          },
          { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } }
        );
      }
      throw new MeetCallAccessError(503, 'Mira room voice is unavailable');
    },
    { aiRefusals: true }
  );
}
