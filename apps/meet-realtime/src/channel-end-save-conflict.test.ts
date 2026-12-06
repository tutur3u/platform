import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './channel-end-flush-fixture';

type Room = ReturnType<typeof fixture>;
/** The final-save delay an end save refused as the first attempt reserves. */
const FIRST_FINAL_DELAY_MS = 30_000;
/** The failure backoff after n failed requests: 20 s, 40 s, then a minute. */
const backoff = (failures: number) =>
  Math.min(60_000, 10_000 * 2 ** Math.min(failures, 3));

/**
 * An editor types while Docs holds an edit made outside the meeting, so the
 * editing-time save is refused with a 409.
 */
async function refusedWhileEditing(f: Room, ttlSeconds = 300) {
  f.platform.docsAutosave();
  const socket = await f.join('editor', ttlSeconds);
  f.type(socket, ' checkpoint');
  await f.runFor(2_000);
  assert.deepEqual(f.platform.statuses, [409]);
  assert.equal(f.values.get('metadata').checkpointStatus, 'conflict');
  return socket;
}

/** Every gap between requests waits out the failure backoff before it. */
function assertSpaced(f: Room) {
  f.platform.times.slice(1).forEach((at, index) => {
    const gap = at - f.platform.times[index]!;
    assert.ok(
      gap >= backoff(index + 1),
      `request ${index + 1} came ${gap} ms after the one before it`
    );
  });
}

test('the last editor leaving after the conflict clears saves the refused content without an edit', async () => {
  const f = fixture();
  try {
    const socket = await refusedWhileEditing(f);
    f.platform.docsRestore();
    f.leave(socket);
    await f.runFor(5_000);
    assert.deepEqual(f.platform.statuses, [409, 200]);
    assert.equal(f.platform.hashes[1], f.platform.hashes[0]);
    assert.match(f.platform.docsRead(), /checkpoint/);
    assert.equal(f.values.get('metadata').checkpointStatus, 'saved');
  } finally {
    f.close();
  }
});

test('while the conflict stays, the end save resends the refused content once and stops', async () => {
  const f = fixture();
  try {
    const socket = await refusedWhileEditing(f);
    f.leave(socket);
    await f.runFor(3_600_000);
    assert.deepEqual(f.platform.statuses, [409, 409]);
    assert.equal(f.alarmAt(), null);
    assert.equal(f.values.get('metadata').checkpointStatus, 'conflict');
    assert.doesNotMatch(f.platform.docsRead(), /checkpoint/);
  } finally {
    f.close();
  }
});

test('an editor who stays saves the refused content on the next checkpoint once the conflict clears', async () => {
  const f = fixture();
  try {
    const socket = await refusedWhileEditing(f, 3_600);
    f.platform.docsRestore();
    await f.runFor(backoff(1));
    assert.deepEqual(f.platform.statuses, [409, 200]);
    assert.match(f.platform.docsRead(), /checkpoint/);
    assert.equal(f.values.get('metadata').checkpointStatus, 'saved');
    f.leave(socket);
  } finally {
    f.close();
  }
});

test('while the conflict stays, an editor who stays resends on the failure backoff and Docs keeps its edit', async () => {
  const f = fixture();
  try {
    const socket = await refusedWhileEditing(f, 3_600);
    await f.runFor(600_000);
    assertSpaced(f);
    assert.ok(f.platform.requests >= 10, `${f.platform.requests} requests`);
    assert.ok(f.platform.statuses.every((status) => status === 409));
    assert.doesNotMatch(f.platform.docsRead(), /checkpoint/);
    f.leave(socket);
  } finally {
    f.close();
  }
});

test('after a refused end save, rejoins do not hurry the retry, and an editor back saves once the conflict clears', async () => {
  const f = fixture();
  try {
    f.platform.docsAutosave();
    const first = await f.join();
    f.type(first, ' checkpoint');
    f.leave(first);
    await f.runFor(1_000);
    assert.deepEqual(f.platform.statuses, [409]);
    for (let i = 0; i < 10; i++) {
      const socket = await f.join();
      await f.runFor(1_500);
      f.leave(socket);
      await f.runFor(500);
    }
    assert.equal(f.platform.requests, 1);
    f.platform.docsRestore();
    const back = await f.join('editor', 3_600);
    await f.runFor(FIRST_FINAL_DELAY_MS);
    assert.deepEqual(f.platform.statuses, [409, 200]);
    assert.ok(
      f.platform.times[1]! - f.platform.times[0]! >= FIRST_FINAL_DELAY_MS
    );
    assert.match(f.platform.docsRead(), /checkpoint/);
    f.leave(back);
  } finally {
    f.close();
  }
});
