const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { runChecks } = require('./run-checks.js');
const {
  commandDeadline,
  queueReason,
  restrictedHost,
  typeCheckLimits,
  verdict,
} = require('./hook-limits.js');

const result = (status, reason) => ({
  status,
  reason,
  detail: `${reason} detail`,
  step: { id: 'type-check' },
});

test('a skipped or timed-out check never reports a pass', () => {
  const cases = [
    // [options, reason, exit code]
    [{}, 'host', 1],
    [{}, 'timeout', 1],
    [{ hook: true }, 'timeout', 1],
    [{ hook: true }, 'host', 0],
    [{ commitHook: true }, 'cold', 0],
    [{ commitHook: true }, 'timeout', 0],
    [{ commitHook: true }, 'host', 0],
  ];
  for (const [options, reason, exitCode] of cases) {
    const outcome = verdict(
      [result('pass'), result('unchecked', reason)],
      options,
      '1.0'
    );
    assert.equal(outcome.exitCode, exitCode, JSON.stringify([options, reason]));
    assert.match(outcome.lines.join('\n'), /INCOMPLETE, not a pass/);
    assert.ok(outcome.lines[0].includes(`${reason} detail`));
    assert.doesNotMatch(outcome.lines.join('\n'), /all passed/);
    assert.equal(
      outcome.lines.some((line) =>
        line.includes('Run `bun check:changed --only type-check`')
      ),
      options.hook === true && exitCode === 1
    );
  }
});

test('a failure blocks every caller, also beside a skipped check', () => {
  for (const options of [{}, { hook: true }, { commitHook: true }]) {
    const outcome = verdict(
      [result('fail'), result('unchecked', 'cold')],
      options,
      '1.0'
    );
    assert.equal(outcome.exitCode, 1);
    assert.match(outcome.lines[0], /1 failed/);
  }
  assert.deepEqual(verdict([result('pass')], {}, '1.0'), {
    exitCode: 0,
    lines: ['check:changed: all passed in 1.0s.'],
  });
});

test('only commits are limited to warm caches, and both hooks have a time limit', () => {
  const commit = typeCheckLimits({ commitHook: true }, null);
  const push = typeCheckLimits({ hook: true }, null);
  assert.equal(commit.warmOnly, true);
  assert.equal(push.warmOnly, undefined);
  assert.ok(commit.timeoutMs < push.timeoutMs);
  assert.deepEqual(typeCheckLimits({}, null), { host: null });
  assert.equal(typeCheckLimits({ hook: true }, null, 5).startedAt, 5);
});

test('the hub is recognised by hostname or host id', () => {
  assert.ok(restrictedHost('Mac-Mini-M4.local'));
  assert.ok(restrictedHost('other', { TTR_HOST_ID: 'm4' }));
  assert.equal(restrictedHost('other', {}), null);
});

test('a commit does not join a busy validation queue', () => {
  const free = { enabled: true, occupied: [1], effectiveLanes: 2, waiting: [] };
  assert.equal(queueReason(free), null);
  assert.ok(queueReason({ ...free, waiting: [1] }));
  assert.ok(queueReason({ ...free, occupied: [1, 2] }));
  assert.equal(queueReason({ ...free, enabled: false, waiting: [1] }), null);
  assert.equal(queueReason(undefined), null);
});

test('a commit stops at its limit, continues, and says what was not checked', () => {
  assert.equal(commandDeadline({ commitHook: true }, 1_000), 61_000);
  assert.equal(commandDeadline({ hook: true }, 1_000), undefined);

  const step = (id, code) => ({
    id,
    label: id,
    command: process.execPath,
    args: ['-e', code],
  });
  const logs = [];
  const started = Date.now();
  const results = runChecks(
    [step('oxlint', 'setTimeout(() => {}, 60_000)'), step('oxfmt', '')],
    { root: __dirname, spawn: spawnSync, deadline: started + 300 },
    (line) => logs.push(line)
  );
  assert.ok(Date.now() - started < 10_000);
  assert.deepEqual(
    results.map(({ status, reason }) => [status, reason]),
    [
      ['unchecked', 'timeout'],
      ['unchecked', 'timeout'],
    ]
  );
  assert.match(logs[0], /^NOT CHECKED oxlint .*time limit/);

  const outcome = verdict(
    [...results, result('unchecked', 'timeout')],
    { commitHook: true },
    '60.0'
  );
  assert.equal(outcome.exitCode, 0);
  assert.match(outcome.lines[0], /INCOMPLETE, not a pass/);
  assert.equal(
    outcome.lines[1],
    'oxlint, oxfmt, types NOT checked. The commit continues; the push or CI checks them.'
  );
  // A failure still blocks and never says that the commit continues.
  const failed = verdict(
    [result('fail'), ...results],
    { commitHook: true },
    '60.0'
  );
  assert.equal(failed.exitCode, 1);
  assert.doesNotMatch(failed.lines.join('\n'), /commit continues/);
});
