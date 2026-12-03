import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';
import { canReadRoomNotes, canReadRoomRecordings } from './room-controls';

/** Browser room state never includes the attendance ledger. */
export function meetRoomStateView(
  snapshot: MeetRoomSnapshot,
  token: MeetRealtimeTokenPayload
) {
  return {
    canReadNotes: canReadRoomNotes(snapshot, token),
    canReadRecordings: canReadRoomRecordings(snapshot, token),
    // Lets a server adapter apply the workspace-member approval that a
    // room-state token does not carry.
    shareRecordings: !!snapshot.settings?.shareRecordings,
    ended: !!snapshot.ended,
    lifecycleVersion: snapshot.lifecycle?.version ?? 0,
    ...(token.role === 'host'
      ? { settings: snapshot.settings ?? { shareNotes: false } }
      : {}),
  };
}
