'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { updateMeetNotesSharing } from '@tuturuuu/internal-api/meet-ai';
import {
  getMeetCallSettings,
  type MeetCallSettingsPayload,
  updateMeetCallSettings,
} from '@tuturuuu/internal-api/meet-call';
import type { MeetRoomSettings } from '@tuturuuu/realtime/meet';
import { useLayoutEffect, useRef } from 'react';
import { LIVE_ACTIVITIES_FEATURE } from '../call/lib/live-activities-state';
import type { MeetRoomController } from '../call/lib/room-controller';
import { isOutsideWorkspace } from '../call/stage-layout/whiteboard-policy';
import {
  type LiveSettingAccess,
  liveSettingReason,
  type MeetSettingKey,
  routeSettingReason,
} from './setting-access';
import type { SettingSource } from './setting-source';
import { meetingSettingValues, type SettingsPatch } from './setting-values';
import type { MeetSettingsSurface } from './surface';
import { useSettingSaves } from './use-setting-saves';

type Payload = MeetCallSettingsPayload<Partial<MeetRoomSettings>>;

export const meetingSettingsKey = (meetingId: string) => [
  'meet-call-settings',
  meetingId,
];

type MeetingSurface = Pick<MeetSettingsSurface, 'meeting' | 'workspace'> & {
  call?: Pick<NonNullable<MeetSettingsSurface['call']>, 'room'>;
};

const NOTE_KEYS = ['shareNotes', 'shareNotesAfterMeeting'] as const;
/** How long a note-sharing change may take to come back from the room. */
const NOTES_SETTLE_MS = 3000;

const unavailable = (error: unknown) =>
  (error as { status?: number } | null)?.status === 404;

/** A meeting keeps what it was told, so only a known value can be restored. */
const everyValueKnown = (patch: SettingsPatch) =>
  Object.values(patch).every((value) => value !== undefined);

export function liveSettingAccess(
  state: MeetRoomController['state']
): LiveSettingAccess {
  const self = state.selfUserId
    ? state.participants[state.selfUserId]
    : undefined;
  const host = state.role === 'host';
  return {
    host,
    cohost: state.classRole === 'cohost',
    managesParticipants: state.canManageParticipants ?? host,
    outside: !!self && isOutsideWorkspace(self),
    maximum: state.maxParticipants,
    viewersAvailable: state.classViewersAvailable === true,
    eventHost: state.eventHost === true,
  };
}

/** The room accepts note sharing only through the signed API, not its socket. */
async function enableNotes(
  patch: SettingsPatch,
  surface: MeetingSurface,
  read: () => Partial<MeetRoomSettings> | undefined
) {
  const enabling = NOTE_KEYS.filter((key) => patch[key] === true);
  if (!enabling.length || !surface.meeting || !surface.workspace) return;
  await updateMeetNotesSharing(
    surface.workspace.id,
    surface.meeting.id,
    Object.fromEntries(enabling.map((key) => [key, true]))
  );
  const deadline = Date.now() + NOTES_SETTLE_MS;
  while (
    enabling.some((key) => read()?.[key] !== true) &&
    Date.now() < deadline
  )
    await new Promise((resolve) => setTimeout(resolve, 50));
}

/**
 * This meeting's settings. In the call they are the room's own state and go
 * over its live connection; anywhere else the host reads and changes them
 * through the meeting's settings route.
 */
export function useMeetingSource(
  surface: MeetingSurface,
  enabled: boolean
): SettingSource {
  const client = useQueryClient();
  const { meeting } = surface;
  const id = meeting?.id ?? '';
  const room = surface.call?.room;
  const host = meeting?.host === true;
  const queryKey = meetingSettingsKey(id);
  const query = useQuery({
    queryKey,
    queryFn: () => getMeetCallSettings<Partial<MeetRoomSettings>>(id),
    enabled: enabled && !room && host && !!id,
    staleTime: 0,
    retry: (failures, error) => failures < 1 && !unavailable(error),
  });
  const live = useRef(room?.state.settings);
  useLayoutEffect(() => {
    live.current = room?.state.settings;
  });

  const limits = query.data?.limits;
  const maximum = room ? room.state.maxParticipants : limits?.maxParticipants;
  const saved = room ? room.state.settings : query.data?.settings;
  const eventRoom = meeting?.eventRoom ?? query.data?.eventRoom;
  const access = room && { ...liveSettingAccess(room.state), eventRoom };
  // Scenario sessions own their rooms' settings, so there are none to read.
  const closed = !room && unavailable(query.error);
  const reason = (key: MeetSettingKey) =>
    closed
      ? 'in_meeting'
      : access
        ? liveSettingReason(key, access)
        : routeSettingReason(key, { host, limits, eventRoom });

  const write = async (patch: SettingsPatch) => {
    if (room) {
      await enableNotes(patch, surface, () => live.current);
      const rest = Object.fromEntries(
        Object.entries(patch).filter(
          ([key, value]) =>
            !((NOTE_KEYS as readonly string[]).includes(key) && value === true)
        )
      );
      if (!Object.keys(rest).length) return;
      const failure = await room.updateSettings(rest);
      if (failure)
        throw Object.assign(failure, {
          status: failure.message === 'permission_denied' ? 403 : undefined,
        });
      return;
    }
    const next = await updateMeetCallSettings<Partial<MeetRoomSettings>>(
      id,
      patch as Partial<MeetRoomSettings>
    );
    await client.cancelQueries({ queryKey });
    client.setQueryData<Payload>(queryKey, next);
  };

  const saves = useSettingSaves({
    id: `meeting:${id}`,
    values: saved ? meetingSettingValues(saved, maximum) : null,
    reason,
    write,
    canUndo: everyValueKnown,
  });
  return {
    scope: 'meeting',
    status:
      saved || !host || closed ? 'ready' : query.isError ? 'error' : 'loading',
    values: saves.values,
    reason,
    maximum,
    supports: (feature) =>
      room
        ? (room.state.settingsFeatures as string[] | undefined)?.includes(
            feature
          ) === true
        : feature !== LIVE_ACTIVITIES_FEATURE,
    save: saves.save,
    retry: () => void query.refetch(),
  };
}
