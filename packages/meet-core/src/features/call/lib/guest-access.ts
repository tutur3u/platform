import 'server-only';
import {
  acceptsMeetGuestLobby,
  activeMeetEvent,
  isMeetHostAdmissionOnlyGuest,
} from '@tuturuuu/realtime/meet';
import { readMeetingRoomPolicy } from '@tuturuuu/meet-core/features/meeting-ai/server/room-access';
import { isParleySession } from '@tuturuuu/meet-core/parley/repository';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { canVerifiedAccountHostMeeting } from '@tuturuuu/utils/meet-hosting';
import { checkMeetQaEntitlement } from '@tuturuuu/utils/meet-qa-entitlement';
import type {
  GuestVerificationActiveOverride,
  GuestVerificationPolicy,
} from '@tuturuuu/utils/guest-verification-override';
import { meetEventClientIp } from '../server/guest-event-network';
import {
  meetGuestRecheckKey,
  withinMeetGuestRecheckWindow,
} from '../server/guest-recheck-window';
import { assessMeetGuestUnverifiedJoin } from '../server/guest-unverified-risk';
import {
  isMeetQaGuestSessionActive,
  resolveMeetGuestVerificationPolicy,
} from '../server/guest-verification-override';
import {
  type EventRoomRow,
  eventRoomEnabled,
  eventRoomRefusal,
} from '@tuturuuu/utils/meet-event-room-contract';
import { readMeetEventRoomForCall } from '@tuturuuu/utils/meet-event-rooms-server';
import { getMeetRealtimeTokenSecret } from './call-session';
import { assertMeetGuestAdmissionAllowed } from './guest-admission';
import { verifyMeetGuestSession } from './guest-session';

import {
  invalidateMeetGuestHostCache,
  readMeetGuestHost,
  type GuestMeeting,
} from '@tuturuuu/utils/meet-guest-host-cache';
export { invalidateMeetGuestHostCache } from '@tuturuuu/utils/meet-guest-host-cache';

/** Reads a caller has already started; each one replaces the identical lookup. */
export type MeetGuestJoinSources = {
  meeting?: () => PromiseLike<{ data: GuestMeeting | null; error: unknown }>;
  isParleySession?: () => Promise<boolean>;
  hostPolicy?: (
    meeting: GuestMeeting
  ) => ReturnType<typeof readMeetingRoomPolicy>;
  hostCanHost?: (meeting: GuestMeeting) => Promise<boolean>;
  turnstileConfigured?: () => boolean;
  verificationPolicy?: (
    meeting: GuestMeeting
  ) => Promise<GuestVerificationPolicy>;
  qaSessionActive?: (sessionId: string, meetingId: string) => Promise<boolean>;
};

export type MeetGuestJoinState =
  | {
      kind: 'available';
      meeting: GuestMeeting;
      eventExpiresAt?: number;
      eventRoom?: EventRoomRow;
      guestVerificationOverride?: GuestVerificationActiveOverride;
    }
  | { kind: 'unavailable' };

/** Production needs both keys; local development runs Turnstile in test mode. */
export function isMeetGuestTurnstileConfigured(
  env: Record<string, string | undefined> = process.env
) {
  if (env.NODE_ENV === 'development') return true;
  return Boolean(
    env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() &&
    env.TURNSTILE_SECRET_KEY?.trim()
  );
}

export function meetGuestTurnstileSiteKey(
  env: Record<string, string | undefined> = process.env
) {
  const key = env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  if (key) return key;
  // Cloudflare's documented always-pass test key, used only in development.
  return env.NODE_ENV === 'development' ? '1x00000000000000000000AA' : null;
}

async function defaultHostCanHost(meeting: GuestMeeting) {
  const admin = await createAdminClient({ noCookie: true });
  const { data, error } = await admin.auth.admin.getUserById(
    meeting.creator_id
  );
  if (error) return false;
  return canVerifiedAccountHostMeeting(meeting.creator_id, data.user);
}

/**
 * Anonymous guests may join only when every gate holds: this is Meet (never
 * Parley), the host's plan allows hosting, the host turned guest join on, the
 * meeting has not ended, and Turnstile is configured. Any failure keeps the
 * meeting closed to people without an account.
 */
export async function resolveMeetGuestJoin(
  meetingId: string,
  sources: MeetGuestJoinSources = {}
): Promise<MeetGuestJoinState> {
  try {
    if (MEETING_APP !== 'meet') return { kind: 'unavailable' };
    if (!(sources.turnstileConfigured ?? isMeetGuestTurnstileConfigured)())
      return { kind: 'unavailable' };
    const eventRoom = await readMeetEventRoomForCall(meetingId);
    if (
      eventRoom &&
      (eventRoomRefusal(
        eventRoom,
        meetingId,
        eventRoomEnabled(process.env.MEET_EVENT_ROOMS_ENABLED)
      ) ||
        eventRoom.access_mode !== 'link')
    )
      return { kind: 'unavailable' };
    const meeting = await readMeetGuestHost(meetingId, async () => {
      const parley = sources.isParleySession
        ? await sources.isParleySession()
        : await isParleySession(meetingId);
      if (parley) return null;
      const { data, error } = sources.meeting
        ? await sources.meeting()
        : await (
            await createAdminClient({ noCookie: true })
          )
            .from('workspace_meetings')
            .select('id, name, creator_id, ws_id')
            .eq('id', meetingId)
            .maybeSingle();
      if (error || !data?.creator_id || data.id !== meetingId) return null;
      if (
        !eventRoom &&
        !(await (sources.hostCanHost ?? defaultHostCanHost)(data))
      )
        return null;
      return {
        id: data.id,
        name: data.name,
        ws_id: data.ws_id,
        creator_id: data.creator_id,
      };
    });
    if (!meeting) return { kind: 'unavailable' };
    const policy = eventRoom
      ? { ended: false, settings: { allowAnonymousGuests: true } }
      : await (sources.hostPolicy
          ? sources.hostPolicy(meeting)
          : readMeetingRoomPolicy({
              meetingId,
              wsId: meeting.ws_id,
              userId: meeting.creator_id,
              isHost: true,
            }));
    const settings = policy.settings as
      | { allowAnonymousGuests?: boolean; eventModeExpiresAt?: number }
      | undefined;
    if (policy.ended || settings?.allowAnonymousGuests !== true) {
      invalidateMeetGuestHostCache(meetingId);
      return { kind: 'unavailable' };
    }
    // Recheck every admission, including positive host-cache hits.
    if ((await checkMeetQaEntitlement(meeting.id)) !== 'allowed')
      return { kind: 'unavailable' };
    const verificationPolicy = await (sources.verificationPolicy
      ? sources.verificationPolicy(meeting)
      : resolveMeetGuestVerificationPolicy({
          wsId: meeting.ws_id,
          meetingId: meeting.id,
        }));
    const activeOverride =
      !verificationPolicy.verificationRequired &&
      verificationPolicy.activeOverride
        ? verificationPolicy.activeOverride
        : undefined;
    const eventExpiresAt = activeMeetEvent(settings.eventModeExpiresAt);
    return {
      kind: 'available',
      meeting,
      ...(eventRoom ? { eventRoom } : {}),
      ...(eventExpiresAt ? { eventExpiresAt } : {}),
      ...(activeOverride ? { guestVerificationOverride: activeOverride } : {}),
    };
  } catch (error) {
    console.warn('Meet guest join check failed; keeping guests out', {
      kind: error instanceof Error ? error.name : 'unknown',
    });
    return { kind: 'unavailable' };
  }
}

export type MeetGuestCallAccess = {
  guest: true;
  turnstileVerified?: true;
  eventProof?: number;
  eventRoom?: EventRoomRow;
  eventExpiresAt?: number;
  guestVerificationOverride?: GuestVerificationActiveOverride;
  qaTest?: true;
  qaTag?: string;
  excludeAnalytics?: true;
  excludeBilling?: true;
  user: { id: string };
  meeting: GuestMeeting;
  isHost: false;
  displayName: string;
  avatarUrl: undefined;
  needsDisplayName: false;
  suggestedDisplayName: string;
  admission: 'lobby';
  canReadWorkspace: false;
  workspaceSlug: null;
};

/**
 * The call access for a signed guest cookie. The gates are checked again on
 * every page load and token refresh, so turning guest join off, ending the
 * meeting or a lapsed plan stops guests at their next token.
 */
export async function getMeetGuestCallAccess(
  meetingId: string,
  cookieValue: string | undefined | null,
  requestHeaders: Headers,
  sources: MeetGuestJoinSources = {}
): Promise<MeetGuestCallAccess | null> {
  const session = await verifyMeetGuestSession(
    cookieValue,
    meetingId,
    getMeetRealtimeTokenSecret()
  );
  if (!session) return null;
  if (session.qa) {
    const active = await (
      sources.qaSessionActive ?? isMeetQaGuestSessionActive
    )(session.qa.sessionId, meetingId);
    if (!active) return null;
  }
  const state = await resolveMeetGuestJoin(meetingId, sources);
  if (state.kind !== 'available') return null;
  const verificationDisabled = Boolean(state.guestVerificationOverride);
  // A session without any proof only ever waits for a host's individual
  // decision, in an event lobby too; a stale event proof is refused.
  if (
    !verificationDisabled &&
    !acceptsMeetGuestLobby(
      state.eventExpiresAt,
      session.eventProof,
      session.turnstileVerified
    )
  )
    return null;
  const hostAdmissionOnly = isMeetHostAdmissionOnlyGuest(
    session.eventProof,
    session.turnstileVerified
  );
  // Every event session, and an unverified session in any room, is checked
  // again on page loads, tokens and guest API calls: a hard block (browser,
  // network or reputation) that appeared after the session was signed ends
  // its access. One lookup set serves the session for a short window; an
  // event decision that was unavailable is asked for again.
  if (!verificationDisabled && (state.eventExpiresAt || hostAdmissionOnly)) {
    if (!requestHeaders) return null;
    const network = meetEventClientIp(requestHeaders);
    const event = state.eventExpiresAt;
    const risk = await withinMeetGuestRecheckWindow(
      meetGuestRecheckKey({
        meetingId,
        guestId: session.guestId,
        network,
        eventExpiresAt: event,
        userAgent: requestHeaders.get('user-agent'),
      }),
      () =>
        assessMeetGuestUnverifiedJoin(
          { headers: requestHeaders },
          {
            meetingId,
            network,
            ...(event ? { event: true as const } : {}),
            recheck: true,
          }
        ),
      {
        reusable: (result) =>
          !event ||
          !!result.decision ||
          (!result.allowed && !result.hostAdmission),
      }
    );
    if (
      hostAdmissionOnly
        ? !risk.allowed && !risk.hostAdmission
        : !risk.allowed ||
          !risk.decision ||
          (risk.decision.tier === 'challenge_required' &&
            session.eventProof !== state.eventExpiresAt)
    )
      return null;
  }
  const access: MeetGuestCallAccess = {
    guest: true,
    ...(state.eventExpiresAt ? { eventExpiresAt: state.eventExpiresAt } : {}),
    ...(state.guestVerificationOverride
      ? { guestVerificationOverride: state.guestVerificationOverride }
      : {}),
    ...(session.eventProof ? { eventProof: session.eventProof } : {}),
    ...(session.turnstileVerified ? { turnstileVerified: true } : {}),
    ...(session.qa
      ? {
          qaTest: true as const,
          qaTag: session.qa.tag,
          excludeAnalytics: true as const,
          excludeBilling: true as const,
        }
      : {}),
    user: { id: session.guestId },
    meeting: state.meeting,
    ...(state.eventRoom ? { eventRoom: state.eventRoom } : {}),
    isHost: false,
    displayName: session.displayName,
    avatarUrl: undefined,
    needsDisplayName: false,
    suggestedDisplayName: session.displayName,
    admission: 'lobby',
    canReadWorkspace: false,
    workspaceSlug: null,
  };
  await assertMeetGuestAdmissionAllowed(access);
  return access;
}
