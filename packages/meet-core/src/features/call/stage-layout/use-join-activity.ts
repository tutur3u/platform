'use client';

import { useEffect, useRef } from 'react';
import {
  canOpenRoomView,
  type RoomViewAccess,
} from '../components/room-navigation-policy';
import type { CallState } from '../lib/call-state';
import { findMeetTool } from '../tools/registry';
import { toolActivityId, toolIdOf, viewOfActivity } from './activity-ids';

type JoinState = Pick<
  CallState,
  'participants' | 'selfUserId' | 'role' | 'settings'
>;

/**
 * The activity the room's host is in, or a co-host's when no host is in one.
 * The room sets every role in presence, so nobody else can claim to lead.
 */
export function leadActivityId({ participants, selfUserId }: JoinState) {
  const leads = Object.values(participants).filter(
    (person) => person.userId !== selfUserId && person.activeActivityId
  );
  const lead =
    leads.find((person) => person.role === 'host') ??
    leads.find((person) => person.roomAdmin || person.canManageParticipants);
  return lead?.activeActivityId ?? null;
}

/**
 * Opens one activity as this person's call goes live, as a Summon would: the
 * one the host is in now, else the room's default activity. Where the room
 * asks before moving people (`navigationAutoAccept` off), only the default
 * opens. Later changes never move people already in the call, and closing it
 * is the person's own choice. The host keeps their own arrangement.
 */
export function useJoinActivity({
  live,
  ...room
}: {
  live: boolean;
  state: JoinState;
  /** What this person may open when a host brings them there. */
  access: RoomViewAccess;
  isAvailable: (activityId: string) => boolean;
  onBroughtIn: () => void;
  onSummoned: (activityId: string) => void;
  open: (activityId: string) => void;
}) {
  const settled = useRef(false);
  const latest = useRef(room);
  latest.current = room;
  // Presence arrives just after the join reply and always lists someone.
  const ready = live && Object.keys(room.state.participants).length > 0;
  useEffect(() => {
    if (!ready || settled.current) return;
    settled.current = true;
    const { state, access, isAvailable, onBroughtIn, onSummoned, open } =
      latest.current;
    const { settings, role } = state;
    const lead =
      role !== 'host' && settings.navigationAutoAccept !== false
        ? leadActivityId(state)
        : null;
    const view = viewOfActivity(lead);
    // Classroom panes have no room view, so a Summon never grants them.
    const follows =
      lead && (view ? canOpenRoomView(view, access, true) : isAvailable(lead));
    const tool = toolIdOf(settings.defaultActivity ?? null);
    const fallback = tool && findMeetTool(tool) ? toolActivityId(tool) : null;
    const id = follows ? lead : fallback;
    if (!id) return;
    if (toolIdOf(id)) onSummoned(id);
    else if (viewOfActivity(id)) onBroughtIn();
    open(id);
  }, [ready]);
}
