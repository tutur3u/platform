import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  begin,
  finish,
  initial,
  minute,
  pause,
  remaining,
  resume,
  skip,
  standard,
  validPlan,
  validSettings,
  type Pomodoro,
} from '../src/shared/pomodoro.ts';

const start = new Date(2026, 11, 29, 23, 50).getTime();
const run = (plan = initial(), at = start): Pomodoro =>
  begin(plan, at, randomUUID(), true, plan.settings);

test('reopen mid-focus, wake several days late and record only the planned block', () => {
  const opened = JSON.parse(JSON.stringify(run())) as Pomodoro;
  assert.ok(validPlan(opened));
  assert.equal(remaining(opened, start + 7 * minute), 18 * minute);
  assert.equal(finish(opened, start + 24 * minute), null);
  const wake = start + 3 * 1440 * minute;
  const result = finish(opened, wake);
  assert.equal(result?.credit?.ended, start + 25 * minute);
  assert.equal(result?.credit?.starts.length, 25);
  assert.equal(result?.next.phase, 'short');
  assert.equal(result?.next.run, null);
  assert.equal(finish(result!.next, wake), null);
});

test('rollback never creates extra time and a forward jump never adds extra minutes', () => {
  const plan = run();
  assert.equal(remaining(plan, start - minute), 25 * minute);
  assert.equal(remaining(plan, start + 90 * minute), 0);
  assert.equal(finish(plan, start + 90 * minute)?.credit?.used, 25 * minute);
});

test('pause and reopen preserve the fraction of the minute that has been worked', () => {
  const stopped = pause(run(), start + minute / 2);
  assert.ok(validPlan(stopped));
  assert.equal(remaining(stopped, start + 300 * minute), 24.5 * minute);
  const continued = resume(
    JSON.parse(JSON.stringify(stopped)),
    start + 40 * minute
  );
  const result = finish(continued, start + 64.5 * minute);
  assert.equal(result?.credit?.starts[0], start);
  assert.equal(result?.credit?.starts[1], start + 40.5 * minute);
  assert.equal(result?.credit?.starts.length, 25);
  assert.equal(result?.credit?.id, stopped.run?.id);
});

test('skip and reset discard partial work, and breaks never produce credit', () => {
  const plan = run();
  const skipped = skip(plan);
  assert.ok(validPlan(skipped));
  assert.equal(skipped.completed, 0);
  assert.equal(finish(skipped, start + 30 * minute), null);
  assert.equal(finish(run(skipped), start + 5 * minute)?.credit, null);
  assert.equal(finish(initial(plan.settings), start + 90 * minute), null);
});

test('short and long breaks use configured lengths and require a separate start', () => {
  const settings = { focus: 3, short: 1, long: 6, cycles: 2 };
  const one = finish(run(initial(settings)), start + 3 * minute)!;
  assert.equal(one.next.phase, 'short');
  assert.equal(remaining(one.next, start), minute);
  const two = finish(run(skip(one.next)), start + 3 * minute)!;
  assert.equal(two.next.phase, 'long');
  assert.equal(remaining(two.next, start), 6 * minute);
  assert.deepEqual(finish(run(two.next), start + 6 * minute), {
    next: initial(settings),
    credit: null,
  });
});

test('reject invalid config, forged persisted state and overlapping starts', () => {
  for (const v of [0, -1, 121, '25', 1.4, Infinity, null, undefined])
    assert.equal(validSettings({ ...standard, focus: v }), false);
  assert.equal(validSettings({ ...standard, cycles: 13 }), false);
  assert.equal(validSettings({ ...standard, id: 'forged' }), false);
  const plan = run();
  assert.throws(() => run(plan));
  assert.equal(
    validPlan({ ...plan, run: { ...plan.run!, used: 5 * minute } }),
    false
  );
  assert.throws(() => pause(plan, start + 30 * minute));
});
