import type { MeetClassFeatures } from './class-features';
import {
  type MeetRoomOutcome,
  type MeetRoomSnapshot,
  meetAdmissionPendingMessage,
  meetPresenceMessage,
  releaseParticipant,
} from './room';
import { blockAutoAdmission } from './room-admission-policy';
import { approvedParticipantsMessage } from './room-controls';
import { outcome } from './room-outcome';
import { recordRemovedGuest } from './room-removed-guests';

/**
 * A moderator's lobby denial: records the timed denial, revokes every device
 * of the account except the decider's, and sends managers the final waiting
 * and approved lists. With "Admit everyone" on, a denied guest is banned like
 * a removed one, which also pauses guest auto-admit for new guest ids.
 */
export function denyLobbyAccount(
  state: MeetRoomSnapshot,
  accountId: string,
  decision: {
    bansGuest: boolean;
    decidedBy: string;
    roomId: string;
    now: string;
    features: MeetClassFeatures;
  }
): MeetRoomOutcome {
  const { bansGuest, decidedBy, roomId, now, features } = decision;
  const nowMs = Date.parse(now);
  const blocked = blockAutoAdmission(state, accountId, nowMs);
  const next = denyAccountDevices(
    bansGuest ? recordRemovedGuest(blocked, accountId, nowMs, true) : blocked,
    accountId,
    [decidedBy],
    roomId,
    now,
    decidedBy,
    features
  );
  return {
    ...next,
    toManagers: [
      meetAdmissionPendingMessage(next.state),
      approvedParticipantsMessage(next.state),
    ],
  };
}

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
