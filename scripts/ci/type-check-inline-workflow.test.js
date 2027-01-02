const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  evaluateExpression,
  renderTemplate,
} = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const root = path.resolve(__dirname, '../..');
const workflow = readWorkflow('type-check.yaml');
const job = workflow.jobs['type-check'];
const prJob = workflow.jobs['type-check-pr'];
const decision =
  "(needs.plan.result != 'success' || needs.plan.outputs.run != 'false' || (github.event_name == 'push' && github.ref == 'refs/heads/main')) && steps.check_config.outputs.should_run == 'true' && steps.release_relevance.outputs.run_checks == 'true'";
const preflightIds = ['changed_files', 'check_config', 'release_relevance'];
const heavyNames = [
  'Setup Bun',
  'Restore Turbo task snapshot',
  'Save Turbo task snapshot',
  'Install dependencies',
  'Build workspace dependencies',
  'Run type check',
];
const expression = (body) => `\${{ ${body} }}`;

test('singleton keeps the Type Check context, event surface and runner with a read-only token', () => {
  assert.equal(workflow.name, 'TypeScript Type Check');
  // Feature branches validate through the ready-for-ci PR gate.
  assert.deepEqual(workflow.on, {
    push: { branches: ['main', 'release-please--branches--**', 'land/**'] },
    pull_request: {
      types: [
        'synchronize',
        'reopened',
        'ready_for_review',
        'labeled',
        'converted_to_draft',
      ],
    },
    // See scripts/ci/merge-group-workflow-policy.test.js.
    merge_group: { types: ['checks_requested'] },
    workflow_dispatch: null,
  });
  // Two variants share the Type Check context; exactly one runs per event. The
  // pull request variant may route to the PR pool (see
  // scripts/ci/workflow-pr-self-hosted.test.js) and so names no secret.
  assert.deepEqual(Object.keys(workflow.jobs), [
    'plan',
    'type-check',
    'type-check-pr',
    'queue-verdict',
    'publish-snapshots',
    'write-shared-cache',
    'stop-shared-cache',
    'mirror-snapshots',
    'compare-snapshots',
    'watch-snapshots',
    'fetch-snapshots',
  ]);
  assert.equal(job.name, 'Type Check');
  assert.equal(prJob.name, 'Type Check');
  assert.equal(job['runs-on'], 'ubuntu-latest');
  assert.equal(prJob['runs-on'], 'ubuntu-latest');
  assert.match(prJob.if, /github\.event_name == 'pull_request'/);
  assert.match(prJob.if, /github\.event\.pull_request\.draft == false/);
  const withoutCredentials = (steps) =>
    steps.map((step) => {
      if (!step.with) return step;
      const {
        api: _api,
        token: _token,
        team: _team,
        'cache-enabled': _cache,
        ...rest
      } = step.with;
      return { ...step, with: rest };
    });
  // The PR and queue checkout has a bounded first try and one clean retry.
  // Compare both checkout configurations before comparing the remaining steps.
  const [first, reset, retry, verify, ...rest] = prJob.steps;
  assert.deepEqual(first, {
    ...job.steps[0],
    id: 'initial_checkout',
    'timeout-minutes': 1,
    'continue-on-error': true,
  });
  assert.equal(reset.id, 'reset_checkout');
  assert.equal(retry.uses, first.uses);
  assert.deepEqual(retry.with, first.with);
  assert.equal(verify.name, 'Verify checkout at requested commit');
  assert.deepEqual(
    withoutCredentials(rest),
    withoutCredentials(job.steps.slice(1))
  );
  assert.equal(job.concurrency, undefined);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.deepEqual(job.permissions, { contents: 'read' });
  assert.deepEqual(job.needs, ['fetch-snapshots', 'plan']);
  assert.equal(workflow.jobs.plan.uses, './.github/workflows/ci-plan.yaml');
  assert.equal(workflow.jobs.plan.with.selector, 'typecheck');
  // The plan reads the last green main run of a superseding main push and the
  // check run that belongs to the proof of a changed queue workflow.
  assert.deepEqual(workflow.jobs.plan.permissions, {
    actions: 'read',
    checks: 'read',
    contents: 'read',
  });
  assert.match(job.if, /!cancelled\(\)/);
  assert.match(prJob.if, /!cancelled\(\)/);
  assert.doesNotMatch(String(workflow.jobs.plan.if), /!cancelled\(\)/);
  assert.match(
    String(workflow.jobs.plan.if),
    /github\.event_name != 'push' \|\| github\.ref != 'refs\/heads\/main'/
  );
  assert.match(job.if, /github\.event_name != 'pull_request'/);
  const checkouts = job.steps.filter((step) =>
    step.uses?.startsWith('actions/checkout@')
  );
  assert.equal(checkouts.length, 1);
  assert.equal(checkouts[0].with.ref, expression('github.sha'));
  assert.equal(checkouts[0].with['fetch-depth'], 0);
  assert.equal(
    checkouts[0].with.filter,
    expression("runner.environment != 'self-hosted' && 'blob:none' || ''")
  );
  assert.equal(checkouts[0].with['sparse-checkout'], undefined);
  const setupNode = job.steps.find((step) =>
    step.uses?.startsWith('actions/setup-node@')
  );
  assert.equal(setupNode.with['node-version'], 24);
  assert.ok(
    job.steps.indexOf(setupNode) <
      job.steps.findIndex((step) => step.id === 'changed_files')
  );
});

test('same preflight scripts precede every heavy step without error overrides', () => {
  const shared = readWorkflow('ci-check.yml').jobs.check.steps;
  for (const id of preflightIds) {
    const step = job.steps.find((entry) => entry.id === id);
    const original = shared.find((entry) => entry.id === id);
    const expected =
      id === 'release_relevance'
        ? original.run.replace(
            'if [ "$CHANGED_SOURCE"',
            'if [ "$GITHUB_EVENT_NAME" = merge_group ] || [ "$CHANGED_SOURCE"'
          )
        : original.run;
    assert.equal(step.run, expected);
    assert.equal(step.shell, 'bash');
    assert.equal(
      step.if,
      id === 'release_relevance'
        ? "steps.check_config.outputs.should_run == 'true'"
        : undefined
    );
    assert.equal(step['continue-on-error'], undefined);
    assert.equal(step.env.GITHUB_TOKEN, undefined);
    if (id !== 'release_relevance')
      assert.equal(step.env.WORKFLOW_NAME, 'type-check.yaml');
  }
  assert.equal(
    job.steps.find((entry) => entry.id === 'check_config').env
      .CHANGED_FILES_FILE,
    expression('steps.changed_files.outputs.changed_files_path')
  );
  assert.equal(
    job.steps.find((entry) => entry.id === 'release_relevance').env.BEFORE_SHA,
    expression(
      "steps.changed_files.outputs.changed_files_source == 'main-last-green' && steps.changed_files.outputs.base_sha || github.event.before || github.event.merge_group.base_sha"
    )
  );
  const lastPreflight = job.steps.findIndex(
    (step) => step.id === 'release_relevance'
  );
  for (const name of heavyNames) {
    const step = job.steps.find((entry) => entry.name === name);
    assert.ok(job.steps.indexOf(step) > lastPreflight);
    // Conditions without a status override retain Actions' implicit success().
    const suffix = name.endsWith('task snapshot')
      ? " && vars.TURBO_PILOT_PUBLIC_KEY == '' && vars.TURBO_TYPE_CHECK_SNAPSHOT_PUBLIC_KEY != ''"
      : '';
    assert.equal(step.if, decision + suffix);
    // Only the cache accelerator may fail open, and only with a time bound.
    const isCache = Boolean(suffix);
    assert.equal(step['continue-on-error'], isCache ? true : undefined);
    assert.equal(step['timeout-minutes'], isCache ? 3 : undefined);
  }
  const summary = job.steps.at(-1);
  assert.equal(summary.name, 'Report skipped type check');
  assert.equal(
    summary.if,
    "(needs.plan.result == 'success' && needs.plan.outputs.run == 'false' && (github.event_name != 'push' || github.ref != 'refs/heads/main')) || steps.check_config.outputs.should_run != 'true' || steps.release_relevance.outputs.run_checks != 'true'"
  );
  const typecheck = job.steps.find((entry) => entry.name === 'Run type check');
  assert.equal(
    typecheck.with.command,
    'bun turbo:local run type-check --continue=always --concurrency=2 --log-order=stream $TYPECHECK_FILTERS $PILOT_SUMMARY'
  );
  assert.doesNotMatch(typecheck.with.command, /\$\{\{/);
  assert.match(
    typecheck.env.TYPECHECK_FILTERS,
    /'--filter=!@tuturuuu\/tanstack-web'/
  );
  assert.match(summary.run, /no compilation was performed/);
  assert.match(summary.run, /GITHUB_STEP_SUMMARY/);
});

function fixture(
  dir,
  {
    disabled = false,
    change = 'source',
    missingConfig = false,
    error,
    missingHelper,
  } = {}
) {
  for (const file of [
    'tuturuuu.ts',
    'tuturuuu.ci.ts',
    'scripts/ci/resolve-changed-files.ts',
    'scripts/ci/resolve-changed-files-core.ts',
    'scripts/ci/github-deployment-markers.ts',
    'scripts/ci/workflow-config-core.ts',
    'scripts/ci/mobile-build-selection.ts',
    'scripts/ci/production-test-only-paths.ts',
    'scripts/ci/tasks-production-inputs.ts',
    'scripts/ci/mastermind-production-target.ts',
    'scripts/ci/workspace-dependency-closure.ts',
    'scripts/ci/overflow-notes-ci.js',
    'scripts/ci/check-workflow-config.ts',
    'scripts/ci/lockfile-workspace-delta.ts',
    'scripts/ci/mail-calendar-tasks-affected.ts',
    'scripts/ci/release-only-changes.js',
  ]) {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(root, file), target);
  }
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Workflow Test',
        '-c',
        'user.email=workflow-test@example.invalid',
        ...args,
      ],
      { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    ).trim();
  git('init', '-q');
  git('config', 'diff.renames', 'true');
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"fixture"}');
  const manifestPath = 'packages/sample/package.json';
  const manifest = path.join(dir, manifestPath);
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, '{"name":"fixture","version":"1.0.0"}');
  git('add', 'package.json', manifestPath);
  if (change === 'rename') {
    fs.writeFileSync(path.join(dir, 'source.ts'), 'export const value = 1;');
    git('add', 'source.ts');
  }
  git('commit', '-qm', 'baseline');
  const before = git('rev-parse', 'HEAD');
  if (change === 'rename')
    git('mv', 'source.ts', 'packages/sample/CHANGELOG.md');
  else if (change === 'source')
    fs.writeFileSync(path.join(dir, 'source.ts'), 'export const value = 1;\n');
  else
    fs.writeFileSync(
      manifest,
      change === 'malformed'
        ? '{invalid'
        : '{"name":"fixture","version":"1.1.0"}'
    );
  git('add', manifestPath, ...(change === 'source' ? ['source.ts'] : []));
  git('commit', '-qm', 'change');
  const after = git('rev-parse', 'HEAD');
  if (disabled) {
    const config = path.join(dir, 'tuturuuu.ci.ts');
    fs.writeFileSync(
      config,
      fs
        .readFileSync(config, 'utf8')
        .replace("'type-check.yaml': true", "'type-check.yaml': false")
    );
  }
  if (missingConfig) fs.unlinkSync(path.join(dir, 'tuturuuu.ts'));
  if (error === 'check_config')
    fs.writeFileSync(path.join(dir, 'tuturuuu.ci.ts'), 'invalid syntax !!!');
  if (error === 'changed_files')
    fs.unlinkSync(path.join(dir, 'scripts/ci/resolve-changed-files-core.ts'));
  if (error === 'release_relevance')
    fs.unlinkSync(path.join(dir, 'scripts/ci/release-only-changes.js'));
  if (missingHelper) {
    assert.ok(
      [
        'mobile-build-selection.ts',
        'production-test-only-paths.ts',
        'tasks-production-inputs.ts',
        'mastermind-production-target.ts',
        'workspace-dependency-closure.ts',
      ].includes(missingHelper)
    );
    fs.unlinkSync(path.join(dir, 'scripts/ci', missingHelper));
  }
  // Run shell steps with the same Node executable as this test, without installs.
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.symlinkSync(process.execPath, path.join(dir, 'bin/node'));
  return { dir, before, after };
}

function runPreflight(options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'type-check-inline-'));
  try {
    const { before, after } = fixture(dir, options);
    const event = options.event ?? 'push';
    const eventPath = path.join(dir, 'event.json');
    fs.writeFileSync(
      eventPath,
      JSON.stringify({
        before,
        after,
        merge_group:
          event === 'merge_group'
            ? { base_sha: before, head_sha: after }
            : undefined,
        commits: [
          {
            modified: [
              options.change === 'source' || !options.change
                ? 'source.ts'
                : 'packages/sample/package.json',
            ],
          },
        ],
      })
    );
    const outputs = {};
    for (const id of preflightIds) {
      if (
        id === 'release_relevance' &&
        outputs.check_config.should_run !== 'true'
      ) {
        outputs[id] = {};
        continue;
      }
      const step = job.steps.find((entry) => entry.id === id);
      const outputFile = path.join(dir, `${id}.output`);
      fs.writeFileSync(outputFile, '');
      const env = {
        PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
        GITHUB_EVENT_NAME: event,
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_SHA: after,
        GITHUB_REF_NAME: 'fixture',
        GITHUB_OUTPUT: outputFile,
        RUNNER_TEMP: dir,
        WORKFLOW_NAME: 'type-check.yaml',
        BEFORE_SHA:
          options.before === undefined
            ? event === 'workflow_dispatch'
              ? ''
              : before
            : options.before,
        CHANGED_FILES_FILE: outputs.changed_files?.changed_files_path ?? '',
      };
      const result = spawnSync(
        'bash',
        ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', step.run],
        { cwd: dir, env, encoding: 'utf8' }
      );
      if (result.status !== 0) {
        return {
          failure: id,
          heavy: false,
          outputs,
          output: fs.readFileSync(outputFile, 'utf8'),
          stderr: result.stderr,
        };
      }
      outputs[id] = Object.fromEntries(
        fs
          .readFileSync(outputFile, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const split = line.indexOf('=');
            return [line.slice(0, split), line.slice(split + 1)];
          })
      );
    }
    return {
      failure: null,
      heavy:
        outputs.check_config.should_run === 'true' &&
        outputs.release_relevance.run_checks === 'true',
      outputs,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

for (const [name, options, config, release, heavy] of [
  ['source change', {}, 'true', 'true', true],
  [
    'code renamed to a nested changelog',
    { change: 'rename' },
    'true',
    'true',
    true,
  ],
  [
    'release-only merge group',
    { change: 'release', event: 'merge_group' },
    'true',
    'true',
    true,
  ],
  ['release-only metadata', { change: 'release' }, 'true', 'false', false],
  ['disabled toggle', { disabled: true }, 'false', undefined, false],
  [
    'disabled release',
    { disabled: true, change: 'release' },
    'false',
    undefined,
    false,
  ],
  ['manual dispatch', { event: 'workflow_dispatch' }, 'true', 'true', true],
  [
    'disabled manual dispatch',
    { disabled: true, event: 'workflow_dispatch' },
    'false',
    undefined,
    false,
  ],
  [
    'missing comparison',
    { change: 'release', before: '' },
    'true',
    'true',
    true,
  ],
  [
    'zero comparison',
    { change: 'release', before: '0'.repeat(40) },
    'true',
    'true',
    true,
  ],
  [
    'unavailable comparison',
    { change: 'release', before: 'unavailable-sha' },
    'true',
    'true',
    true,
  ],
  ['malformed manifest', { change: 'malformed' }, 'true', 'true', true],
  ['missing CI config', { missingConfig: true }, 'true', 'true', true],
]) {
  test(`actual inline scripts preserve ${name} decisions`, () => {
    const result = runPreflight(options);
    assert.equal(result.failure, null, result.stderr);
    assert.equal(result.outputs.check_config.should_run, config);
    assert.equal(result.outputs.release_relevance.run_checks, release);
    assert.equal(result.heavy, heavy);
  });
}

for (const id of preflightIds) {
  test(`execution errors in ${id} stop preflight before heavy steps`, () => {
    const result = runPreflight({ error: id });
    assert.equal(result.failure, id);
    assert.equal(result.heavy, false);
    assert.equal(result.outputs[id], undefined);
  });
}

for (const missingHelper of [
  'mobile-build-selection.ts',
  'production-test-only-paths.ts',
  'tasks-production-inputs.ts',
  'mastermind-production-target.ts',
  'workspace-dependency-closure.ts',
]) {
  test(`missing real ${missingHelper} stops preflight with its import diagnostic`, () => {
    const result = runPreflight({ missingHelper });
    assert.equal(result.failure, 'check_config');
    assert.equal(result.heavy, false);
    assert.equal(result.outputs.check_config, undefined);
    assert.equal(result.output, '');
    assert.match(result.stderr, /ERR_MODULE_NOT_FOUND/);
    assert.ok(result.stderr.includes(missingHelper));
  });
}

test('fixture setup failures remove the allocated temp directory', (t) => {
  const createDirectory = fs.mkdtempSync;
  let allocatedDirectory;
  t.mock.method(fs, 'mkdtempSync', (...args) => {
    allocatedDirectory = createDirectory(...args);
    return allocatedDirectory;
  });
  t.mock.method(fs, 'copyFileSync', () => {
    throw new Error('fixture copy failed');
  });
  assert.throws(() => runPreflight({}), /fixture copy failed/);
  assert.ok(allocatedDirectory);
  assert.equal(fs.existsSync(allocatedDirectory), false);
});

test('disabled configuration skips release detection even when its script is unavailable', () => {
  const result = runPreflight({ disabled: true, error: 'release_relevance' });
  assert.equal(result.failure, null);
  assert.equal(result.heavy, false);
  assert.deepEqual(result.outputs.release_relevance, {});
});

test('feature branches supersede while main, production and manual attempts stay independent', () => {
  assert.ok(
    workflow.concurrency,
    'Type Check needs bounded branch supersession'
  );
  const context = {
    workflow: 'TypeScript Type Check',
    event: { pull_request: {} },
    ref: 'refs/heads/fix/example',
    sha: 'old',
    event_name: 'push',
    run_id: 1,
    run_attempt: 1,
  };
  const group = (extra) =>
    renderTemplate(workflow.concurrency.group, {
      github: { ...context, ...extra },
    });
  const cancel = (extra) =>
    evaluateExpression(workflow.concurrency['cancel-in-progress'], {
      github: { ...context, ...extra },
    });
  assert.equal(group({}), group({ sha: 'latest', run_id: 2 }));
  assert.equal(cancel({}), true);
  assert.equal(cancel({ ref: 'refs/heads/main' }), false);
  assert.notEqual(
    group({ ref: 'refs/heads/main' }),
    group({ ref: 'refs/heads/main', sha: 'latest', run_id: 2 })
  );
  assert.equal(cancel({ ref: 'refs/heads/main', run_attempt: 2 }), false);
  assert.notEqual(
    group({ ref: 'refs/heads/main' }),
    group({ ref: 'refs/heads/main', run_attempt: 2 })
  );
  assert.equal(cancel({ ref: 'refs/heads/main-spoof' }), true);
  assert.equal(
    group({ ref: 'refs/heads/main-spoof' }),
    group({ ref: 'refs/heads/main-spoof', sha: 'latest', run_id: 2 })
  );
  for (const ref of [
    'refs/heads/production',
    'refs/heads/release-please--branches--production',
  ]) {
    assert.equal(cancel({ ref }), false, ref);
    assert.notEqual(
      group({ ref }),
      group({ ref, sha: 'latest', run_id: 2 }),
      ref
    );
    assert.notEqual(
      group({ ref }),
      group({ ref, run_id: 2 }),
      'same-SHA attempts stay independent'
    );
  }
  assert.equal(cancel({ event_name: 'workflow_dispatch' }), false);
  assert.notEqual(
    group({ event_name: 'workflow_dispatch' }),
    group({ event_name: 'workflow_dispatch', run_id: 2 })
  );
  assert.notEqual(group({}), group({ event_name: 'workflow_dispatch' }));
  assert.notEqual(group({}), group({ ref: 'refs/heads/fix/other' }));
});
