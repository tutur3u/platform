import { randomUUID } from 'node:crypto';
import { signRealtimePayload } from '@tuturuuu/realtime/core/token';
import type { DocsTicket } from '@tuturuuu/realtime/documents/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoomSocket, updateFrame } from './room-test-fixture';
import { DocsSockets } from './sockets';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-29T00:00:00Z') });
});

afterEach(() => {
  vi.useRealTimers();
});

function connection() {
  const scope = {
    workspace: randomUUID(),
    document: randomUUID(),
    epoch: randomUUID(),
  };
  const actor = randomUUID();
  const key = randomUUID();
  const now = Date.now();
  const socket = new RoomSocket();
  socket.serializeAttachment({
    actor,
    expiresAt: now + 60_000,
    windowAt: now,
    messages: 0,
    totalAt: now,
    total: 0,
    presenceAt: 0,
  });
  const state = { getWebSockets: () => [] } as unknown as DurableObjectState;
  const sockets = new DocsSockets(state, () => true);
  const receive = (message: string | ArrayBuffer) =>
    sockets.receive(socket.asSocket(), message, scope, key);
  const renew = () => {
    const ticket = signRealtimePayload(
      {
        ...scope,
        aud: 'tuturuuu.docs',
        role: 'manage_documents',
        actor,
        exp: Math.floor(Date.now() / 1000) + 60,
      } satisfies DocsTicket,
      key
    );
    return receive(JSON.stringify({ type: 'authenticate', token: ticket }));
  };
  return { receive, renew };
}

it('rejects invalid envelopes and update payloads before decoding the update', () => {
  const { receive } = connection();
  expect(() => receive('{')).toThrow(SyntaxError);
  expect(() => receive(new ArrayBuffer(1))).toThrow('Frame limit');
  expect(() =>
    receive(JSON.stringify({ type: 'broadcast', event: 1, payload: [1] }))
  ).toThrow();
  for (const id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => receive(updateFrame(id, [1]))).toThrow('Invalid update');
  }
  for (const update of [[], [256], [-1], [1.5], ['1'], null]) {
    expect(() => receive(updateFrame(1, update))).toThrow('Invalid update');
  }
  expect(receive(updateFrame(1, [0, 255]))).toEqual({
    kind: 'update',
    id: 1,
    update: Uint8Array.of(0, 255),
  });
});

it('enforces the decoded update, awareness, and raw frame limits independently', () => {
  const { receive } = connection();
  const limit = 64 * 1024;
  const maxUpdate = Array.from({ length: limit }, () => 255);

  expect(receive(updateFrame(1, maxUpdate))).toMatchObject({
    kind: 'update',
    id: 1,
    update: Uint8Array.from(maxUpdate),
  });
  expect(() => receive(updateFrame(2, [...maxUpdate, 255]))).toThrow(
    'Invalid update'
  );
  expect(() =>
    receive(
      JSON.stringify({
        type: 'broadcast',
        event: 'awareness',
        payload: Array.from({ length: 4097 }, () => 0),
      })
    )
  ).toThrow('Invalid awareness');

  const valid = updateFrame(3, [1]);
  const rawLimit = limit * 4 + 256;
  expect(receive(valid.padEnd(rawLimit))).toMatchObject({ kind: 'update' });
  expect(() => receive(valid.padEnd(rawLimit + 1))).toThrow('Frame limit');
});

it('allows a fresh 16-frame window only after a full second', () => {
  const { receive } = connection();
  const message = updateFrame(1, [1]);
  for (let i = 0; i < 16; i++) {
    expect(receive(message)?.kind).toBe('update');
  }
  vi.advanceTimersByTime(999);
  expect(() => receive(message)).toThrow('Frame limit');
  vi.advanceTimersByTime(1);
  expect(receive(message)?.kind).toBe('update');
});

it('refuses the 601st frame in a minute, and a renewal does not add to it', () => {
  const { receive, renew } = connection();
  const message = updateFrame(1, [1]);
  for (let window = 0; window < 37; window++) {
    for (let i = 0; i < 16; i++) {
      expect(receive(message)?.kind).toBe('update');
    }
    vi.advanceTimersByTime(1000);
  }
  expect(renew()).toEqual({ kind: 'renewed' }); // Frame 593.
  for (let i = 0; i < 7; i++) {
    expect(receive(message)?.kind).toBe('update');
  }
  vi.advanceTimersByTime(1000);
  expect(() => receive(message)).toThrow('Frame limit');
});

it('keeps someone who types without a pause connected for ten minutes', () => {
  const { receive, renew } = connection();
  // Every frame counts, whatever the room does with it.
  const presence = JSON.stringify({
    type: 'broadcast',
    event: 'cursor',
    payload: [],
  });
  let frames = 0;
  for (let second = 0; second < 600; second++) {
    if (second % 45 === 0) {
      expect(renew()).toEqual({ kind: 'renewed' });
      frames++;
    }
    expect(receive(updateFrame(second + 1, [1]))?.kind).toBe('update');
    frames++;
    // The editor sends presence at most every 150 ms.
    for (let i = 0; i < 6; i++) {
      expect(receive(presence)).toBeUndefined();
      frames++;
    }
    vi.advanceTimersByTime(1000);
  }
  expect(frames).toBeGreaterThan(4000);
});
