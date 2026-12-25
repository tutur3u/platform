import assert from 'node:assert/strict';
import test from 'node:test';
import '../worker-test-runtime.mjs';
import { RUN, sqlStorage } from './test-support.mjs';

const { JudgeLedger, JUDGE_CAPACITY, parseJudgeCapacity, QUICK_CLEANUPS } =
  await import('./ledger.ts');
const DAY = 24 * 60 * 60 * 1000;
const NOON = 20_000 * DAY + DAY / 2;
const BOTH = ['python', 'javascript'];

function readyLedger(capacity = JUDGE_CAPACITY, storage = sqlStorage()) {
  const ledger = new JudgeLedger(storage, capacity);
  ledger.setEnabled(true, NOON);
  ledger.checked(BOTH, NOON);
  return { ledger, storage };
}

test('the ceilings are five machines, 500 starts and a warning at 250', () => {
  assert.deepEqual(parseJudgeCapacity({}), {
    concurrent: 5,
    startsPerDay: 500,
    warnAt: 250,
  });
  assert.equal(
    parseJudgeCapacity({ JUDGE_MAX_STARTS_PER_UTC_DAY: '20' }).warnAt,
    20
  );
  for (const env of [
    { JUDGE_MAX_STARTS_PER_UTC_DAY: '501' },
    { JUDGE_MAX_CONCURRENT: '6' },
    { JUDGE_MAX_CONCURRENT: '0' },
    { JUDGE_MAX_CONCURRENT: 'many' },
  ])
    assert.throws(() => parseJudgeCapacity(env));
});

test('it starts paused, then unchecked, and is ready only after a check', () => {
  const ledger = new JudgeLedger(sqlStorage(), JUDGE_CAPACITY);
  assert.equal(ledger.status(NOON).mode, 'paused');
  assert.equal(ledger.takeCheck(NOON + 1, NOON), undefined);
  assert.equal(ledger.setEnabled(true, NOON), true);
  assert.equal(ledger.setEnabled(true, NOON), false);
  assert.equal(ledger.status(NOON).mode, 'unchecked');
  const check = ledger.takeCheck(NOON + 1000, NOON);
  assert.equal(check.slot, 0);
  assert.equal(ledger.status(NOON).starts, 1, 'a check costs a start');
  assert.equal(
    ledger.takeCheck(NOON + 1000, NOON + 1),
    undefined,
    'not due again while it runs'
  );
  ledger.checked(BOTH, NOON);
  assert.equal(ledger.status(NOON).mode, 'ready');
  ledger.setEnabled(false, NOON);
  ledger.setEnabled(true, NOON);
  assert.equal(ledger.status(NOON).mode, 'unchecked');
});

test('at most five jobs hold a machine, and each slot is used once', () => {
  const { ledger } = readyLedger();
  const slots = [1, 2, 3, 4, 5].map(
    (n) => ledger.take(RUN(n), true, NOON + 1, NOON).slot
  );
  assert.deepEqual(slots, [0, 1, 2, 3, 4]);
  assert.equal(ledger.hasFreeSlot(), false);
  assert.equal(ledger.take(RUN(6), true, NOON + 1, NOON).slot, null);
  ledger.release(RUN(3));
  assert.equal(ledger.take(RUN(7), true, NOON + 1, NOON).slot, 2);
  assert.equal(ledger.status(NOON).starts, 6);
});

test('the start is stored first, so a restart cannot reset the budget', () => {
  const capacity = { concurrent: 5, startsPerDay: 3, warnAt: 2 };
  const { ledger, storage } = readyLedger(capacity);
  const warnings = [1, 2, 3].map((n) => {
    const { warn } = ledger.take(RUN(n), true, NOON + 1, NOON);
    ledger.release(RUN(n));
    return warn;
  });
  assert.deepEqual(warnings, [false, true, false], 'one warning a day');
  const restarted = new JudgeLedger(storage, capacity);
  assert.equal(restarted.status(NOON).mode, 'daily_limit');
  const over = restarted.take(RUN(4), true, NOON + 1, NOON);
  assert.equal(over.slot, null, 'taken without a machine');
  assert.equal(restarted.status(NOON).starts, 3);
  assert.equal(restarted.status(NOON - DAY).mode, 'daily_limit');
  assert.equal(restarted.status(NOON + DAY).mode, 'ready');
});

test('a run is never taken twice, also after it is finished', () => {
  const { ledger } = readyLedger();
  assert.ok(ledger.take(RUN(1), true, NOON + 1000, NOON));
  assert.equal(ledger.take(RUN(1), true, NOON + 1000, NOON), undefined);
  ledger.release(RUN(1));
  ledger.reported(RUN(1));
  assert.equal(ledger.take(RUN(1), true, NOON + 1000, NOON), undefined);
  assert.equal(ledger.status(NOON).starts, 1);
  assert.deepEqual(ledger.unfinished(), []);
});

test('a failed check ends service until one passes', () => {
  const { ledger } = readyLedger();
  assert.equal(ledger.checked([], NOON), true);
  assert.equal(ledger.status(NOON).mode, 'unchecked');
  assert.equal(ledger.checked([], NOON), false, 'reported once');
  assert.equal(ledger.checked(BOTH, NOON), false);
  assert.equal(ledger.status(NOON).mode, 'ready');
});

test('faulting jobs only bring the check forward, one in five minutes', () => {
  const { ledger } = readyLedger();
  for (let job = 0; job < 5; job += 1) ledger.jobFaulted(NOON + 1000);
  assert.equal(ledger.status(NOON).mode, 'ready');
  assert.equal(ledger.status(NOON).faults, 0);
  assert.equal(ledger.takeCheck(NOON + 400_000, NOON + 299_999), undefined);
  const check = ledger.takeCheck(NOON + 400_000, NOON + 300_000);
  assert.ok(check);
  ledger.jobFaulted(NOON + 301_000);
  assert.equal(
    ledger.takeCheck(NOON + 500_000, NOON + 399_000),
    undefined,
    'one check at a time'
  );
  ledger.release(check.runId);
  ledger.checked(BOTH, NOON + 399_000);
  assert.equal(ledger.takeCheck(NOON + DAY, NOON + 900_000), undefined);
  ledger.jobFaulted(NOON + 900_000);
  assert.ok(ledger.takeCheck(NOON + DAY, NOON + 900_000), 'at once');
});

test('faulting jobs do not shorten the waits after failed checks', () => {
  const { ledger } = readyLedger();
  for (let n = 0; n < 3; n += 1) ledger.checked(['python'], NOON);
  ledger.jobFaulted(NOON);
  assert.equal(ledger.takeCheck(NOON + DAY, NOON + 1_799_999), undefined);
  assert.ok(ledger.takeCheck(NOON + DAY, NOON + 1_800_000));
});

test('it is blocked only while every slot is stuck', () => {
  const { ledger } = readyLedger();
  for (let n = 1; n <= 5; n += 1) ledger.take(RUN(n), true, NOON + 1, NOON);
  const fail = (run) => {
    for (let n = 0; n < QUICK_CLEANUPS; n += 1) ledger.attempt(run);
  };
  [1, 2, 3, 4].forEach((n) => fail(RUN(n)));
  assert.equal(ledger.status(NOON).mode, 'ready');
  fail(RUN(5));
  assert.equal(ledger.status(NOON).mode, 'blocked');
  ledger.release(RUN(2));
  assert.equal(ledger.status(NOON).mode, 'ready');
});

test('checks that keep failing are retried ever more slowly', () => {
  const ledger = new JudgeLedger(sqlStorage(), JUDGE_CAPACITY);
  ledger.setEnabled(true, NOON);
  let checks = 0;
  for (let now = NOON; now < NOON + DAY / 2; now += 60_000) {
    const check = ledger.takeCheck(now + 1000, now);
    if (!check) continue;
    checks += 1;
    ledger.release(check.runId);
    ledger.checked([], now);
  }
  assert.ok(checks >= 12 && checks <= 16, `${checks} checks in half a day`);
});

test('a half-passed check offers only the language that passed', () => {
  const { ledger } = readyLedger();
  ledger.checked(['python'], NOON);
  assert.deepEqual(ledger.status(NOON).languages, ['python']);
  assert.ok(ledger.takeCheck(NOON + DAY, NOON + 60_000), 'checked again soon');
});

test('storage holds no more than ids, counters and times', () => {
  const { ledger, storage } = readyLedger();
  ledger.take(RUN(1), true, NOON + 1000, NOON);
  const columns = storage
    .query('SELECT name FROM pragma_table_info(?)', 'judge_runs')
    .map(({ name }) => name);
  assert.deepEqual(columns, [
    'run_id',
    'slot',
    'taken_at',
    'expires_at',
    'delivered',
    'reported',
    'attempts',
  ]);
});
