import type { MeetSearchPrivacy } from '@tuturuuu/ai/meetings/public-search-privacy';
import { encodeRoomCode } from '../lib/room-code';

/**
 * Room details a Mira web search must never carry: every name present in the
 * room (consented or not), the meeting and requester workspace names, the
 * names and ticket keys of projects linked to the meeting, the meeting's id,
 * room code and room path, and text copied from any message the room still
 * shows. Without any of these lists the guard is incomplete, so the caller
 * turns Search off for that turn.
 */
export function roomSearchPrivacy(
  meetingId: string,
  input: {
    searchNames?: string[];
    workspaceNames?: string[];
    projects?: Array<{ name: string; ticketKey: string | null }>;
    searchChat?: string[];
  }
): MeetSearchPrivacy | undefined {
  if (
    !input.searchNames ||
    !input.workspaceNames ||
    !input.projects ||
    !input.searchChat
  )
    return undefined;
  let roomCode: string | undefined;
  try {
    roomCode = encodeRoomCode(meetingId);
  } catch {
    roomCode = undefined;
  }
  return {
    names: input.searchNames.slice(0, 500),
    workspaces: input.workspaceNames.filter((name) => !!name.trim()),
    projects: input.projects
      .map(({ name }) => name)
      .filter((name) => !!name.trim()),
    ticketKeys: input.projects.flatMap(({ ticketKey }) =>
      ticketKey?.trim() ? [ticketKey.trim()] : []
    ),
    identifiers: [meetingId, ...(roomCode ? [roomCode, `/r/${roomCode}`] : [])],
    quoted: input.searchChat,
  };
}
