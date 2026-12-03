import { workspaceOptInErrorCode } from './refusals';
import 'server-only';
import { MIRA_ROOM_CONSENT_REQUIRED } from '@tuturuuu/realtime/meet';
import { MeetCallAccessError } from '../../call/lib/call-access';
import {
  callRoomService,
  type MeetCallRouteAccess,
} from '../../call/server/room-service';
import {
  passesMeetAiOperatorControls,
  meetAiGateEnv,
} from '../../meeting-ai/server/workspace-gate';
import { readWorkspaceMeetSettings } from '../../workspace-settings/server';
import { meetAiBillingWorkspaceId } from './mira-billing';
import {
  requireMiraAccountConfirmation,
  usesMiraAccountConfirmation,
} from './account-confirmation';
import { readMiraDemoAuthority } from './demo-authority';
import {
  readStoredMeetAiWorkspaceAcceptance,
  readStoredMeetAiWorkspaceOptIn,
} from './workspace-acceptance';

type MiraEnv = {
  MEET_AI_DISABLED?: string;
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
  AI_PROVIDER_BROKER?: unknown;
};

/**
 * Room Mira (room chat @mira) authority for the requester. Same account rule
 * and workspace gate as Private Mira, but room content always needs the
 * meeting workspace's stored 18+ attestation; there is no Personal-workspace
 * exception because other participants are present. Bill the hosting workspace.
 */
export async function requireRoomMiraAuthority(access: MeetCallRouteAccess) {
  if (access.guest) throw new MeetCallAccessError(401, 'Sign in to join');
  const env = (await meetAiGateEnv()) as MiraEnv | undefined;
  const workspaceId = access.meeting.ws_id;
  const authority = await readMiraDemoAuthority({
    accountId: access.user.id,
    workspaceId,
    meetingId: access.meeting.id,
    workspaceMember: access.canReadWorkspace,
    admitted: true,
    disabledBinding: env?.MEET_AI_DISABLED,
  });
  if (!authority.allowed)
    throw new MeetCallAccessError(
      403,
      'Room Mira is unavailable',
      authority.reason === 'disabled' ||
        authority.reason === 'workspace_disabled'
        ? 'MIRA_DEPLOYMENT_DISABLED'
        : authority.reason === 'workspace'
          ? workspaceOptInErrorCode(
              'optIn' in authority ? authority.optIn : undefined
            )
          : authority.reason === 'plan'
            ? 'MIRA_PLAN_REQUIRED'
            : 'MIRA_ACCOUNT_UNAVAILABLE'
    );
  await requireRoomMiraEnabled(workspaceId);
  if (!env?.GOOGLE_GENERATIVE_AI_API_KEY && !env?.AI_PROVIDER_BROKER)
    throw new MeetCallAccessError(
      503,
      'Room Mira provider is unavailable',
      'provider_not_configured'
    );
  return {
    payer: authority.payer,
    billingWorkspaceId: meetAiBillingWorkspaceId(access.meeting),
    apiKey: env?.GOOGLE_GENERATIVE_AI_API_KEY,
  };
}

async function readRoomMiraEnabled(workspaceId: string) {
  return (await readWorkspaceMeetSettings(workspaceId)).roomMiraEnabled;
}

function roomMiraDisabled() {
  return new MeetCallAccessError(
    403,
    'Room Mira is off in Meeting defaults',
    'room_mira_disabled'
  );
}

async function requireRoomMiraEnabled(workspaceId: string) {
  const enabled = await readRoomMiraEnabled(workspaceId).catch(() => undefined);
  if (enabled === undefined)
    throw new MeetCallAccessError(
      503,
      'Meeting defaults are unavailable',
      'temporary_error_retry'
    );
  if (!enabled) throw roomMiraDisabled();
}

/**
 * Throws unless a host acceptance with chat is current and the requester's
 * own choice is on. Other participants' choices only limit which content
 * the room releases for the request.
 */
export async function requireRoomMiraFence(access: MeetCallRouteAccess) {
  if (usesMiraAccountConfirmation())
    await requireMiraAccountConfirmation(access);
  const read = await callRoomService<{ ready?: boolean }>(access, {
    action: 'mira.room.read',
  });
  if (read.ready !== true)
    throw new MeetCallAccessError(
      409,
      MIRA_ROOM_CONSENT_REQUIRED,
      'MIRA_ROOM_CONSENT_REQUIRED'
    );
}

/**
 * Whether room Mira could run in this meeting at all, independent of the
 * viewer's own plan: deployment on, workspace gate open, workspace attested,
 * room Mira left on in the workspace's Meet settings and a provider
 * configured. Participants are asked to choose only then. Any failed lookup
 * reads as unavailable.
 */
export async function readRoomMiraAvailability(
  access: MeetCallRouteAccess,
  options?: { refuseDisabled: true }
) {
  const availability = await roomMiraAvailability(access).catch(
    () => 'unavailable' as const
  );
  if (options?.refuseDisabled && availability === 'toggle-off')
    throw roomMiraDisabled();
  return availability === 'available';
}

async function roomMiraAvailability(access: MeetCallRouteAccess) {
  const env = (await meetAiGateEnv()) as MiraEnv | undefined;
  const workspaceId = access.meeting.ws_id;
  if (
    (env?.MEET_AI_DISABLED !== 'false' && env?.MEET_AI_DISABLED !== '0') ||
    (!env.GOOGLE_GENERATIVE_AI_API_KEY && !env.AI_PROVIDER_BROKER) ||
    !passesMeetAiOperatorControls(workspaceId, env)
  )
    return 'unavailable';
  if (!(await readRoomMiraEnabled(workspaceId))) return 'toggle-off';
  return (await readStoredMeetAiWorkspaceAcceptance(workspaceId)) === 'accepted'
    ? 'available'
    : 'unavailable';
}

/** Eligibility for a host-funded attendee turn uses the room's settings. */
export async function requireMiraAttendeeAuthority(
  access: MeetCallRouteAccess
) {
  const env = (await meetAiGateEnv()) as
    | (MiraEnv & {
        MEET_MIRA_ATTENDEE_ENABLED?: string;
      })
    | undefined;
  const workspaceId = access.meeting.ws_id;
  if (
    env?.MEET_MIRA_ATTENDEE_ENABLED !== 'true' ||
    (env.MEET_AI_DISABLED !== 'false' && env.MEET_AI_DISABLED !== '0') ||
    !passesMeetAiOperatorControls(workspaceId, env)
  )
    throw new MeetCallAccessError(
      403,
      'Mira attendee is unavailable',
      'MIRA_DEPLOYMENT_DISABLED'
    );
  await requireRoomMiraEnabled(workspaceId);
  const optIn = await readStoredMeetAiWorkspaceOptIn(workspaceId);
  if (optIn !== 'accepted')
    throw new MeetCallAccessError(
      optIn === 'unreadable' ? 503 : 403,
      'Room Mira is unavailable',
      workspaceOptInErrorCode(optIn)
    );
  if (!env.GOOGLE_GENERATIVE_AI_API_KEY && !env.AI_PROVIDER_BROKER)
    throw new MeetCallAccessError(
      503,
      'Room Mira provider is unavailable',
      'provider_not_configured'
    );
  return env.GOOGLE_GENERATIVE_AI_API_KEY;
}
