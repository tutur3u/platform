import { generateMeetJson } from '../meet-json-generation';
import 'server-only';

import { getCloudflareContext } from '@opennextjs/cloudflare';
import { passesMeetAiOperatorControls } from '@tuturuuu/realtime/meet';
import { z } from 'zod';
import { readMiraDemoAuthority } from '../../../live-assistant/server/demo-authority';
import { requirePrivateMiraChoice } from '../../../live-assistant/server/private-consent';
import { MeetCallAccessError } from '../../lib/call-access';
import {
  callRoomService,
  type MeetCallRouteAccess,
  type SignedInMeetCallAccess,
} from '../room-service';
import { canDraftMiraActivity } from './mira-activity-draft-permission';
import {
  buildMiraActivityPrompt,
  type MiraActivityDraftResult,
  miraActivityDraftRequestSchema,
  parseMiraActivityDraftOutput,
} from './mira-activity-draft-schema';

export {
  MIRA_ACTIVITY_DIFFICULTIES,
  MIRA_ACTIVITY_KINDS,
  type MiraActivityDifficulty,
  type MiraActivityDraftRequest,
  type MiraActivityDraftResult,
  type MiraActivityKind,
  miraActivityDraftRequestSchema,
} from './mira-activity-draft-schema';

const envConfigSchema = z.object({
  MEET_AI_DISABLED: z.enum(['false', '0']),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1).optional(),
});

const roomAuthSchema = z.object({
  ok: z.literal(true),
  admitted: z.boolean(),
});

function requireSignedInAccess(
  access: MeetCallRouteAccess
): SignedInMeetCallAccess {
  if (('guest' in access && access.guest) || !access.user?.id) {
    throw new MeetCallAccessError(
      401,
      'Sign in to use Mira',
      'MIRA_AUTH_REQUIRED'
    );
  }
  return access;
}

function unavailableError(reason?: string): MeetCallAccessError {
  if (reason === 'workspace') {
    return new MeetCallAccessError(
      403,
      'Mira draft is unavailable',
      'MIRA_WORKSPACE_UNAVAILABLE'
    );
  }
  return new MeetCallAccessError(
    403,
    'Mira draft is unavailable',
    'MIRA_DRAFT_UNAVAILABLE'
  );
}

/**
 * Generates a structured live-activity draft using Private Mira under strict
 * fail-closed boundaries:
 * 1. Signed-in host or workspace co-host only (guests always rejected 401).
 * 2. Strict Zod validation on prompt length, item count, and activity kind.
 * 3. Cloudflare configuration and runtime stop controls.
 * 4. Room DO authorization (`activities.authorize`: live meeting, admitted or
 *    approved caller, `canMeetRealtimeRunActivities`) before consent and again
 *    before/after generation.
 * 5. Private Mira consent + 18+ adult-only workspace attestation & paid/staff
 *    entitlement via `readMiraDemoAuthority` with room-verified `admitted`.
 * 6. Bill the meeting's authorized credit source.
 * 7. Strict Zod validation of model JSON output before returning.
 */
export async function draftMeetLiveActivity(
  rawAccess: MeetCallRouteAccess,
  rawInput: unknown
): Promise<MiraActivityDraftResult> {
  const access = requireSignedInAccess(rawAccess);
  const input = miraActivityDraftRequestSchema.parse(rawInput);

  if (!(await canDraftMiraActivity(access))) {
    throw unavailableError();
  }

  const cloudflare = await getCloudflareContext({ async: true }).catch(
    () => null
  );
  const config = envConfigSchema.safeParse(cloudflare?.env);
  if (
    !config.success ||
    !passesMeetAiOperatorControls(access.meeting.ws_id, cloudflare?.env)
  ) {
    throw unavailableError();
  }
  const authorizeRoom = async () => {
    const raw = await callRoomService(
      access,
      { action: 'activities.authorize' },
      access.isHost ? undefined : { coHost: true }
    );
    const parsed = roomAuthSchema.safeParse(raw);
    if (!parsed.success) {
      throw unavailableError();
    }
    return parsed.data;
  };

  const roomAuth = await authorizeRoom();
  const userId = access.user.id;
  const authority = await readMiraDemoAuthority({
    accountId: userId,
    workspaceId: access.meeting.ws_id,
    meetingId: access.meeting.id,
    workspaceMember: access.canReadWorkspace,
    admitted: roomAuth.admitted,
    disabledBinding: config.data.MEET_AI_DISABLED,
  });
  if (!authority.allowed) {
    throw unavailableError(authority.reason);
  }

  const consent = await requirePrivateMiraChoice(access, { initialize: true });
  const checkConsent = async () => {
    await authorizeRoom();
    const current = await requirePrivateMiraChoice(access);
    if (current.revision !== consent.revision) {
      throw new MeetCallAccessError(
        403,
        'Private Mira choice changed',
        'MIRA_CONSENT_REQUIRED'
      );
    }
  };

  const prompt = buildMiraActivityPrompt(input);
  const { result: answer } = await generateMeetJson(
    { meeting: access.meeting, userId },
    {
      prompt,
      title: 'Live activity drafting',
      task: 'chat',
      outputBudget: 4096,
      environmentKey: config.data.GOOGLE_GENERATIVE_AI_API_KEY,

      checkConsent,
    }
  );
  await checkConsent();
  return parseMiraActivityDraftOutput(input.kind, answer.text, input.count);
}
