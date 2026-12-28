const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { reportRows } = require('../e2e-satellite-cohorts');
const { OWNED_E2E_SATELLITES } = require('../e2e-owned-satellites');

const finance = new Set(
  OWNED_E2E_SATELLITES.find((app) => app.appName === 'finance').specs
);

function partition(report) {
  assert.deepEqual(report.errors, []);
  function select(suites, wantFinance) {
    return suites
      .map((suite) => ({
        ...suite,
        specs: (suite.specs ?? []).filter((spec) => {
          const file = path.basename(spec.file);
          const required = finance.has(file) || file.startsWith('finance-');
          if (required) {
            for (const test of spec.tests)
              assert.equal(test.projectName, 'chromium-no-auth');
          }
          return required === wantFinance;
        }),
        suites: select(suite.suites ?? [], wantFinance),
      }))
      .filter((suite) => suite.specs.length || suite.suites.length);
  }
  const plans = {
    finance: { ...report, suites: select(report.suites, true) },
    rest: { ...report, suites: select(report.suites, false) },
  };
  const rows = Object.values(plans).map(reportRows);
  assert.ok(rows.every((group) => group.length > 0));
  const all = rows.flat().sort();
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(all, reportRows(report).sort());
  // Both runners must agree on the complete partition, including assignment.
  const digest = createHash('sha256')
    .update(JSON.stringify(rows.map((group) => group.sort())))
    .digest('hex');
  return { plans, digest };
}

function selectPartition(list, args, env) {
  const { plans, digest } = partition(JSON.parse(list));
  const part = env.NIGHTLY_PART;
  assert.ok(Object.hasOwn(plans, part));
  const plan = plans[part];
  const manifest = path.join(env.RUNNER_TEMP, 'nightly-tests.txt');
  fs.writeFileSync(manifest, reportRows(plan).join('\n') + '\n');
  fs.appendFileSync(env.GITHUB_OUTPUT, `${part}=${digest}\n`);
  args.push('--test-list', manifest);
  if (part === 'finance') args.push('--no-deps');
  return JSON.stringify(plan);
}

module.exports = { partition, selectPartition };
