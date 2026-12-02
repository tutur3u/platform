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

const envConfigSchema = z.object({
  MEET_AI_DISABLED: z.enum(['false', '0']),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1).optional(),
});

const roomAuthSchema = z.object({
  ok: z.literal(true),
  admitted: z.boolean(),
});

export function requireSignedInAccess(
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

export type ActivityMiraGate = {
  access: SignedInMeetCallAccess;
  userId: string;
  environmentKey?: string;
  /** Re-checks the room and the Private Mira choice before and after a call. */
  checkConsent: () => Promise<void>;
};

/**
 * Private Mira for live-activity managers, fail closed at every step:
 * 1. Signed-in host or workspace co-host only (guests are rejected 401).
 * 2. Cloudflare configuration and runtime stop controls.
 * 3. Room DO authorization before consent and again before and after
 *    generation. Analysis uses its own current-presence and capability check.
 * 4. Private Mira consent + 18+ adult-only workspace attestation and
 *    paid/staff entitlement via `readMiraDemoAuthority`.
 * The caller bills the meeting's credit source through `generateMeetJson`.
 */
export async function runActivityMira<T>(
  access: SignedInMeetCallAccess,
  run: (gate: ActivityMiraGate) => Promise<T>,
  authorizeAction:
    | 'activities.authorize'
    | 'activities.assessment.analysis.authorize' = 'activities.authorize'
): Promise<T> {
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
      { action: authorizeAction },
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

  return run({
    access,
    userId,
    environmentKey: config.data.GOOGLE_GENERATIVE_AI_API_KEY,
    checkConsent,
  });
}
