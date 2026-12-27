import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import {
  applyRoomFrame,
  connectRoom,
  MOVE_REPLY_TIMEOUT_MS,
  type RoomState,
} from './room-client.ts';

const now = 1_800_000_000_000;
const me = { id: 'me', x: 1, z: 2 };
const peer = { id: 'peer', x: 3, z: 4 };
const joining: RoomState = { status: 'joining' };
const ready = {
  type: 'ready',
  self: me,
  peers: [peer],
  leaseUntil: now / 1000 + 10,
};
const frame = (value: unknown) => JSON.stringify(value);

test('applies the room snapshot, authoritative position and nearby departure', () => {
  const state = applyRoomFrame(joining, frame(ready), now);
  assert.deepEqual(state, {
    status: 'joined',
    self: me,
    peers: [peer],
    leaseUntil: ready.leaseUntil,
  });
  assert.strictEqual(
    applyRoomFrame(state, frame({ type: 'position', self: peer }), now),
    state
  );
  const moved = { ...me, x: 2 };
  const movedState = applyRoomFrame(
    state,
    frame({ type: 'position', self: moved }),
    now
  );
  assert.deepEqual(movedState, { ...state, self: moved });
  assert.deepEqual(
    applyRoomFrame(movedState, frame({ type: 'leave', id: peer.id }), now),
    {
      ...movedState,
      peers: [],
    }
  );
});

test('never renews a lease on socket frames and drops room state at its deadline', () => {
  const state = applyRoomFrame(joining, frame(ready), now);
  assert.strictEqual(
    applyRoomFrame(
      state,
      frame({ ...ready, leaseUntil: ready.leaseUntil + 100 }),
      now
    ),
    state
  );
  for (const input of [joining, state]) {
    assert.deepEqual(
      applyRoomFrame(input, frame(ready), ready.leaseUntil * 1000),
      { status: 'expired' }
    );
  }
  assert.strictEqual(
    applyRoomFrame(
      joining,
      frame({ ...ready, peers: Array(32).fill(peer) }),
      now
    ),
    joining
  );
});

class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket;
  readyState = 1;
  bufferedAmount = 0;
  closed = false;
  onmessage: (event: { data: string }) => void = () => {};
  onerror = () => {};
  onclose = () => {};
  constructor() {
    FakeSocket.last = this;
  }
  send() {}
  close() {
    this.closed = true;
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function joinFakeRoom() {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  const states: RoomState[] = [];
  const connection = connectRoom(new URL('wss://worlds.test/room'), (state) =>
    states.push(state)
  );
  const socket = FakeSocket.last;
  socket.onmessage({
    data: frame({ ...ready, leaseUntil: Math.floor(Date.now() / 1000) + 600 }),
  });
  return { connection, socket, latest: () => states.at(-1)?.status };
}

test('ends the room when a move is never answered', () => {
  const { connection, socket, latest } = joinFakeRoom();
  connection.move(0.5, 0);
  vi.advanceTimersByTime(MOVE_REPLY_TIMEOUT_MS - 1);
  assert.equal(latest(), 'joined');
  vi.advanceTimersByTime(1);
  assert.equal(latest(), 'unavailable');
  assert.equal(socket.closed, true);
});

test('keeps the room when the move is answered', () => {
  const { connection, socket, latest } = joinFakeRoom();
  connection.move(0.5, 0);
  socket.onmessage({
    data: frame({ type: 'position', self: { ...me, x: 1.5 } }),
  });
  vi.advanceTimersByTime(MOVE_REPLY_TIMEOUT_MS * 2);
  assert.equal(latest(), 'joined');
});

test('uses relative leaseSeconds so a fast device clock can still join', () => {
  const fastNow = now + 20 * 60 * 1000;
  const state = applyRoomFrame(
    joining,
    frame({
      ...ready,
      leaseUntil: Math.floor(now / 1000) + 600,
      leaseSeconds: 600,
    }),
    fastNow
  );
  assert.deepEqual(state, {
    status: 'joined',
    self: me,
    peers: [peer],
    leaseUntil: Math.floor(fastNow / 1000) + 600,
  });
  assert.deepEqual(
    applyRoomFrame(
      joining,
      frame({ ...ready, leaseUntil: Math.floor(now / 1000), leaseSeconds: 0 }),
      fastNow
    ),
    { status: 'expired' }
  );
});
