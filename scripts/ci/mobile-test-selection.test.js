const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { evaluateExpression } = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');
const { getWorkflowDecision } = require('../../tuturuuu.ts');
const { getMobileAffectedJobs } = require('./mobile-build-selection.ts');
const mobile = readWorkflow('mobile.yaml');
const raw = readWorkflow('mobile.yaml', { raw: true });

test('the mobile tests cover the React Native workspace and dependencies', () => {
  for (const event of ['pull_request', 'push']) {
    const paths = mobile.on[event].paths;
    for (const file of [
      'apps/mobile-react-native/**',
      'packages/ui/src/sorbet-tokens.json',
      'bun.lock',
      'package.json',
      '.github/actions/setup-mobile-react-native/**',
    ]) {
      assert.ok(paths.includes(file), file);
      assert.equal(
        getWorkflowDecision({
          workflowName: 'mobile.yaml',
          changedFiles: [file],
          eventName: event,
        }).shouldRun,
        true
      );
    }
    assert.ok(!paths.includes('apps/mobile/**'));
  }
  const job = mobile.jobs.tests;
  assert.match(job.if, /needs\.check-ci\.outputs\.should_run/);
  assert.doesNotMatch(job.if, /affected_jobs/);
  assert.doesNotMatch(JSON.stringify(mobile), /flutter|secrets\.|dart test/i);
  const install = readFileSync(
    '.github/actions/setup-mobile-react-native/action.yml',
    'utf8'
  );
  assert.match(
    install,
    /bun install --frozen-lockfile --ignore-scripts --filter @tuturuuu\/mobile-react-native/
  );
});

test('one runner type-checks the app and runs every test', () => {
  const job = mobile.jobs.tests;
  assert.equal(job.strategy, undefined);
  assert.equal(job['continue-on-error'], undefined);
  const setup = job.steps.findIndex(
    (step) => step.uses === './.github/actions/setup-mobile-react-native'
  );
  assert.notEqual(setup, -1);
  const commands = job.steps.slice(setup + 1);
  for (const step of commands) {
    assert.equal(step['working-directory'], 'apps/mobile-react-native');
    assert.equal(step.if, undefined);
    assert.equal(step['continue-on-error'], undefined);
  }
  const runs = commands.map((step) => step.run);
  assert.ok(runs.includes('bun x --no-install tsc --noEmit'));
  assert.ok(
    runs.some((run) =>
      /^node distribution\/check-embedded-config\.js /m.test(run)
    )
  );
  // A path, name or shard argument would leave tests out.
  assert.ok(runs.includes('bun x --no-install jest --ci'));
});

test('the realtime comparison runs for its own inputs and for unknown changes', () => {
  const runs = (changedFiles) =>
    getMobileAffectedJobs(changedFiles).realtime !== false;
  for (const file of [
    'apps/meet-realtime/src/worker.ts',
    'packages/realtime/src/index.ts',
    'patches/example.patch',
    'bun.lock',
    'package.json',
    'bunfig.toml',
    '.npmrc',
    '.github/actions/setup-bun-with-retry/action.yml',
    '.github/workflows/mobile.yaml',
    'scripts/ci/mobile-build-selection.ts',
    './packages/realtime/src/index.ts',
  ]) {
    assert.equal(
      runs(['apps/mobile-react-native/index.tsx', file]),
      true,
      file
    );
  }
  for (const file of [
    'apps/mobile-react-native/index.tsx',
    'apps/mobile-react-native/package.json',
    'packages/ui/src/sorbet-tokens.json',
    'apps/web/src/app/page.tsx',
  ]) {
    assert.equal(runs([file]), false, file);
  }
  for (const unknown of [undefined, null, []]) {
    assert.equal(runs(unknown), true);
  }
});

test('the preflight passes the selection to the realtime comparison only', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'mobile-jobs-'));
  try {
    const selected = (changedFiles) => {
      const output = path.join(directory, `${changedFiles.length}.txt`);
      const run = spawnSync(
        process.execPath,
        [
          '--experimental-strip-types',
          path.join(__dirname, 'check-workflow-config.ts'),
          '--workflow',
          'mobile.yaml',
          '--event-name',
          'pull_request',
          '--changed-files',
          changedFiles.join('\n'),
        ],
        {
          cwd: path.resolve(__dirname, '../..'),
          encoding: 'utf8',
          env: {
            ...process.env,
            GITHUB_OUTPUT: output,
            CHANGED_FILES_FILE: '',
          },
        }
      );
      assert.equal(run.status, 0, run.stderr);
      const lines = readFileSync(output, 'utf8').split('\n');
      const value = (key) =>
        lines.find((line) => line.startsWith(`${key}=`)).slice(key.length + 1);
      assert.equal(value('should_run'), 'true');
      const outputs = {
        should_run: 'true',
        affected_jobs: value('affected_jobs'),
      };
      return Object.keys(raw.jobs).filter(
        (id) =>
          id !== 'check-ci' &&
          evaluateExpression(raw.jobs[id].if, {
            github: { event_name: 'push', event: {} },
            needs: { 'check-ci': { result: 'success', outputs } },
          })
      );
    };
    const app = 'apps/mobile-react-native/index.tsx';
    assert.deepEqual(selected([app]), ['tests']);
    assert.deepEqual(selected([app, 'packages/realtime/src/index.ts']), [
      'tests',
      'realtime-parity',
    ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('mobile commands use the React Native workspace and cache the shared theme input', () => {
  const root = require('../../package.json').scripts;
  const mobileScripts =
    require('../../apps/mobile-react-native/package.json').scripts;
  const tasks = require('../../apps/mobile-react-native/turbo.json').tasks;
  for (const retired of ['dart-format', 'flutter-analyze', 'flutter-test']) {
    assert.equal(require('../../turbo.json').tasks[retired], undefined);
  }
  for (const task of ['type-check', 'test']) {
    assert.ok(mobileScripts[task]);
    assert.ok(
      tasks[task].inputs.includes(
        '$TURBO_ROOT$/packages/ui/src/sorbet-tokens.json'
      )
    );
  }
  for (const task of [
    'build:android',
    'build:android:dev',
    'build:ios',
    'build:ios:dev',
  ]) {
    assert.equal(root[task], `bun run --cwd apps/mobile-react-native ${task}`);
    assert.match(mobileScripts[task], /^bash distribution\//);
  }
});
