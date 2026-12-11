import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reserveRefresh } from './activity-fence.ts';

const hour = 3_600_000;

test('the disabled fence rejects even a fresh scheduled event', () => {
  assert.equal(reserveRefresh(false, hour, hour), null);
});

test('a durable reservation blocks duplicate delivery after restart', () => {
  const reserved = reserveRefresh(true, hour, hour);
  assert.deepEqual(reserved, { slot: 1, failures: 1 });
  assert.equal(
    reserveRefresh(true, hour, hour + 1, reserved ?? undefined),
    null
  );
  assert.equal(reserveRefresh(true, hour, 2 * hour), null);
});

const at = (slot: number, previous: Parameters<typeof reserveRefresh>[3]) =>
  reserveRefresh(true, slot * hour, slot * hour, previous);

test('three failed attempts slow the schedule to one probe every six hours', () => {
  let attempt = reserveRefresh(true, hour, hour);
  for (const slot of [2, 3]) attempt = at(slot, attempt ?? undefined);
  assert.deepEqual(attempt, { slot: 3, failures: 3 });
  for (const slot of [4, 5, 6, 7, 8])
    assert.equal(at(slot, attempt ?? undefined), null);
  const probe = at(9, attempt ?? undefined);
  assert.deepEqual(probe, { slot: 9, failures: 4 });
  // A failed probe closes the fence for another six hours.
  assert.equal(at(14, probe ?? undefined), null);
  assert.deepEqual(at(15, probe ?? undefined), { slot: 15, failures: 5 });
});

test('a successful run restores the hourly schedule', () => {
  assert.deepEqual(at(10, { slot: 9, failures: 0 }), {
    slot: 10,
    failures: 1,
  });
});

test('the disabled fence stays shut however long it has waited', () => {
  assert.equal(
    reserveRefresh(false, 99 * hour, 99 * hour, { slot: 3, failures: 3 }),
    null
  );
});
