import type { MeetClassFeatures } from './class-features';
import {
  type MeetRoomOutcome,
  type MeetRoomSnapshot,
  meetPresenceMessage,
  releaseParticipant,
} from './room';
import { outcome } from './room-outcome';

/**
 * Denies every device of an account waiting in or seated in the room. A
 * denial revokes the account, so no seated device, lobby entry or saved
 * approval may keep its room grants; access returns only through a later
 * explicit admission. `keep` names devices that must stay, such as the
 * deciding host's own connection.
 */
export function denyAccountDevices(
  state: MeetRoomSnapshot,
  accountId: string,
  keep: readonly string[],
  roomId: string,
  now: string,
  decidedBy: string,
  features: MeetClassFeatures
): MeetRoomOutcome {
  const belongs = (person: { accountId?: string; userId: string }) =>
    (person.accountId ?? person.userId) === accountId &&
    !keep.includes(person.userId);
  const seated = Object.values(state.presence)
    .filter(belongs)
    .map((person) => person.userId);
  const waiting = Object.values(state.waiting)
    .filter(belongs)
    .map((person) => person.userId);
  const approved = { ...state.approved };
  delete approved[accountId];
  const lobby = { ...state.waiting };
  for (const id of waiting) delete lobby[id];
  let current: MeetRoomSnapshot = { ...state, approved, waiting: lobby };
  const broadcast: MeetRoomOutcome['broadcast'] = [];
  for (const id of seated) {
    const released = releaseParticipant(current, id, roomId, now, features);
    broadcast.push(
      ...released.broadcast.filter((frame) => frame.type === 'track.closed')
    );
    current = released.state;
  }
  if (seated.length) broadcast.push(meetPresenceMessage(current, roomId));
  return outcome(current, {
    broadcast: [
      ...broadcast,
      ...seated.map((id) => ({
        by: decidedBy,
        type: 'participant.removed' as const,
        userId: id,
      })),
    ],
    direct: waiting.map((id) => ({
      userId: id,
      message: {
        admitted: false,
        decidedBy,
        type: 'admission.result' as const,
      },
    })),
    disconnect: [...seated, ...waiting],
  });
}
