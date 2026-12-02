import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';
import { currentMiraRoomAcceptance } from './room-mira-acceptance';
import type { RoomServiceState } from './room-service';
import { isCurrentTranscriptAllow } from './room-transcript-consent';

/**
 * Who may be a source of transcript-derived notes once the room has ended:
 * every account that held a current transcript Allow and a current room Mira
 * on under the current notice and acceptance at the moment the room ended,
 * with the revisions that were current then. A room that ended without a
 * current acceptance records none.
 */
export type MiraNotesConsentSnapshot = {
  endedAt: number;
  acceptanceRevision: number;
  sources: Record<
    string,
    { meetingId: string; miraRevision: number; transcriptRevision: number }
  >;
};

/**
 * The snapshot an ending room keeps. It is taken from the live state with the
 * same checks every dispatch uses (`isCurrentTranscriptAllow`, which requires
 * the room Mira on), so a participant who turned Mira off, has an opt-out
 * pending or holds a choice under an older notice is left out. Ending a room
 * that has already ended keeps the snapshot it took then.
 */
export function endedMiraNotesConsent(
  state: MeetRoomSnapshot,
  now: number
): MiraNotesConsentSnapshot | undefined {
  const room = state as RoomServiceState;
  if (room.ended) return room.miraNotesConsent;
  const acceptance = currentMiraRoomAcceptance(room);
  if (!acceptance) return undefined;
  const sources: MiraNotesConsentSnapshot['sources'] = {};
  for (const [accountId, choice] of Object.entries(
    room.miraRoom?.choices ?? {}
  )) {
    const allow = room.transcriptConsent?.choices[accountId];
    if (!allow || !isCurrentTranscriptAllow(room, choice.meetingId, accountId))
      continue;
    sources[accountId] = {
      meetingId: choice.meetingId,
      miraRevision: choice.revision,
      transcriptRevision: allow.revision,
    };
  }
  return {
    endedAt: now,
    acceptanceRevision: acceptance.revision,
    sources,
  };
}

/**
 * Notes sources for an ended room, answered only to the meeting host (the
 * only account that runs notes) and only from the snapshot: no snapshot, no
 * named source, or any source outside it refuses the run.
 */
export function endedNotesSourcesAllowed(
  state: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  accounts: readonly string[]
) {
  const snapshot = state.miraNotesConsent;
  return (
    !!snapshot &&
    accounts.length > 0 &&
    accounts.every(
      (accountId) => snapshot.sources[accountId]?.meetingId === token.meetingId
    )
  );
}
