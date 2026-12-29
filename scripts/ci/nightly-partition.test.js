const assert = require('node:assert/strict');
const test = require('node:test');
const { partition } = require('./nightly-partition');
const { metrics } = require('./nightly-memory');
const { reportRows } = require('../e2e-satellite-cohorts');
const { getRequiredOwnedSatellites } = require('../e2e-owned-satellites');
const { readWorkflow } = require('./workflow-yaml-test-helper');

function spec(file) {
  return {
    file: file + '.noauth.spec.ts',
    line: 1,
    column: 2,
    title: 'reads',
    tests: [{ projectName: 'chromium-no-auth' }],
  };
}

test('Finance keeps shared dependencies and excludes unrelated services', () => {
  const specs = [
    spec('finance-permission-boundaries'),
    spec('workspace-invite-account-shapes'),
    spec('finance-invoice-currency-defaults'),
    spec('forms-private'),
  ];
  const report = { errors: [], suites: [{ specs }] };
  const { plans, digest } = partition(report);
  const services = (part) =>
    getRequiredOwnedSatellites(['--test-list'], {}, JSON.stringify(part)).map(
      (item) => item.appName
    );
  assert.deepEqual(services(plans.finance), ['contacts', 'finance']);
  assert.deepEqual(services(plans.rest), ['forms']);
  assert.equal(reportRows(plans.finance).length, 3);
  assert.equal(reportRows(plans.rest).length, 1);
  specs.push(spec('auth'));
  assert.notEqual(partition(report).digest, digest);
  specs.push(spec('auth'));
  assert.throws(() => partition(report));
  specs.pop();
  specs[0].tests[0].projectName = 'chromium';
  assert.throws(() => partition(report));
});

test('nightly coverage needs two nonempty parts and matching evidence', () => {
  for (const file of ['auth', 'finance-test'])
    assert.throws(() =>
      partition({ errors: [], suites: [{ specs: [spec(file)] }] })
    );
  const { e2e, coverage } = readWorkflow('e2e-smoke-report-only.yaml').jobs;
  assert.equal(e2e['runs-on'], 'ubuntu-latest');
  assert.equal(e2e.strategy['fail-fast'], false);
  assert.match(e2e.strategy.matrix.part, /\["finance","rest"\]/);
  assert.equal(coverage.needs, 'e2e');
  assert.match(coverage.steps[0].run, /test -n "\$FINANCE"/);
  assert.match(coverage.steps[0].run, /test "\$FINANCE" = "\$REST"/);
});

test('memory counters distinguish pressure from kernel kills', () => {
  assert.deepEqual(metrics('1234\n', 'low 0\noom 3\noom_kill 1\n'), {
    peakBytes: 1234,
    oom: 3,
    oomKill: 1,
  });
  assert.throws(() => metrics('1234', 'oom 0'));
  assert.throws(() => metrics('max', 'oom 0\noom_kill 0'));
});
