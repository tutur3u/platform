import assert from 'node:assert/strict';
import test from 'node:test';
import '../worker-test-runtime.mjs';
import { RUN, sqlStorage } from './test-support.mjs';

const { JudgeLedger, JUDGE_CAPACITY, parseJudgeCapacity, QUICK_CLEANUPS } =
  await import('./ledger.ts');
const DAY = 24 * 60 * 60 * 1000;
const NOON = 20_000 * DAY + DAY / 2;
const FIRST = Date.UTC(2027, 0, 2);
const NEXT = Date.UTC(2027, 1, 2);
const BOTH = ['python', 'javascript'];

function readyLedger(capacity = JUDGE_CAPACITY, storage = sqlStorage()) {
  const ledger = new JudgeLedger(storage, capacity);
  ledger.setEnabled(true, NOON);
  ledger.checked(BOTH, NOON);
  return { ledger, storage };
}

test('the ceilings are five machines, 1000 starts a day and 7200 a month', () => {
  assert.deepEqual(parseJudgeCapacity({}), {
    concurrent: 5,
    startsPerDay: 1000,
    startsPerMonth: 7200,
    monthStartsOn: 2,
  });
  const lower = parseJudgeCapacity({
    JUDGE_MAX_STARTS_PER_UTC_DAY: '20',
    JUDGE_MAX_STARTS_PER_UTC_MONTH: '30',
  });
  assert.equal(lower.startsPerDay, 20);
  assert.equal(lower.startsPerMonth, 30);
  for (const env of [
    { JUDGE_MAX_STARTS_PER_UTC_DAY: '1001' },
    { JUDGE_MAX_STARTS_PER_UTC_MONTH: '7201' },
    { JUDGE_MAX_STARTS_PER_UTC_MONTH: '0' },
    { JUDGE_MONTH_STARTS_ON: '0' },
    { JUDGE_MONTH_STARTS_ON: '32' },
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
  const capacity = { ...JUDGE_CAPACITY, startsPerDay: 3 };
  const { ledger, storage } = readyLedger(capacity);
  for (const n of [1, 2, 3]) {
    ledger.take(RUN(n), true, NOON + 1, NOON);
    ledger.release(RUN(n));
  }
  const restarted = new JudgeLedger(storage, capacity);
  assert.equal(restarted.status(NOON).mode, 'daily_limit');
  const over = restarted.take(RUN(4), true, NOON + 1, NOON);
  assert.equal(over.slot, null, 'taken without a machine');
  assert.equal(restarted.status(NOON).starts, 3);
  assert.equal(restarted.status(NOON - DAY).mode, 'daily_limit');
  assert.equal(restarted.status(NOON + DAY).mode, 'ready');
});

/** Takes jobs one after another and counts the machines they were given. */
function machines(ledger, count, now, first = 1) {
  let granted = 0;
  const warnings = [];
  for (let n = first; n < first + count; n += 1) {
    const taken = ledger.take(RUN(n), true, now + 1, now);
    if (taken.slot !== null) granted += 1;
    warnings.push(...taken.warnings);
    ledger.release(RUN(n));
    ledger.reported(RUN(n));
  }
  return { granted, warnings };
}

test('half and four fifths of a day and of a month warn once each', () => {
  const { ledger } = readyLedger();
  let first = 1;
  const seen = [];
  for (let day = 0; day < 8; day += 1) {
    const { warnings } = machines(ledger, 1000, FIRST + day * DAY, first);
    first += 1000;
    if (day === 0)
      assert.deepEqual(
        warnings.map(({ starts }) => starts),
        [500, 800]
      );
    seen.push(...warnings.filter(({ period }) => period === 'month'));
  }
  assert.deepEqual(seen, [
    { period: 'month', starts: 3600, limit: 7200 },
    { period: 'month', starts: 5760, limit: 7200 },
  ]);
});

test('a month grants 7200 starts and the next month starts again', () => {
  const { ledger, storage } = readyLedger();
  let first = 1;
  let granted = 0;
  for (let day = 0; day < 9; day += 1) {
    granted += machines(ledger, 1000, FIRST + day * DAY, first).granted;
    first += 1000;
  }
  assert.equal(granted, 7200);
  const restarted = new JudgeLedger(storage, JUDGE_CAPACITY);
  const last = NEXT - 1;
  assert.equal(restarted.status(last).starts, 0, 'a new day does not help');
  assert.equal(restarted.status(last).mode, 'monthly_limit');
  assert.equal(restarted.takeCheck(last + 1, last), undefined);
  restarted.setEnabled(false, last);
  restarted.setEnabled(true, last);
  restarted.checked(BOTH, last);
  assert.equal(restarted.status(last).mode, 'monthly_limit', 'nor a restart');
  assert.equal(restarted.status(NEXT).mode, 'ready');
  assert.equal(machines(restarted, 1, NEXT, first).granted, 1);
  assert.equal(restarted.status(NEXT).startsThisMonth, 1);
  assert.equal(
    restarted.status(last).startsThisMonth,
    1,
    'a clock reversal opens no old month'
  );
});

test('a month may begin on another day than the first', () => {
  const at = (month, day) => Date.UTC(2027, month, day);
  for (const [monthStartsOn, last, next] of [
    [15, at(1, 15) - 1, at(1, 15)],
    [1, at(1, 1) - 1, at(1, 1)],
    // February has no 31st, so its last day begins the month.
    [31, at(1, 28) - 1, at(1, 28)],
    [31, at(2, 31) - 1, at(2, 31)],
  ]) {
    const capacity = { ...JUDGE_CAPACITY, startsPerMonth: 2, monthStartsOn };
    const { ledger } = readyLedger(capacity);
    assert.equal(machines(ledger, 3, last - DAY).granted, 2);
    assert.equal(ledger.status(last).mode, 'monthly_limit');
    assert.equal(ledger.status(last).monthEndsAt, next);
    assert.equal(ledger.status(next).mode, 'ready');
  }
});

test('moving the first day back does not open a used month again', () => {
  const capacity = { ...JUDGE_CAPACITY, startsPerMonth: 2 };
  const { ledger, storage } = readyLedger(capacity);
  const now = Date.UTC(2027, 0, 10);
  machines(ledger, 2, now);
  const moved = new JudgeLedger(storage, { ...capacity, monthStartsOn: 20 });
  assert.equal(moved.status(now).mode, 'monthly_limit');
  assert.equal(moved.status(Date.UTC(2027, 0, 25)).mode, 'monthly_limit');
  assert.equal(moved.status(Date.UTC(2027, 1, 20)).mode, 'ready');
});

test('a machine counts as stuck after 30 minutes and until it is gone', () => {
  const { ledger } = readyLedger();
  ledger.take(RUN(1), true, NOON + 1, NOON);
  ledger.take(RUN(2), false, NOON + 1, NOON);
  ledger.reported(RUN(1));
  assert.equal(ledger.status(NOON + 1_799_999).stuck, 0);
  assert.equal(ledger.status(NOON + 1_800_000).stuck, 1, 'only the machine');
  ledger.release(RUN(1));
  assert.equal(ledger.status(NOON + 1_800_000).stuck, 0);
});

test('a check counts towards the month too', () => {
  const { ledger } = readyLedger();
  ledger.jobFaulted(NOON);
  assert.ok(ledger.takeCheck(NOON + DAY, NOON + 300_000));
  assert.equal(ledger.status(NOON).startsThisMonth, 1);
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
