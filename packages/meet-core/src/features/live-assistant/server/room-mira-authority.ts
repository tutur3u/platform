import 'server-only';
import { MIRA_ROOM_CONSENT_REQUIRED } from '@tuturuuu/realtime/meet';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { MeetCallAccessError } from '../../call/lib/call-access';
import {
  callRoomService,
  type MeetCallRouteAccess,
  type SignedInMeetCallAccess,
} from '../../call/server/room-service';
import {
  isMeetAiEnabledForWorkspace,
  meetAiGateEnv,
} from '../../meeting-ai/server/workspace-gate';
import { readWorkspaceMeetSettings } from '../../workspace-settings/server';
import { miraBillingWorkspaceId } from '../mira-entitlement';
import { hasMiraAdultAttestation } from '../participant-consent';
import {
  requireMiraAccountConfirmation,
  usesMiraAccountConfirmation,
} from './account-confirmation';
import { readMiraDemoAuthority } from './demo-authority';
import { readMiraAdultAttestation } from './mira-attestation';

type MiraEnv = {
  MEET_AI_DISABLED?: string;
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
};

async function attested(workspaceId: string) {
  const db = await createAdminClient({ noCookie: true });
  const [workspace, attestation] = await Promise.all([
    db
      .from('workspaces')
      .select('creator_id, deleted')
      .eq('id', workspaceId)
      .maybeSingle(),
    readMiraAdultAttestation(workspaceId),
  ]);
  if (workspace.error) throw new Error('Mira workspace owner lookup failed');
  return (
    workspace.data?.deleted !== true &&
    hasMiraAdultAttestation({
      workspaceId,
      workspaceOwnerId: workspace.data?.creator_id ?? null,
      attestation,
    })
  );
}

/**
 * Room Mira (room chat @mira) authority for the requester. Same account rule
 * and workspace gate as Private Mira, but room content always needs the
 * meeting workspace's stored 18+ attestation; there is no Personal-workspace
 * exception because other participants are present. Staff drain the root
 * workspace; paid accounts charge the meeting workspace.
 */
export async function requireRoomMiraAuthority(access: SignedInMeetCallAccess) {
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
      authority.reason === 'disabled'
        ? 'MIRA_DEPLOYMENT_DISABLED'
        : authority.reason === 'workspace'
          ? 'MIRA_WORKSPACE_UNAVAILABLE'
          : 'MIRA_ACCOUNT_UNAVAILABLE'
    );
  if (!(await workspaceAllowsRoomMira(workspaceId)))
    throw new MeetCallAccessError(
      403,
      'Room Mira is unavailable in this workspace',
      'MIRA_WORKSPACE_UNAVAILABLE'
    );
  if (!(await attested(workspaceId)))
    throw new MeetCallAccessError(
      403,
      'Room Mira needs the workspace 18+ setting',
      'MIRA_WORKSPACE_UNAVAILABLE'
    );
  if (!env?.GOOGLE_GENERATIVE_AI_API_KEY)
    throw new MeetCallAccessError(
      503,
      'Room Mira provider is unavailable',
      'MIRA_PROVIDER_UNAVAILABLE'
    );
  return {
    payer: authority.payer,
    billingWorkspaceId: miraBillingWorkspaceId(authority.payer, workspaceId),
    apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY,
  };
}

async function workspaceAllowsRoomMira(workspaceId: string) {
  try {
    return (
      (await readWorkspaceMeetSettings(workspaceId)).roomMiraEnabled === true
    );
  } catch {
    return false;
  }
}

/**
 * Throws unless a host acceptance with chat is current and the requester's
 * own choice is on. Other participants' choices only limit which content
 * the room releases for the request.
 */
export async function requireRoomMiraFence(access: SignedInMeetCallAccess) {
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
export async function readRoomMiraAvailability(access: MeetCallRouteAccess) {
  try {
    const env = (await meetAiGateEnv()) as MiraEnv | undefined;
    const workspaceId = access.meeting.ws_id;
    return (
      (env?.MEET_AI_DISABLED === 'false' || env?.MEET_AI_DISABLED === '0') &&
      !!env.GOOGLE_GENERATIVE_AI_API_KEY &&
      isMeetAiEnabledForWorkspace(workspaceId, env) &&
      (await workspaceAllowsRoomMira(workspaceId)) &&
      (await attested(workspaceId))
    );
  } catch {
    return false;
  }
}
