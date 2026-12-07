import type { SignedInMeetCallAccess } from '@tuturuuu/meet-core/features/call/server/room-service';
import { checkAiCredits } from '@tuturuuu/ai/credits/check-credits';
import {
  meetAiRefusal,
  workspaceOptInErrorCode,
} from '../../../../features/live-assistant/server/refusals';
import type { DurableObjectNamespace } from '@cloudflare/workers-types';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  callRoomService,
  roomRoute,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import {
  isLiveScenarioSession,
  type LiveSessionClaims,
  MEET_LIVE_MODEL,
  liveAudienceSchema,
  liveVoiceSchema,
} from '@tuturuuu/meet-core/features/live-assistant/contracts';
import { readLiveRequestBody } from '@tuturuuu/meet-core/features/live-assistant/request-body';
import { signLiveSession } from '@tuturuuu/meet-core/features/live-assistant/token';
import { isMeetMiraSearchEnabled } from '../../../../features/call/server/mira-search-flag';
import { privateLiveWebSearch } from '../../../../features/live-assistant/server/mira-search-policy';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { eventRoomTokenPolicy } from '@tuturuuu/utils/meet-event-room-contract';
import { z } from 'zod';
import {
  MIRA_PRIVATE_NOTICE_VERSION,
  MIRA_ROOM_DENIED,
  resolveMeetAssistantLanguage,
} from '@tuturuuu/realtime/meet';
import { requestLocale } from '../../../../features/live-assistant/language';
import {
  readMiraAccountConfirmation,
  requireMiraAccountConfirmation,
  usesMiraAccountConfirmation,
} from '../../../../features/live-assistant/server/account-confirmation';
import { requireMeetAiDataConsent } from '../../../../features/call/server/ai-data-consent';
import { canDraftMiraActivity } from '../../../../features/call/server/live-activities/mira-activity-draft-permission';
import { readMiraDemoAuthority } from '../../../../features/live-assistant/server/demo-authority';
import { MIRA_WORKSPACE_UNAVAILABLE } from '../../../../features/live-assistant/workspace-acceptance';
import { meetAiBillingWorkspaceId } from '../../../../features/live-assistant/server/mira-billing';
import {
  readRoomAiSettings,
  resolveRoomAiPayer,
} from '../../../../features/live-assistant/server/meet-ai-settings';
import { creditSourceUnavailable } from '../../../../features/live-assistant/server/meet-ai-credit-source';
import {
  type LiveWorkspaceKey,
  hasMeetAiProvider,
  meetAiBrokerPolicy,
  readLiveWorkspaceKeyRef,
  resolveLivePlatformKey,
  WORKSPACE_KEY_LIVE_MAX_MS,
} from '../../../../cloudflare/live/workspace-key';
import type { MeetAiProviderBrokerBinding } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import {
  readPrivateMiraChoice,
  recordPrivateMiraChoice,
  requirePrivateMiraChoice,
  stopPrivateMiraSessions,
} from '../../../../features/live-assistant/server/private-consent';
import {
  privateMiraShareCommand,
  readPrivateMiraShare,
  setPrivateMiraShare,
} from '../../../../features/live-assistant/server/private-share';

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('policy') }),
  z.object({
    action: z.literal('choice'),
    choice: z.enum(['continue', 'mute', 'leave']),
    version: z.literal(MIRA_PRIVATE_NOTICE_VERSION),
    expectedActorId: z.uuid().optional(),
  }),
  z.object({
    action: z.literal('start'),
    audioPolicy: z.literal('participant-opt-in').optional(),
    mode: liveAudienceSchema,
    timezone: z.string().max(100),
    workspaceId: z.uuid().optional(),
    voice: liveVoiceSchema.default('Aoede'),
  }),
  z.object({ action: z.literal('resume'), sessionId: z.uuid() }),
  z.object({ action: z.literal('stop'), sessionId: z.uuid() }),
  privateMiraShareCommand,
]);
async function requireLiveResponse(
  response: Pick<Response, 'ok' | 'status' | 'json'>,
  status: number,
  message: string
) {
  if (response.ok) return;
  if (
    response.status === 403 ||
    response.status === 402 ||
    response.status === 429
  ) {
    const refusal = await response.json().catch(() => null);
    if (refusal?.code === MIRA_WORKSPACE_UNAVAILABLE)
      throw new MeetCallAccessError(
        403,
        'Meet AI is temporarily unavailable',
        MIRA_WORKSPACE_UNAVAILABLE
      );
    if (typeof refusal?.code === 'string')
      throw new MeetCallAccessError(response.status, message, refusal.code);
  }
  throw new MeetCallAccessError(status, message);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ meetingId: string }> }
) {
  const { meetingId } = await context.params;
  const run = async (access: SignedInMeetCallAccess) => {
    const body = await readLiveRequestBody(request, 2000);
    if (!body.ok)
      throw new MeetCallAccessError(body.status, 'Invalid request body');
    const input = schema.safeParse(body.data);
    if (!input.success) throw new MeetCallAccessError(400, 'Invalid request');
    const command = input.data;
    const accountFlow = usesMiraAccountConfirmation();
    if (command.action === 'start' && command.mode !== 'personal')
      throw new MeetCallAccessError(403, MIRA_ROOM_DENIED);
    // Start and resume mint a Gemini Live session token.
    if (command.action === 'start' || command.action === 'resume')
      await requireMeetAiDataConsent(request, access.user.id);
    const cloudflare = await getCloudflareContext({ async: true });
    const env = cloudflare.env as unknown as {
      AI_BYOK_ENABLED?: string;
      MEET_LIVE: DurableObjectNamespace;
      MEET_REALTIME_TOKEN_SECRET: string;
      GOOGLE_GENERATIVE_AI_API_KEY?: string;
      MEET_AI_DISABLED?: string;
      AI_PROVIDER_BROKER?: MeetAiProviderBrokerBinding;
    };
    const providerAvailable = hasMeetAiProvider(env);
    // Owner-only: the room keys every share by the signed-in account.
    if (command.action === 'share')
      return setPrivateMiraShare(access, command, env.MEET_LIVE);
    if (command.action === 'choice') {
      if (command.expectedActorId && command.expectedActorId !== access.user.id)
        throw new MeetCallAccessError(403, 'Private Mira account changed');
      const current = await readPrivateMiraChoice(access);
      if (accountFlow && command.choice === 'continue') {
        if (!command.expectedActorId)
          throw new MeetCallAccessError(403, 'Private Mira account changed');
        await requireMiraAccountConfirmation(access);
      }
      if (command.expectedActorId && command.choice === 'continue') {
        const availability = await readMiraDemoAuthority({
          accountId: access.user.id,
          workspaceId: access.meeting.ws_id,
          meetingId,
          workspaceMember: access.canReadWorkspace,
          admitted: current.admitted,
          disabledBinding: env.MEET_AI_DISABLED,
        });
        if (!availability.allowed || !providerAvailable)
          throw new MeetCallAccessError(403, 'Private Mira is unavailable');
      }
      if (command.choice !== 'continue')
        await stopPrivateMiraSessions(access, current.sessions, env.MEET_LIVE);
      return recordPrivateMiraChoice(
        access,
        accountFlow && command.choice === 'continue'
          ? { action: 'mira.private.initialize', version: command.version }
          : {
              action: 'mira.private.choice',
              choice: command.choice,
              version: command.version,
            }
      );
    }
    const currentChoice =
      command.action === 'stop'
        ? undefined
        : await readPrivateMiraChoice(access);
    const authority =
      command.action === 'stop'
        ? undefined
        : await readMiraDemoAuthority({
            accountId: access.user.id,
            workspaceId: access.meeting.ws_id,
            meetingId,
            workspaceMember: access.canReadWorkspace,
            admitted: currentChoice?.admitted === true,
            disabledBinding: env.MEET_AI_DISABLED,
          });
    if (command.action === 'policy') {
      const unavailableReason = !authority?.allowed
        ? authority?.reason === 'disabled'
          ? 'deployment'
          : authority?.reason === 'workspace_disabled'
            ? 'workspace_disabled'
            : authority?.reason === 'workspace'
              ? 'workspace'
              : 'account'
        : !providerAvailable
          ? 'provider'
          : !env.MEET_LIVE
            ? 'service'
            : undefined;
      const refusal = unavailableReason
        ? await meetAiRefusal({
            status:
              unavailableReason === 'provider' ||
              unavailableReason === 'service'
                ? 503
                : 403,
            code:
              unavailableReason === 'workspace'
                ? workspaceOptInErrorCode(
                    authority && 'optIn' in authority
                      ? authority.optIn
                      : undefined
                  )
                : authority &&
                    'reason' in authority &&
                    authority.reason === 'plan'
                  ? 'MIRA_PLAN_REQUIRED'
                  : `MIRA_${unavailableReason.toUpperCase()}_UNAVAILABLE`,
            viewer: {
              userId: access.user.id,
              workspaceId: access.meeting.ws_id,
              meetingId,
              isHost: access.isHost,
            },
          })
        : undefined;
      const confirmation = accountFlow
        ? await readMiraAccountConfirmation(access)
        : undefined;
      const mayUseMira =
        authority?.allowed === true &&
        providerAvailable &&
        (accountFlow ? confirmation === 'confirmed' : true) &&
        (currentChoice?.choice?.choice === 'continue' ||
          (accountFlow && currentChoice?.choice === null));
      return {
        ...currentChoice,
        ...(mayUseMira
          ? {
              capabilities: {
                draft: await canDraftMiraActivity(access),
                editDocs: true,
                suggestCode: access.isHost,
              },
            }
          : {}),
        accountId: access.user.id,
        ...(accountFlow
          ? {
              accountConfirmation: confirmation,
              privateShare: await readPrivateMiraShare(access),
            }
          : {}),
        available: unavailableReason === undefined,
        unavailableReason,
        refusal,
      };
    }
    if (command.action !== 'stop' && !authority?.allowed)
      throw new MeetCallAccessError(
        403,
        'Meet AI is temporarily unavailable',
        authority?.reason === 'workspace'
          ? workspaceOptInErrorCode(
              authority && 'optIn' in authority ? authority.optIn : undefined
            )
          : authority?.reason === 'disabled' ||
              authority?.reason === 'workspace_disabled'
            ? 'MIRA_DEPLOYMENT_DISABLED'
            : authority?.reason === 'plan'
              ? 'MIRA_PLAN_REQUIRED'
              : 'MIRA_ACCOUNT_UNAVAILABLE'
      );
    if (!env.MEET_LIVE || (command.action !== 'stop' && !providerAvailable))
      throw new MeetCallAccessError(503, 'Live assistant is unavailable');
    const consent =
      command.action === 'stop'
        ? undefined
        : await requirePrivateMiraChoice(access);
    const scenario =
      MEETING_APP === 'parley' ||
      (access.scenarioSessionMode !== undefined &&
        access.scenarioSessionMode !== null);
    if (command.action !== 'start') {
      const object = env.MEET_LIVE.get(
        env.MEET_LIVE.idFromName(command.sessionId)
      );
      let ownerId = access.user.id;
      if (command.action === 'stop' && access.isHost) {
        const context = await callRoomService<{
          live?: { sessionId: string; ownerId: string };
        }>(access, { action: 'live.context' }).catch(() => undefined);
        if (context?.live?.sessionId === command.sessionId) {
          ownerId = context.live.ownerId;
          await callRoomService(access, {
            action: 'live.stop',
            sessionId: command.sessionId,
          });
        }
      }
      const response = await object.fetch('https://live.internal/control', {
        method: 'POST',
        body: JSON.stringify({
          ownerId,
          meetingId,
          action: command.action,
        }),
      });
      await requireLiveResponse(
        response,
        response.status,
        'Assistant session unavailable'
      );
      if (command.action === 'stop') return { ok: true };
      const claims = (await response.json()) as LiveSessionClaims;
      if (
        claims.mode !== 'personal' ||
        claims.ownerId !== access.user.id ||
        claims.meetingId !== meetingId ||
        claims.billingWorkspaceId !==
          meetAiBillingWorkspaceId(access.meeting) ||
        claims.consentVersion !== consent?.version ||
        claims.consentRevision !== consent?.revision ||
        isLiveScenarioSession(claims) !== scenario
      )
        throw new MeetCallAccessError(
          403,
          'Private Mira session is unavailable'
        );
      return {
        sessionId: claims.sessionId,
        token: signLiveSession(
          { ...claims, expiresAt: Date.now() + 120000 },
          env.MEET_REALTIME_TOKEN_SECRET
        ),
        mode: claims.mode,
        ownerId: claims.ownerId,
      };
    }
    const billingWorkspaceId = meetAiBillingWorkspaceId(access.meeting);
    const settings =
      MEETING_APP === 'meet' ? await readRoomAiSettings(meetingId) : null;
    let workspaceKey: LiveWorkspaceKey | undefined;
    if (settings?.settings.creditSource.kind === 'workspace_key') {
      await resolveRoomAiPayer(access.meeting, settings);
      const keyRef = await readLiveWorkspaceKeyRef(
        env.AI_PROVIDER_BROKER,
        billingWorkspaceId
      );
      if (!keyRef) throw creditSourceUnavailable();
      workspaceKey = {
        keyRef,
        expiresAt: Date.now() + WORKSPACE_KEY_LIVE_MAX_MS,
      };
    }
    if (!workspaceKey) {
      if (
        meetAiBrokerPolicy(env) === 'required' &&
        !(
          await resolveLivePlatformKey(
            env,
            billingWorkspaceId,
            access.user.id,
            'meet_live_private'
          )
        ).ok
      )
        throw new MeetCallAccessError(503, 'Live assistant is unavailable');
    }
    // Allowance enforces plan eligibility. The workspace-key session never opens a credit hold.
    const allowance = await checkAiCredits(
      billingWorkspaceId,
      `google/${MEET_LIVE_MODEL}`,
      'voice_live',
      { userId: access.user.id }
    );
    if (!allowance.allowed)
      throw new MeetCallAccessError(
        allowance.errorCode === 'CREDIT_CHECK_FAILED' ? 503 : 402,
        'Live AI credits unavailable in the hosting workspace',
        allowance.errorCode ?? 'MIRA_CREDITS_UNAVAILABLE'
      );
    // Same policy as private Mira chat: both workspaces allow Search, and a
    // workspace-key or scenario session never searches.
    const webSearch = await privateLiveWebSearch({
      mode: command.mode,
      workspaceKey: !!workspaceKey,
      searchEnabled: isMeetMiraSearchEnabled(),
      scenario,
      meetingWorkspaceId: access.meeting.ws_id,
      billingWorkspaceId,
    });
    const claims: LiveSessionClaims = {
      audioPolicy: command.audioPolicy,
      inputSource: 'private-microphone',
      consentVersion: consent!.version,
      consentRevision: consent!.revision,
      workspaceAuthority: authority!.allowed ? authority!.authority : undefined,
      audience: 'meet-live',
      app: MEETING_APP,
      ...(scenario && MEETING_APP === 'meet'
        ? { scenario: true as const }
        : {}),
      eventRoom: access.eventRoom
        ? eventRoomTokenPolicy(access.eventRoom)
        : undefined,
      sessionId: crypto.randomUUID(),
      meetingId,
      ownerId: access.user.id,
      billingWorkspaceId,
      mode: command.mode,
      ...(webSearch ? { webSearch: true } : {}),
      expiresAt: Date.now() + 120000,
    };
    const object = env.MEET_LIVE.get(
      env.MEET_LIVE.idFromName(claims.sessionId)
    );
    const registry = env.MEET_LIVE.get(
      env.MEET_LIVE.idFromName(`owner:${claims.ownerId}`)
    );
    try {
      const initialized = await object.fetch(
        'https://live.internal/initialize',
        {
          method: 'POST',
          body: JSON.stringify({
            claims,
            ...(workspaceKey ? { workspaceKey } : {}),
            voice: command.voice,
            // The room's meeting language wins; otherwise the caller's
            // UI locale sets the default.
            language: resolveMeetAssistantLanguage(
              currentChoice?.language,
              requestLocale(request)
            ),
            identity: {
              workspaceId: access.meeting.ws_id,
              isHost: access.isHost,
              displayName: access.displayName,
            },
            timezone: command.timezone,
            scenarioInstructions: undefined,
            sharedContext: '',
          }),
        }
      );
      await requireLiveResponse(
        initialized,
        503,
        'Assistant session unavailable'
      );
      await callRoomService(access, {
        action: 'mira.private.register',
        sessionId: claims.sessionId,
      });
      const confirmedConsent = await requirePrivateMiraChoice(access);
      if (confirmedConsent.revision !== consent!.revision)
        throw new MeetCallAccessError(403, 'Private Mira choice changed');
      const registered = await registry.fetch(
        'https://live.internal/registry/register',
        {
          method: 'POST',
          body: JSON.stringify({
            ...claims,
            workspaceId: access.meeting.ws_id,
          }),
        }
      );
      if (!registered.ok)
        throw new MeetCallAccessError(
          409,
          'Stop an existing assistant or wait for privacy settings to update'
        );
      const ready = await object.fetch('https://live.internal/control', {
        method: 'POST',
        body: JSON.stringify({
          ownerId: claims.ownerId,
          meetingId,
          action: 'resume',
        }),
      });
      await requireLiveResponse(ready, 409, 'Assistant start cancelled');
    } catch (error) {
      await object
        .fetch('https://live.internal/control', {
          method: 'POST',
          body: JSON.stringify({
            ownerId: claims.ownerId,
            meetingId,
            action: 'stop',
          }),
        })
        .catch(() => undefined);
      await callRoomService(access, {
        action: 'mira.private.ended',
        sessionId: claims.sessionId,
      }).catch(() => undefined);
      await Promise.allSettled([
        registry.fetch('https://live.internal/registry/remove', {
          method: 'POST',
          body: JSON.stringify(claims),
        }),
      ]);
      // Initialization arms a durable alarm. If this immediate stop fails,
      // that alarm closes the unconnected session and retries both cleanups.
      throw error;
    }
    return {
      sessionId: claims.sessionId,
      ownerId: claims.ownerId,
      mode: claims.mode,
      token: signLiveSession(claims, env.MEET_REALTIME_TOKEN_SECRET),
    };
  };
  return roomRoute(request, meetingId, run, { aiRefusals: true });
}
