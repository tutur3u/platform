'use client';

import { liveMeetBoardKey } from '@tuturuuu/realtime/meet';
import { useEffect, useRef, useState } from 'react';
import {
  canOpenRoomView,
  type RoomViewAccess,
} from '../components/room-navigation-policy';
import type { CallState } from '../lib/call-state';
import {
  canOpenPersonalActivities,
  liveActivitiesEnabled,
  selectLiveActivities,
} from '../lib/live-activities-state';
import { useScenarioRoom } from '../scenario-room/scenario-room-context';
import { findMeetTool } from '../tools/registry';
import {
  BOARD_ACTIVITY,
  toolActivityId,
  toolIdOf,
  viewOfActivity,
} from './activity-ids';

/** The Scenario practice activity, which only a dedicated scenario room opens on join. */
export const SCENARIO_TOOL_ID = 'live-parley';

/**
 * The activity a joiner lands in when no host leads one: Scenario practice in
 * a dedicated scenario room, else the room's saved default. An ordinary room
 * never opens Scenario practice on its own, even when it was saved as default.
 */
export function joinFallbackActivity(
  defaultActivity: string | null,
  scenarioRoom: boolean
) {
  const tool = scenarioRoom ? SCENARIO_TOOL_ID : toolIdOf(defaultActivity);
  if (!tool || (!scenarioRoom && tool === SCENARIO_TOOL_ID)) return null;
  return findMeetTool(tool) ? toolActivityId(tool) : null;
}

type JoinState = Pick<
  CallState,
  | 'participants'
  | 'selfUserId'
  | 'role'
  | 'classRole'
  | 'settings'
  | 'settingsFeatures'
  | 'roomActivities'
>;

/**
 * Whether a joiner may be brought into the board: the room must offer one,
 * and a guest only where the room opens its board to guests.
 */
export function joinBoardAccess(
  { offerBoard, guestBoard }: JoinBoard,
  access: Pick<RoomViewAccess, 'account'>
) {
  return offerBoard && (access.account || guestBoard);
}

type JoinBoard = {
  /** The room offers a board at all. */
  offerBoard: boolean;
  /** The room opens its board to guests. */
  guestBoard: boolean;
};

/**
 * The activity the room's host is in, or a co-host's when no host is in one,
 * else the board when someone else has joined a board, so a joiner lands
 * where the room is drawing. A participant's other activities never lead.
 * The room sets every role in presence, so nobody else can claim to lead.
 */
export function leadActivityId(
  { participants, selfUserId }: JoinState,
  nowSeconds = Math.floor(Date.now() / 1000)
) {
  const leads = Object.values(participants).filter(
    (person) => person.userId !== selfUserId && person.activeActivityId
  );
  const lead =
    leads.find((person) => person.role === 'host') ??
    leads.find((person) => person.roomAdmin || person.canManageParticipants);
  if (lead?.activeActivityId) return lead.activeActivityId;
  // A board key reaches presence only with a claim the room verified, so a
  // bare activity id or a lapsed claim from a participant moves nobody.
  return leads.some(
    (person) =>
      person.activeActivityId === BOARD_ACTIVITY &&
      !!liveMeetBoardKey(person, nowSeconds)
  )
    ? BOARD_ACTIVITY
    : null;
}

/**
 * Opens one activity as this person's call goes live, as a Summon would: the
 * one the host is in now, else the room's default activity. Where the room
 * asks before moving people (`navigationAutoAccept` off), only the default
 * opens. Later changes never move people already in the call, and closing it
 * is the person's own choice. The host keeps their own arrangement. A
 * dedicated scenario room opens Scenario practice in place of the default.
 * In a room with live activities the host's current activity moves nobody, as
 * the room invites people instead; the default still opens, since a host chose
 * it for everyone who joins. Where people may open only live activities, the
 * default opens only while it is live.
 *
 * Returns true once this is decided, so requests that arrived on the device
 * preview are handled after it.
 */
export function useJoinActivity({
  live,
  ...room
}: {
  live: boolean;
  state: JoinState;
  /** What this person may open when a host brings them there. */
  access: Omit<RoomViewAccess, 'board'>;
  /** The room's board offer, which decides the board part of `access`. */
  board: JoinBoard;
  isAvailable: (activityId: string) => boolean;
  onBroughtIn: () => void;
  onSummoned: (activityId: string) => void;
  open: (activityId: string) => void;
}) {
  const { scenarioRoom } = useScenarioRoom();
  const [settled, setSettled] = useState(false);
  const latest = useRef({ ...room, scenarioRoom });
  latest.current = { ...room, scenarioRoom };
  // Presence arrives just after the join reply and always lists someone. The
  // room's settings come with admission; until they do, `navigationAutoAccept`
  // reads as unset, so wait rather than follow a room that asks first.
  // The live list follows the settings at once in a room that has one.
  const ready =
    live &&
    room.state.settingsFeatures !== undefined &&
    (!liveActivitiesEnabled(room.state) || !!room.state.roomActivities) &&
    Object.keys(room.state.participants).length > 0;
  useEffect(() => {
    if (!ready || settled) return;
    setSettled(true);
    const { state, board, isAvailable, onBroughtIn, onSummoned, open } =
      latest.current;
    const access = {
      ...latest.current.access,
      board: joinBoardAccess(board, latest.current.access),
    };
    const { settings, role } = state;
    const liveRoom =
      liveActivitiesEnabled(state) && !latest.current.scenarioRoom;
    const lead =
      !liveRoom && role !== 'host' && settings.navigationAutoAccept !== false
        ? leadActivityId(state)
        : null;
    const view = viewOfActivity(lead);
    // Classroom panes have no room view, so a Summon never grants them.
    const follows =
      lead && (view ? canOpenRoomView(view, access, true) : isAvailable(lead));
    const fallback = joinFallbackActivity(
      settings.defaultActivity ?? null,
      latest.current.scenarioRoom
    );
    const id = follows ? lead : fallback;
    if (!id) return;
    // The room refuses anything else from them, so do not open it here.
    if (
      liveRoom &&
      !canOpenPersonalActivities(state) &&
      !selectLiveActivities(state).some((entry) => entry.id === id)
    )
      return;
    if (toolIdOf(id)) onSummoned(id);
    else if (viewOfActivity(id)) onBroughtIn();
    open(id);
  }, [ready, settled]);
  return settled;
}
