const assert = require('node:assert/strict');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const { steps, permissions } = readWorkflow('native-start-app.yaml').jobs
  .validate;

test('Finance installs without a dependency cache; other apps keep the shared one', () => {
  // Finance restores took 26-79 s against 19-37 s for a fresh install.
  for (const step of steps)
    assert.doesNotMatch(step.uses ?? '', /^actions\/cache/, step.name);
  const setup = steps.find(
    (step) => step.uses === './.github/actions/setup-bun-with-retry'
  );
  const code = setup.with['package-cache-enabled'].replace(
    /^\$\{\{\s*|\s*\}\}$/g,
    ''
  );
  for (const app of ['finance', 'pay', 'shortener'])
    assert.equal(
      Function('inputs', `return (${code})`)({ app }),
      app === 'finance' ? 'false' : 'true'
    );
});

test('nothing bypasses installation, either profile, or runtime acceptance', () => {
  const finance = readWorkflow('finance-cloudflare.yaml');
  assert.equal(finance.jobs.native.with['profile-env'], undefined);
  assert.equal(
    finance.jobs['native-production'].with['profile-env'],
    'VITE_FINANCE_NATIVE_PROFILE=production'
  );
  assert.equal(permissions, undefined);
  const install = steps.find(
    (step) => step.run === 'bun install --frozen-lockfile --ignore-scripts'
  );
  assert.ok(install);
  assert.equal(install.if, undefined);
  const prereqs = steps.find(
    (step) => step.name === 'Install runtime prerequisites'
  );
  assert.equal(prereqs.if, "env.RUNTIME_SETUP_COMMAND != ''");
  assert.equal(prereqs['continue-on-error'], undefined);
  const runtime = steps.find(
    (step) => step.run === 'bash -c "$RUNTIME_COMMAND"'
  );
  assert.equal(runtime.if, undefined);
  assert.equal(runtime['continue-on-error'], undefined);
  for (const event of ['push', 'pull_request'])
    assert.ok(finance.on[event].paths.includes('scripts/ci/finance-native-*'));
});
