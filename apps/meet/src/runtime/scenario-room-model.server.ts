import '@tanstack/react-start/server-only';
import { readMeetingRoomPolicy } from '@tuturuuu/meet-core/features/meeting-ai/server/room-access';
import {
  getScenarioSessionMode,
  type ScenarioSessionMode,
} from '@tuturuuu/meet-core/scenario/session';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { markSignedInDocument } from './document-cache';
import type { MeetPageMeta } from './page-head';

/**
 * Request-scoped lookups shared across public preview, guest admission, and
 * call access checks so each backing table or room policy is read once.
 */
export function roomSources(meetingId: string) {
  const loadMeeting = async () =>
    (await createAdminClient({ noCookie: true }))
      .from('workspace_meetings')
      .select('id, name, creator_id, ws_id, time, workspaces(personal)')
      .eq('id', meetingId)
      .maybeSingle();
  let meeting: ReturnType<typeof loadMeeting> | undefined;
  let scenarioMode: Promise<ScenarioSessionMode | null> | undefined;
  let hostPolicy: ReturnType<typeof readMeetingRoomPolicy> | undefined;
  const readMode = () => (scenarioMode ??= getScenarioSessionMode(meetingId));
  return {
    meeting: () => (meeting ??= loadMeeting()),
    scenarioSessionMode: readMode,
    isParleySession: () => readMode().then((mode) => mode === 'dedicated'),
    hostPolicy: (host: { ws_id: string; creator_id: string }) =>
      (hostPolicy ??= readMeetingRoomPolicy({
        meetingId,
        wsId: host.ws_id,
        userId: host.creator_id,
        isHost: true,
      })),
  };
}

/**
 * Sanitized, uncacheable room model for 503 scenario/access outages.
 * Emits `roomUnavailable: true` under `kind: 'account-required'` with generic
 * metadata (`roomMeta(null)`) so no meeting details leak and the page model
 * stays compatible with `PageView` until `<RoomUnavailable />` is wired.
 */
export function scenarioRoomUnavailableModel(
  code: string,
  locale: string,
  meta: MeetPageMeta
) {
  markSignedInDocument();
  return {
    kind: 'account-required' as const,
    roomUnavailable: true as const,
    returnTo: `${locale === 'en' ? '' : `/${locale}`}/r/${code}`,
    meta,
  };
}

/**
 * Exposes server-resolved scenario state on the room page model and suppresses
 * `canReadNotes` for non-host attendees in dedicated scenario rooms.
 */
export function scenarioRoomModelFields<
  TPolicy extends { canReadNotes: boolean },
>(
  access: {
    isHost: boolean;
    scenarioRoom?: boolean;
    scenarioSessionMode?: ScenarioSessionMode | null;
  },
  policy: TPolicy
) {
  const scenarioRoom = access.scenarioRoom === true;
  const scenarioSessionMode = access.scenarioSessionMode ?? null;
  return {
    scenarioRoom,
    scenarioSessionMode,
    scenarioActive: scenarioSessionMode !== null,
    policy:
      scenarioRoom && !access.isHost
        ? { ...policy, canReadNotes: false }
        : policy,
  };
}
