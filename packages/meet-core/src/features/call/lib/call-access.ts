import { hasParleyAccess } from '@tuturuuu/meet-core/parley-access';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import {
  getScenarioSessionMode,
  type ScenarioSessionMode,
} from '../../../scenario/session';
import 'server-only';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { haveTuturuuuDefaultTrust } from '@tuturuuu/utils/email/tuturuuu-trust';
import { canVerifiedAccountHostMeeting } from '@tuturuuu/utils/meet-hosting';
import { checkMeetQaEntitlement } from '@tuturuuu/utils/meet-qa-entitlement';
import {
  eventRoomAccess,
  eventRoomEnabled,
  eventRoomRefusal,
} from '@tuturuuu/utils/meet-event-room-contract';
import { readMeetEventRoomForCall } from '@tuturuuu/utils/meet-event-rooms-server';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { z } from 'zod';

export class MeetCallAccessError extends Error {
  retryWithNewRequestId?: true;
  aiBillingSettled?: true;
  meetAiPayerWorkspaceId?: string;
  meetAiProviderTemporary?: true;
  constructor(
    public status: number,
    message: string,
    public code?: string,
    /** Whole seconds, at least 1, sent as `retryAfterSeconds` and `Retry-After`. */
    public retryAfterSeconds?: number
  ) {
    super(message);
  }
}

type MeetCallMeetingRow = {
  id: string;
  name: string;
  creator_id: string;
  ws_id: string;
  workspaces: { personal: boolean } | null;
};

/**
 * Lookups a caller has already started for the same meeting. They replace the
 * identical reads below; every access decision still runs here, in order.
 */
export type MeetCallAccessSources = {
  meeting?: () => PromiseLike<{
    data: MeetCallMeetingRow | null;
    error: unknown;
  }>;
  isParleySession?: (required: boolean) => Promise<boolean>;
  scenarioSessionMode?: () => Promise<ScenarioSessionMode | null>;
};

/** Invite possession permits this call only, never workspace or archive access. */
export async function getMeetCallAccess(
  meetingId: string,
  fallbackName: string,
  sources?: MeetCallAccessSources
) {
  const user = await getSatelliteAppSessionUser(MEETING_APP);
  return getMeetCallAccessForUser(meetingId, fallbackName, user, sources);
}
/** Actor injection lets the platform authenticate mobile Bearer sessions once. */
export async function getMeetCallAccessForUser(
  meetingId: string,
  fallbackName: string,
  user: Awaited<ReturnType<typeof getSatelliteAppSessionUser>>,
  sources: MeetCallAccessSources = {}
) {
  if (!z.uuid().safeParse(meetingId).success)
    throw new MeetCallAccessError(404, 'Meeting not found');
  if (!user?.id) throw new MeetCallAccessError(401, 'Sign in to join');
  if (
    MEETING_APP === 'parley' &&
    !(await Promise.resolve()
      .then(() => hasParleyAccess(user.id))
      .catch(() => {
        throw new MeetCallAccessError(503, 'Scenario access unavailable');
      }))
  )
    throw new MeetCallAccessError(
      403,
      'Parley access required',
      'MEET_PARLEY_ACCESS_REQUIRED'
    );
  const db = await createAdminClient({ noCookie: true });
  const { data: meeting, error } = sources.meeting
    ? await sources.meeting()
    : await db
        .from('workspace_meetings')
        .select('id, name, creator_id, ws_id, workspaces(personal)')
        .eq('id', meetingId)
        .maybeSingle();
  if (error) throw new MeetCallAccessError(500, 'Meeting lookup failed');
  if (!meeting?.creator_id)
    throw new MeetCallAccessError(404, 'Meeting not found');
  const eventRoom = await readMeetEventRoomForCall(meetingId);
  let isHost: boolean;
  let canReadWorkspace: boolean;
  let admission: 'open' | 'lobby';
  let trustedJoin = false;
  let scenarioRoom = false;
  let scenarioSessionMode: ScenarioSessionMode | null = null;
  const readScenarioSessionMode =
    async (): Promise<ScenarioSessionMode | null> =>
      sources.scenarioSessionMode
        ? await sources.scenarioSessionMode().catch(() => {
            throw new MeetCallAccessError(503, 'Scenario access unavailable');
          })
        : sources.isParleySession
          ? (await sources
              .isParleySession(MEETING_APP === 'parley')
              .catch(() => {
                throw new MeetCallAccessError(
                  503,
                  'Scenario access unavailable'
                );
              }))
            ? 'dedicated'
            : null
          : await getScenarioSessionMode(meeting.id).catch(() => {
              throw new MeetCallAccessError(503, 'Scenario access unavailable');
            });
  if (eventRoom) {
    if (MEETING_APP !== 'meet' || eventRoom.ws_id !== meeting.ws_id)
      throw new MeetCallAccessError(404, 'Meeting not found');
    const refusal = eventRoomRefusal(
      eventRoom,
      meetingId,
      eventRoomEnabled(process.env.MEET_EVENT_ROOMS_ENABLED)
    );
    if (refusal)
      throw new MeetCallAccessError(
        refusal === 'feature_disabled' ? 503 : 410,
        'Event room unavailable',
        refusal
      );
    const access = eventRoomAccess(eventRoom, user.id);
    if (access === 'access_denied' || access === 'sign_in_required')
      throw new MeetCallAccessError(
        403,
        'Event room access denied',
        'access_denied'
      );
    // Event rooms and dedicated scenario sessions are mutually exclusive.
    if ((await readScenarioSessionMode()) === 'dedicated')
      throw new MeetCallAccessError(
        409,
        'Scenario sessions are unavailable in event rooms',
        'MEET_EVENT_ROOM_SCENARIO_CONFLICT'
      );
    isHost = access === 'host';
    canReadWorkspace = false;
    admission =
      access === 'participant' && eventRoom.waiting_room ? 'lobby' : 'open';
  } else {
    scenarioSessionMode = await readScenarioSessionMode();
    const parleySession = scenarioSessionMode === 'dedicated';
    scenarioRoom = parleySession;
    if (MEETING_APP === 'parley' && !parleySession)
      throw new MeetCallAccessError(404, 'Scenario session not found');
    if (parleySession && MEETING_APP !== 'parley') {
      const allowed = await Promise.resolve()
        .then(() => hasParleyAccess(user.id))
        .catch(() => {
          throw new MeetCallAccessError(503, 'Scenario access unavailable');
        });
      if (!allowed)
        throw new MeetCallAccessError(
          403,
          'Scenario access required',
          'MEET_PARLEY_ACCESS_REQUIRED'
        );
    }
    if (!parleySession) {
      const entitlement = await checkMeetQaEntitlement(meeting.id, db);
      if (entitlement === 'unavailable')
        throw new MeetCallAccessError(503, 'Meeting entitlement unavailable');
      if (entitlement === 'denied')
        throw new MeetCallAccessError(
          403,
          'Meeting access has expired',
          'MEET_ACCESS_EXPIRED'
        );
    }
    const membership = await verifyWorkspaceMembershipType({
      supabase: db,
      userId: user.id,
      wsId: meeting.ws_id,
      requiredType: 'ANY',
    });
    if (membership.error === 'membership_lookup_failed')
      throw new MeetCallAccessError(500, 'Membership lookup failed');
    const creator = meeting.creator_id === user.id;
    if (creator && (!membership.ok || membership.membershipType !== 'MEMBER'))
      throw new MeetCallAccessError(
        403,
        'Workspace access denied',
        'MEET_WORKSPACE_DENIED'
      );
    if (!membership.ok) {
      const { data: identity, error: identityError } =
        await db.auth.admin.getUserById(meeting.creator_id);
      if (identityError)
        throw new MeetCallAccessError(500, 'Meeting host lookup failed');
      const canHost = parleySession
        ? await Promise.resolve()
            .then(() => hasParleyAccess(meeting.creator_id))
            .catch(() => {
              throw new MeetCallAccessError(503, 'Scenario access unavailable');
            })
        : await canVerifiedAccountHostMeeting(
            meeting.creator_id,
            identity.user
          ).catch(() => {
            throw new MeetCallAccessError(
              503,
              'Meeting host entitlement unavailable'
            );
          });
      if (!canHost)
        throw new MeetCallAccessError(
          403,
          'Guest access is unavailable',
          'MEET_HOST_CANNOT_HOST'
        );
      // Verified @tuturuuu.com accounts skip each other's lobby but stay
      // outside the workspace: admission remains 'lobby', which keeps member
      // identity (account ids, external label, rename) withheld. Both sides
      // come from Auth, never from the session's profile; a failed lookup
      // keeps the lobby.
      if (!parleySession && identity.user) {
        const { data: joiner, error: joinerError } =
          await db.auth.admin.getUserById(user.id);
        trustedJoin =
          !joinerError && haveTuturuuuDefaultTrust(joiner?.user, identity.user);
      }
    }
    isHost = creator;
    canReadWorkspace = membership.ok && membership.membershipType === 'MEMBER';
    admission = membership.ok ? 'open' : 'lobby';
  }
  const { data: profile, error: profileError } = await Promise.resolve(
    db
      .from('users')
      .select('display_name, avatar_url, user_private_details(full_name)')
      .eq('id', user.id)
      .maybeSingle()
  ).catch(() => ({ data: null, error: { code: 'PROFILE_LOOKUP_REJECTED' } }));
  if (profileError)
    console.warn(
      'Meet participant profile lookup failed; using account identity',
      {
        code: profileError.code,
      }
    );
  const savedDisplayName =
    typeof profile?.display_name === 'string'
      ? profile.display_name.trim()
      : '';
  const displayName = [
    savedDisplayName,
    profile?.user_private_details?.full_name,
    user.user_metadata?.display_name,
    user.user_metadata?.full_name,
  ].find(
    (value): value is string => typeof value === 'string' && !!value.trim()
  );
  return {
    user,
    meeting,
    isHost,
    displayName: (displayName || user.email || fallbackName)
      .trim()
      .slice(0, 120),
    avatarUrl: [
      profile?.avatar_url,
      user.user_metadata?.avatar_url,
      user.user_metadata?.picture,
    ].find(
      (value): value is string =>
        typeof value === 'string' &&
        value.startsWith('https://') &&
        value.length <= 2048
    ),
    needsDisplayName: !savedDisplayName && !profileError,
    suggestedDisplayName: displayName?.trim() ?? '',
    admission,
    canReadWorkspace,
    scenarioRoom,
    scenarioSessionMode,
    ...(trustedJoin ? { trustedJoin: true as const } : {}),
    ...(eventRoom ? { eventRoom } : {}),
    workspaceSlug: toWorkspaceSlug(meeting.ws_id, {
      personal: !!meeting.workspaces?.personal,
    }),
  };
}
