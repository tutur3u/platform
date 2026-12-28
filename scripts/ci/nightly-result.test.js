const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { evaluateNightly, nightlyRun } = require('./nightly-result');

function fixture() {
  const result = {
    status: 'failed',
    errors: [
      {
        message:
          'Error: expect(locator).toBeVisible() failed\nExpected: visible\nReceived: hidden',
      },
    ],
  };
  const entry = {
    projectName: 'chromium',
    status: 'unexpected',
    expectedStatus: 'passed',
    results: [result],
  };
  const spec = {
    file: 'auth.spec.ts',
    line: 15,
    column: 3,
    title: 'login',
    tests: [entry],
  };
  const report = {
    errors: [],
    suites: [{ specs: [spec] }],
    stats: { expected: 0, unexpected: 1, skipped: 0, flaky: 0 },
  };
  return { plan: structuredClone(report), report, entry, result };
}

test('nightly names completed assertions and accepts clean execution', () => {
  const { plan, report, entry, result } = fixture();
  assert.deepEqual(evaluateNightly(plan, report, 1), ['auth.spec.ts:15 login']);
  result.status = 'passed';
  result.errors = [];
  entry.status = 'expected';
  report.stats.expected = 1;
  report.stats.unexpected = 0;
  assert.deepEqual(evaluateNightly(plan, report, 0), []);
});

test('nightly refuses incomplete, interrupted and infrastructure results', () => {
  const { plan, report, entry, result } = fixture();
  const refused = () => assert.throws(() => evaluateNightly(plan, report, 1));
  assert.throws(() => evaluateNightly(plan, report, 0));
  report.errors.push({ message: 'setup failed' });
  refused();
  report.errors = [];
  report.stats.unexpected++;
  refused();
  report.stats.unexpected--;
  for (const status of ['interrupted', 'timedOut', 'skipped']) {
    result.status = status;
    refused();
  }
  result.status = 'failed';
  result.errors[0].message = 'browser closed';
  refused();
  entry.results = [];
  refused();
  report.suites = [];
  refused();
  plan.suites = [];
  assert.throws(() => evaluateNightly(plan, report, 0), /Empty/);
});

test('nightly rejects an entirely skipped selection', () => {
  const { plan, report, entry, result } = fixture();
  result.status = entry.status = entry.expectedStatus = 'skipped';
  report.stats.unexpected = 0;
  report.stats.skipped = 1;
  assert.throws(() => evaluateNightly(plan, report, 0), /No nightly/);
});

test('provisioning, stale or corrupt JSON and signals cannot pass', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightly-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'results.json');
  const summary = path.join(dir, 'summary');
  const { plan, report } = fixture();
  fs.writeFileSync(file, JSON.stringify(report));
  const nightly = nightlyRun(file, summary);
  assert.throws(() => nightly.finish());
  const invoke = (run) =>
    nightly.wrap(run, JSON.stringify(plan))('bunx', ['playwright', 'test']);
  await assert.rejects(
    invoke(async () => {}),
    /ENOENT/
  );
  await assert.rejects(invoke(async () => fs.writeFileSync(file, '{')));
  const failed = (exitCode) => async () => {
    fs.writeFileSync(file, JSON.stringify(report));
    throw Object.assign(new Error('exit'), { exitCode });
  };
  await assert.rejects(invoke(failed(null)), /exit/);
  await assert.rejects(invoke(failed(143)), /exit/);
  assert.throws(() => nightly.finish());
  await invoke(failed(1));
  nightly.finish();
  assert.match(fs.readFileSync(summary, 'utf8'), /auth.spec.ts:15 login/);
});

test('custom descriptions preserve mismatches but nested browser failures block', () => {
  const { plan, report, result } = fixture();
  const error = result.errors[0];
  error.message = 'Error: expected invitation\n\n' + error.message;
  assert.equal(evaluateNightly(plan, report, 1).length, 1);
  error.message +=
    '\nCall log:\nTarget page, context or browser has been closed';
  assert.throws(() => evaluateNightly(plan, report, 1));
  error.message = 'Error: expect(locator).toBeVisible() failed';
  assert.throws(() => evaluateNightly(plan, report, 1));
});

test('a serial skip requires a later execution unless explicitly skipped', () => {
  const { plan, report, entry } = fixture();
  entry.results = [{ status: 'skipped', workerIndex: -1 }];
  entry.status = 'skipped';
  report.stats.unexpected = 0;
  report.stats.skipped = 1;
  assert.throws(() => evaluateNightly(plan, report, 0), /Unstarted/);
  entry.results.push({ status: 'passed', workerIndex: 1 });
  entry.status = 'expected';
  report.stats.skipped = 0;
  report.stats.expected = 1;
  assert.deepEqual(evaluateNightly(plan, report, 0), []);
});

test('single-label matcher differences still block on browser closure', () => {
  for (const message of [
    'Error: invitation\n\nexpect(received).toBeTruthy()\n\nReceived: false',
    'Error: expect(received).not.toBe(expected) // Object.is equality\n\nExpected: not ""',
    'Error: expect(locator).toBeVisible() failed\n\nExpected: visible\nError: element(s) not found',
  ]) {
    const { plan, report, result, entry } = fixture();
    result.errors[0].message = message;
    assert.equal(evaluateNightly(plan, report, 1).length, 1);
    entry.results.push({ status: 'passed' });
    entry.status = 'flaky';
    report.stats.unexpected = 0;
    report.stats.flaky = 1;
    assert.deepEqual(evaluateNightly(plan, report, 0), []);
    result.errors[0].message += '\nCall log:\nBrowser closed';
    assert.throws(() => evaluateNightly(plan, report, 0));
  }
});
