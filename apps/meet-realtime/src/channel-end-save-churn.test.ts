import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture, START } from './channel-end-flush-fixture';
import { FINAL_SAVE_ATTEMPTS } from './channel-room-do';

type Room = ReturnType<typeof fixture>;
/** How long a churning editor stays, and how long it is gone, per cycle. */
const STAY_MS = 1_500;
const AWAY_MS = 500;
const CHURN_MS = 180_000;
/** One request per minute while saves fail, past the final-save budget. */
const SAVE_BOUND_WAIT_MS = 60_000;

/** The most requests a failing room may send in `elapsed` milliseconds. */
const saveBound = (elapsed: number) =>
  FINAL_SAVE_ATTEMPTS + Math.ceil(elapsed / SAVE_BOUND_WAIT_MS) + 1;

/** An editor joins, types, stays briefly and leaves, until `ms` have passed. */
async function churn(f: Room, ms: number) {
  const end = Date.now() + ms;
  for (let i = 0; Date.now() < end; i++) {
    const socket = await f.join();
    f.type(socket, ` ${i}`);
    await f.runFor(STAY_MS);
    f.leave(socket);
    await f.runFor(AWAY_MS);
  }
}

/** The meeting ends once, so the final save has started and failed. */
async function endedMeeting(f: Room) {
  const socket = await f.join();
  f.type(socket, ' notes');
  f.leave(socket);
  await f.runFor(1_000);
  assert.equal(f.platform.requests, 1);
}

for (const [name, fail] of [
  [
    'the platform is down',
    (f: Room) => {
      f.platform.down = true;
    },
  ],
  ['the Document conflicts', (f: Room) => f.platform.docsAutosave()],
] as const) {
  test(`while ${name}, editors rejoining for three minutes stay within the save bound`, async () => {
    const f = fixture();
    try {
      const start = Date.now();
      fail(f);
      await churn(f, CHURN_MS);
      const elapsed = Date.now() - start;
      assert.ok(
        f.platform.requests <= saveBound(elapsed),
        `${f.platform.requests} requests in ${elapsed} ms`
      );
    } finally {
      f.close();
    }
  });

  test(`while ${name}, an editor who stays does not let another editor's rejoins add saves`, async () => {
    const f = fixture();
    try {
      const start = Date.now();
      fail(f);
      await endedMeeting(f);
      const stays = await f.join();
      f.type(stays, ' stays');
      await churn(f, CHURN_MS);
      const elapsed = Date.now() - start;
      assert.ok(
        f.platform.requests <= saveBound(elapsed),
        `${f.platform.requests} requests in ${elapsed} ms`
      );
      f.leave(stays);
    } finally {
      f.close();
    }
  });
}

test('after a conflict, editors rejoining or staying send nothing until the content changes', async () => {
  const f = fixture();
  try {
    f.platform.docsAutosave();
    await endedMeeting(f);
    assert.equal(f.platform.conflicts, 1);
    assert.equal(f.values.get('metadata').checkpointStatus, 'conflict');
    for (let i = 0; i < 20; i++) {
      const socket = await f.join();
      await f.runFor(STAY_MS);
      f.leave(socket);
      await f.runFor(AWAY_MS);
    }
    const stays = await f.join('editor', 3_600);
    await f.runFor(600_000);
    assert.equal(f.platform.requests, 1);
    // New content is worth another request on the editing schedule.
    f.type(stays, ' revised');
    await f.runFor(SAVE_BOUND_WAIT_MS * 2);
    assert.equal(f.platform.requests, 2);
    f.leave(stays);
  } finally {
    f.close();
  }
});

test('an editor with a short ticket back after failed end saves gets the save a minute after the last one', async () => {
  // Slow alarm reads let the join's ticket-expiry update overlap the save's.
  const f = fixture(undefined, { storageTicks: 2 });
  try {
    f.platform.down = true;
    // The ticket lapsing ends the meeting; end saves fail at 60 s and 90 s,
    // and the next is reserved for 210 s.
    await f.join('editor', 60);
    await f.runFor(98_768);
    assert.deepEqual(f.platform.times, [START + 60_000, START + 90_000]);
    // A returning editor whose ticket lapses at 158 s must not push the
    // pulled-in save back to that lapse.
    await f.join('editor', 60);
    await f.runFor(51_232);
    assert.deepEqual(f.platform.times.slice(2), [START + 150_000]);
  } finally {
    f.close();
  }
});

test('an editor back after the end-save budget is spent gets a due save without typing', async () => {
  const f = fixture();
  try {
    f.platform.down = true;
    await endedMeeting(f);
    await f.runFor(3_600_000);
    assert.equal(f.platform.requests, 5);
    // The first returning editor pulls a save in and its ticket lapses as
    // the next one comes due, leaving no alarm pending.
    await f.join('editor', 60);
    await f.runFor(60_000);
    assert.deepEqual(f.platform.times.slice(5), [START + 3_602_000]);
    // The next editor joins with that save due; it must not wait for typing.
    await f.join('editor', 60);
    await f.runFor(2_000);
    assert.deepEqual(f.platform.times.slice(6), [START + 3_662_000]);
  } finally {
    f.close();
  }
});

test('a failed write of the final-save reservation spends no request and no attempt', async () => {
  const f = fixture();
  try {
    const socket = await f.join();
    f.type(socket, ' kept');
    f.failNextPut((key) => key === 'metadata');
    f.leave(socket);
    await assert.rejects(f.runFor(1_000), /Storage write failed/);
    assert.equal(f.platform.requests, 0);
    assert.equal(f.values.get('metadata').checkpointRetry, undefined);
    assert.equal(f.values.get('metadata').endSaveAt, undefined);
    // The runtime retries a failed alarm.
    await f.room.alarm();
    assert.equal(f.platform.requests, 1);
    assert.equal(f.platform.docsRead(), 'Agenda kept');
    assert.equal(f.values.get('metadata').checkpointRetry, undefined);
  } finally {
    f.close();
  }
});

test('a failed write while an editor rejoins keeps the attempt count and the join can be retried', async () => {
  const f = fixture();
  try {
    f.platform.down = true;
    await endedMeeting(f);
    await f.runFor(30_000);
    assert.equal(f.platform.requests, 2);
    assert.equal(f.values.get('metadata').checkpointRetry.attempts, 2);
    // Long after the last request, an editor's return pulls the next save in.
    await f.runFor(69_000);
    f.failNextPut((key) => key === 'metadata');
    await assert.rejects(f.join(), /Storage write failed/);
    assert.equal(f.sockets.length, 0);
    await f.runFor(2_000);
    assert.equal(f.platform.requests, 2);
    const socket = await f.join();
    await f.runFor(2_000);
    assert.equal(f.platform.requests, 3);
    const stored = f.values.get('metadata');
    assert.equal(stored.checkpointRetry.attempts, 2);
    assert.equal(stored.editSaveAt, f.platform.times[2]);
    f.leave(socket);
  } finally {
    f.close();
  }
});
