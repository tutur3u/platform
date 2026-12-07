import {
  canDescribeMeetAiRefusal,
  meetAiRefusal,
} from '../../live-assistant/server/refusals';
import { hasParleyAccess } from '@tuturuuu/meet-core/parley-access';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { getScenarioSessionMode } from '../../../scenario/session';
import { meetingAiGenerationFailureCode } from '../request-failure';
import { logMeetAiError } from './error-log';
import { canReadSharedMeetingNotes } from './room-access';
import { readMeetTranscriptionAvailability } from './transcription-availability';
import 'server-only';
import { MeetAiGenerationError } from '@tuturuuu/ai/meetings/failure';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  resolveWorkspaceIdForPrincipal,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { z } from 'zod';

export class MeetAiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    /** Sent as `Retry-After` (seconds) on 429 and 503 refusals. */
    public retryAfterSeconds?: number,
    public viewer?: {
      userId: string;
      workspaceId: string;
      meetingId: string;
      isHost: boolean;
      payerWorkspaceId?: string;
    },
    public refusalCode?: string,
    public providerTemporary?: true
  ) {
    super(message);
  }
}
export type MeetAiParams = {
  params: Promise<{ wsId: string; meetingId: string }>;
};

export async function meetAiAccess(
  request: Request,
  params: MeetAiParams,
  mutation: boolean | 'finish' = false
) {
  if (
    mutation &&
    request.headers.get('origin') !== new URL(request.url).origin
  ) {
    throw new MeetAiError(403, 'Invalid origin');
  }
  const user = await getSatelliteAppSessionUser(MEETING_APP);
  if (!user) throw new MeetAiError(401, 'Unauthorized');
  if (
    MEETING_APP === 'parley' &&
    !(await hasParleyAccess(user.id).catch(() => {
      throw new MeetAiError(503, 'Scenario access unavailable');
    }))
  )
    throw new MeetAiError(403, 'Parley access required');
  const { wsId: rawWsId, meetingId } = await params.params;
  if (!z.uuid().safeParse(meetingId).success)
    throw new MeetAiError(400, 'Invalid meeting');
  // The satellite principal has already been verified against the signed app
  // session. Every admin lookup below is scoped to that explicit principal.
  const db = await createAdminClient();
  let wsId: string;
  try {
    wsId = await resolveWorkspaceIdForPrincipal({
      authorizationClient: db,
      principal: { id: user.id, email: user.email ?? null },
      wsId: rawWsId,
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    throw new MeetAiError(
      name === 'WorkspaceAuthError'
        ? 403
        : name === 'WorkspaceNotFoundError'
          ? 404
          : 500,
      'Workspace resolution failed'
    );
  }
  const membership = await verifyWorkspaceMembershipType({
    supabase: db,
    userId: user.id,
    wsId,
  });
  if (membership.error === 'membership_lookup_failed')
    throw new MeetAiError(500, 'Workspace access lookup failed');
  const { data: meeting, error } = await db
    .from('workspace_meetings')
    .select('id, creator_id, time, ws_id')
    .eq('id', meetingId)
    .eq('ws_id', wsId)
    .maybeSingle();
  if (error) throw new MeetAiError(500, 'Meeting lookup failed');
  if (!meeting) throw new MeetAiError(404, 'Meeting not found');
  // Postgres accepts alternate UUID spellings in the lookup. AI policy and all
  // downstream callers use only the canonical identity stored on the meeting.
  wsId = meeting.ws_id;
  const canonicalMeetingId = meeting.id;
  const scenarioMode = await getScenarioSessionMode(canonicalMeetingId).catch(
    () => {
      throw new MeetAiError(503, 'Scenario access unavailable');
    }
  );
  const parleySession = scenarioMode === 'dedicated';
  if (MEETING_APP === 'parley' && !parleySession)
    throw new MeetAiError(404, 'Scenario session not found');
  if (parleySession && MEETING_APP !== 'parley') {
    const allowed = await hasParleyAccess(user.id).catch(() => {
      throw new MeetAiError(503, 'Scenario access unavailable');
    });
    if (!allowed) throw new MeetAiError(403, 'Scenario access required');
  }
  const canManage = meeting.creator_id === user.id;
  if (parleySession && !canManage)
    throw new MeetAiError(
      403,
      'Only the scenario facilitator can access scenario notes'
    );
  if (canManage && !membership.ok)
    throw new MeetAiError(403, 'Workspace access denied');
  if (mutation && !canManage)
    throw new MeetAiError(
      403,
      'Only the meeting host can manage transcription'
    );
  // Workspace terms status is disclosed only to the authorized host, so
  // this runs after scenario, membership and host checks.
  const checkAvailability = async () => {
    const availability = await readMeetTranscriptionAvailability(wsId);
    if (!availability.available)
      throw new MeetAiError(
        403,
        'Meet AI is temporarily unavailable',
        'MEET_AI_WORKSPACE_NOT_ENABLED',
        undefined,
        {
          userId: user.id,
          workspaceId: wsId,
          meetingId: canonicalMeetingId,
          isHost: canManage,
        },
        availability.code
      );
  };
  if (mutation === true) await checkAvailability();
  if (!mutation && !canManage) {
    let allowed = false;
    try {
      allowed = await canReadSharedMeetingNotes({
        meetingId: canonicalMeetingId,
        wsId,
        userId: user.id,
        scenarioSessionMode: scenarioMode,
      });
    } catch {
      throw new MeetAiError(503, 'Meeting sharing settings are unavailable');
    }
    if (!allowed)
      throw new MeetAiError(
        403,
        'The host has not shared meeting notes with you'
      );
  }
  return {
    db,
    meetingId: canonicalMeetingId,
    wsId,
    user,
    canManage,
    meetingStartedAt: meeting.time,
    checkAvailability,
    scenarioMode,
  };
}

export async function meetAiResponse(work: () => Promise<unknown>) {
  try {
    return Response.json(await work(), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    const classified =
      error instanceof MeetAiError || error instanceof MeetAiGenerationError;
    if (!classified) logMeetAiError('Meeting AI request failed', error);
    const code =
      error instanceof MeetAiError
        ? error.code
        : error instanceof MeetAiGenerationError
          ? meetingAiGenerationFailureCode(error.reason)
          : undefined;
    const refusal =
      !(error instanceof MeetAiError && error.status === 400) &&
      canDescribeMeetAiRefusal(code)
        ? await meetAiRefusal({
            status: classified ? error.status : 500,
            code:
              error instanceof MeetAiError ? (error.refusalCode ?? code) : code,
            viewer: error instanceof MeetAiError ? error.viewer : undefined,
            providerTemporary:
              error instanceof MeetAiError
                ? error.providerTemporary
                : undefined,
          })
        : undefined;
    return Response.json(
      {
        code: code ?? refusal?.code ?? 'invalid_request',
        ...(refusal ? { refusal } : {}),
        error: classified ? error.message : 'Meeting AI request failed',
      },
      {
        status: classified ? error.status : 500,
        headers: {
          'Cache-Control': 'no-store',
          ...(error instanceof MeetAiError &&
          error.retryAfterSeconds !== undefined
            ? { 'Retry-After': String(error.retryAfterSeconds) }
            : {}),
        },
      }
    );
  }
}
