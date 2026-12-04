import type { MeetRoomSnapshot } from './room';

/**
 * Full workspace members by device id, recorded at join. Server-only: it
 * never goes into presence or any other broadcast.
 */
export type RoomWorkspaceMembers = Record<string, true>;
type Members = RoomWorkspaceMembers;
type Room = Pick<MeetRoomSnapshot, 'presence' | 'workspaceMembers'>;

/** Entries for devices still present, without `except`. */
function present(state: Room, except: string): Members {
  const kept: Members = {};
  for (const id of Object.keys(state.workspaceMembers ?? {}))
    if (id !== except && state.presence[id]) kept[id] = true;
  return kept;
}

/**
 * Records whether a joining device holds full workspace membership, read
 * from the participant token's signed member claim (never a service scope).
 * Presence goes to every participant, so membership lives in this
 * server-only record instead.
 */
export function recordWorkspaceMember(
  state: Room,
  token: {
    userId: string;
    guest?: boolean;
    workspaceMember?: true;
    eventRoom?: unknown;
  }
): Members {
  const members = present(state, token.userId);
  if (token.workspaceMember === true && !token.guest && !token.eventRoom)
    members[token.userId] = true;
  return members;
}

/** A device admitted from the waiting room is not recorded as a member. */
export function dropWorkspaceMember(state: Room, userId: string): Members {
  return present(state, userId);
}

/** Whether a present device joined with full workspace membership. */
export function isPresentWorkspaceMember(state: Room, userId: string) {
  return !!state.presence[userId] && state.workspaceMembers?.[userId] === true;
}
