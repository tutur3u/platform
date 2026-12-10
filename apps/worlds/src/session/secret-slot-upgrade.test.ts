import { createAppSessionToken } from '@tuturuuu/auth/app-session-core';
import { expect, test, vi } from 'vitest';
import {
  handleLabsRoomUpgrade,
  LABS_SOCKET_PATH,
} from '../labs-realtime/labs-upgrade.ts';
import {
  handleRoomUpgrade,
  ROOM_SOCKET_PATH,
} from '../multiplayer/room-upgrade.ts';
import { WORLDS_SESSION_COOKIE } from './session.ts';

const origin = 'https://tuturuuu.com';
const current = 'synthetic-worlds-current-secret-fixture-key';
const next = 'synthetic-worlds-next-slot-secret-fixture-key';
const admissionSecret = 'synthetic-worlds-admission-fixture-key-32';
const serverId = '00000000-0000-4000-8000-000000000001';
const actorId = '00000000-0000-4000-8000-000000000002';
const now = 1_800_000_000_000;
const clock = () => now;

const session = (secret: string) =>
  createAppSessionToken(
    { targetApp: 'worlds', userId: actorId, expiresInSeconds: 120 },
    { secret, now: new Date(now) }
  ).token;
const upgrade = (url: string, secret = next) =>
  new Request(url, {
    headers: {
      origin,
      upgrade: 'websocket',
      cookie: `${WORLDS_SESSION_COOKIE}=${session(secret)}`,
    },
  });
/** Node cannot build a 101, so the room answers 409 to show it was reached. */
function rooms() {
  const fetch = vi.fn(async () => new Response(null, { status: 409 }));
  return {
    fetch,
    binding: {
      idFromName: (name: string) => name,
      get: () => ({ fetch }),
    },
  };
}
const slot = [
  { APP_COORDINATION_TOKEN_NEXT_SECRET: next },
  {
    APP_COORDINATION_TOKEN_NEXT_SECRET: next,
    APP_COORDINATION_TOKEN_SIGNER: 'next',
  },
];
const base = {
  WORLDS_VIEWER_ORIGIN: origin,
  TUTURUUU_APP_COORDINATION_SECRET: current,
};

test('the hall upgrade admits a slot-signed session only while the slot is set', async () => {
  for (const extra of [...slot, {}]) {
    const room = rooms();
    const response = await handleRoomUpgrade(
      upgrade(origin + ROOM_SOCKET_PATH),
      {
        ...base,
        ...extra,
        WORLDS_ROOM_ADMISSION_SECRET: admissionSecret,
        WORLDS_ROOMS: room.binding,
      },
      clock
    );
    const admitted = 'APP_COORDINATION_TOKEN_NEXT_SECRET' in extra;
    expect(response.status).toBe(admitted ? 409 : 401);
    expect(room.fetch).toHaveBeenCalledTimes(admitted ? 1 : 0);
  }
});

test('the Labs upgrade admits a slot-signed session only while the slot is set', async () => {
  for (const extra of [...slot, {}]) {
    const room = rooms();
    const response = await handleLabsRoomUpgrade(
      upgrade(`${origin}${LABS_SOCKET_PATH}?serverId=${serverId}`),
      {
        ...base,
        ...extra,
        WORLDS_CONSOLIDATION_ENABLED: 'true',
        WORLDS_LABS_ADMISSION_SECRET: admissionSecret,
        WORLDS_LABS_ROOMS: room.binding,
      },
      async () => 'member',
      clock
    );
    const admitted = 'APP_COORDINATION_TOKEN_NEXT_SECRET' in extra;
    expect(response.status).toBe(admitted ? 409 : 401);
    expect(room.fetch).toHaveBeenCalledTimes(admitted ? 1 : 0);
  }
});

test('the hall upgrade admits a current-signed session with the slot set', async () => {
  for (const extra of slot) {
    const room = rooms();
    const response = await handleRoomUpgrade(
      upgrade(origin + ROOM_SOCKET_PATH, current),
      {
        ...base,
        ...extra,
        WORLDS_ROOM_ADMISSION_SECRET: admissionSecret,
        WORLDS_ROOMS: room.binding,
      },
      clock
    );
    expect(response.status).toBe(409);
    expect(room.fetch).toHaveBeenCalledOnce();
  }
});

test('the Labs upgrade admits a current-signed session with the slot set', async () => {
  for (const extra of slot) {
    const room = rooms();
    const response = await handleLabsRoomUpgrade(
      upgrade(`${origin}${LABS_SOCKET_PATH}?serverId=${serverId}`, current),
      {
        ...base,
        ...extra,
        WORLDS_CONSOLIDATION_ENABLED: 'true',
        WORLDS_LABS_ADMISSION_SECRET: admissionSecret,
        WORLDS_LABS_ROOMS: room.binding,
      },
      async () => 'member',
      clock
    );
    expect(response.status).toBe(409);
    expect(room.fetch).toHaveBeenCalledOnce();
  }
});
