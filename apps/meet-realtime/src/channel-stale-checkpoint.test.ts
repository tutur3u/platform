import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './channel-end-flush-fixture';

type Room = ReturnType<typeof fixture>;

/**
 * Another writer stored a newer revision of the meeting document, so the
 * room's next checkpoint carries a stale version.
 */
async function staleRoom(f: Room, ttlSeconds = 300) {
  f.platform.db.revision = 10;
  const socket = await f.join('editor', ttlSeconds);
  f.type(socket, ' unsaved');
  await f.runFor(2_000);
  assert.equal(f.platform.requests, 1);
  return socket;
}

/** The room keeps its content, says conflict and never says saved. */
function assertKeptAsConflict(f: Room) {
  const metadata = f.values.get('metadata');
  assert.equal(metadata.checkpointStatus, 'conflict');
  assert.equal(metadata.savedHash, undefined);
  assert.doesNotMatch(f.platform.docsRead(), /unsaved/);
}

for (const [name, setup] of [
  ['refuses a stale version', (_: Room) => undefined],
  [
    'answers a stale version without writing',
    (f: Room) => {
      f.platform.staleWithoutWrite = true;
    },
  ],
] as const) {
  test(`when the platform ${name}, the room keeps its content as a conflict`, async () => {
    const f = fixture();
    try {
      setup(f);
      const socket = await staleRoom(f);
      assertKeptAsConflict(f);
      f.leave(socket);
      await f.runFor(3_600_000);
      // The end save resends once and stops, as after any conflict.
      assert.equal(f.platform.requests, 2);
      assert.equal(f.alarmAt(), null);
      assertKeptAsConflict(f);
    } finally {
      f.close();
    }
  });

  test(`when the platform ${name}, an editor who stays resends at most once a minute`, async () => {
    const f = fixture();
    try {
      setup(f);
      const socket = await staleRoom(f, 3_600);
      await f.runFor(600_000);
      const gaps = f.platform.times
        .slice(1)
        .map((at, i) => at - f.platform.times[i]!);
      assert.ok(
        gaps.every((gap) => gap >= 20_000),
        `gaps ${gaps}`
      );
      assert.ok(f.platform.requests <= 12, `${f.platform.requests} requests`);
      assertKeptAsConflict(f);
      f.leave(socket);
    } finally {
      f.close();
    }
  });
}
