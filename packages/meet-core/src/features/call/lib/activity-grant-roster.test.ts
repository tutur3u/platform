import {
  admitOrHold,
  createMeetRoomSnapshot,
  getMeetRealtimeScopesForRole,
  type MeetRealtimeServerMessage,
  meetRealtimeTokenPayloadSchema,
} from '@tuturuuu/realtime/meet';
import { expect, it } from 'vitest';
import {
  type CallState,
  INITIAL_CALL_STATE,
  reduceCallState,
} from './call-state';
import {
  grantableParticipants,
  unlistedParticipants,
} from './live-activities-state';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const token = (
  n: number,
  displayName: string,
  extra: Record<string, unknown> = {}
) => {
  const role = n === 1 ? 'host' : 'speaker';
  return meetRealtimeTokenPayloadSchema.parse({
    role,
    admission: 'open',
    userId: id(n),
    accountId: id(100 + n),
    displayName,
    roomId: 'test:grant-roster',
    meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    exp: 2_000_000_000,
    limits: { maxParticipants: 50, maxPublishers: 50, maxViewers: 50 },
    scopes: getMeetRealtimeScopesForRole(role),
    ...extra,
  });
};
const host = token(1, 'Hana');
const at = (minute: number) =>
  `2026-12-18T03:${String(minute).padStart(2, '0')}:00.000Z`;

/** The host's own view of a room, as its frames reach them. */
function hostView() {
  let room = createMeetRoomSnapshot();
  let state: CallState = INITIAL_CALL_STATE;
  let seq = 0;
  const receive = (frames: readonly MeetRealtimeServerMessage[]) => {
    for (const frame of frames) state = reduceCallState(state, frame);
  };
  const join = (person: ReturnType<typeof token>, minute: number) => {
    const result = admitOrHold(room, person, at(minute));
    room = result.state;
    if (person === host) receive(result.reply);
    // The room numbers every snapshot it puts on the wire.
    receive(
      result.broadcast.map((frame) =>
        frame.type === 'presence' ? { ...frame, seq: ++seq } : frame
      )
    );
  };
  join(host, 0);
  return { join, receive, state: () => state };
}
const names = (people: readonly { displayName: string }[]) =>
  people.map((person) => person.displayName);

it('lists a workspace member who joins late, reconnects or arrives in a delta', () => {
  const view = hostView();
  view.join(token(2, 'Minh'), 20);
  expect(names(grantableParticipants(view.state()))).toEqual(['Minh']);
  // A reconnect of either side replaces the roster and keeps them listed.
  view.join(token(2, 'Minh'), 25);
  view.join(host, 26);
  expect(names(grantableParticipants(view.state()))).toEqual(['Minh']);
  const { participants, roomId } = view.state();
  const an = { ...participants[id(2)]!, userId: id(3), displayName: 'An' };
  const delta = (seq: number) => ({
    type: 'presence.delta' as const,
    roomId: roomId!,
    seq,
    upserted: [an],
    removed: [],
  });
  // A missed frame asks the room for a fresh roster, which lists them.
  const next = view.state().presenceSeq! + 1;
  view.receive([delta(next + 1)]);
  expect(view.state().presenceNeedsResync).toBe(true);
  view.receive([
    {
      type: 'presence',
      roomId: roomId!,
      seq: next,
      presence: Object.values(participants),
    },
    delta(next + 1),
  ]);
  expect(view.state().presenceNeedsResync).toBe(false);
  expect(names(grantableParticipants(view.state()))).toEqual(['An', 'Minh']);
});

it('accounts for a signed-in person from outside the workspace, who is not listed', () => {
  const view = hostView();
  // The token route signs `participantKind: 'guest'` for anyone signed in who
  // cannot read the meeting's workspace, and a trusted join skips the lobby.
  view.join(
    token(2, 'Lan', {
      admission: 'lobby',
      trustedJoin: true,
      participantKind: 'guest',
    }),
    5
  );
  expect(Object.keys(view.state().participants)).toHaveLength(2);
  expect(grantableParticipants(view.state())).toEqual([]);
  expect(unlistedParticipants(view.state())).toEqual([
    expect.objectContaining({ displayName: 'Lan', reason: 'outside' }),
  ]);
});
