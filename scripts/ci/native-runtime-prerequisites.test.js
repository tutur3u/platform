const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const root = path.resolve(__dirname, '../..');
const expression = (body) => `\${{ ${body} }}`;
const actionPath = '.github/actions/install-native-runtime-prerequisites';
const action = JSON.parse(
  execFileSync(
    'bun',
    [
      '-e',
      'console.log(JSON.stringify(Bun.YAML.parse(await Bun.file(process.argv[1]).text())))',
      path.join(root, actionPath, 'action.yml'),
    ],
    { encoding: 'utf8' }
  )
);
const install = action.runs.steps[0];

function runSetup(command, { sudoFailure = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-prereqs-'));
  const sources = path.join(dir, 'ubuntu.sources');
  const config = path.join(dir, 'apt.conf');
  const original = [
    'Types: deb',
    'URIs: mirror+file:/etc/apt/apt-mirrors.txt',
    'Suites: noble noble-updates noble-backports',
    'Components: main restricted universe multiverse',
    'Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg',
    '',
    'Types: deb',
    'URIs: http://azure.archive.ubuntu.com/ubuntu',
    'Suites: noble-security',
    'Components: main restricted universe multiverse',
    'Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg',
    '',
  ].join('\n');
  fs.writeFileSync(sources, original);
  fs.writeFileSync(
    path.join(dir, 'sudo'),
    `#!/bin/bash
set -euo pipefail
if [ "$SUDO_FAILURE" = 1 ]; then exit 23; fi
case "$1" in
  tee)
    [ "$#" = 2 ] && [ "$2" = /etc/apt/apt.conf.d/99-native-runtime ]
    cat > "$FIXTURE_CONFIG"
    ;;
  sed)
    [ "$#" = 4 ] && [ "$2" = -i ] && [ "$4" = /etc/apt/sources.list.d/ubuntu.sources ]
    sed "$3" "$FIXTURE_SOURCES" > "$FIXTURE_SOURCES.next"
    cat "$FIXTURE_SOURCES.next" > "$FIXTURE_SOURCES"
    ;;
  *) exit 99 ;;
esac
`,
    { mode: 0o755 }
  );
  const result = spawnSync(
    'bash',
    ['-e', '-o', 'pipefail', '-c', install.run],
    {
      cwd: root,
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        SETUP_DIRECTORY: dir,
        SETUP_COMMAND: command,
        FIXTURE_CONFIG: config,
        FIXTURE_SOURCES: sources,
        SUDO_FAILURE: sudoFailure ? '1' : '0',
      },
      encoding: 'utf8',
      timeout: 5_000,
    }
  );
  return { dir, sources, config, original, result };
}

test('setup preserves Ubuntu signing and suites, bounds apt transport and runs the caller', () => {
  const fixture = runSetup('printf "%s" "$PWD"');
  assert.equal(fixture.result.status, 0, fixture.result.stderr);
  assert.equal(fixture.result.stdout, fixture.dir);
  assert.equal(
    fs.readFileSync(fixture.sources, 'utf8'),
    fixture.original.replace(
      /^URIs:.*$/gm,
      'URIs: https://archive.ubuntu.com/ubuntu'
    )
  );
  assert.equal(
    fs.readFileSync(fixture.config, 'utf8'),
    [
      'Acquire::Retries "3";',
      'Acquire::http::Timeout "20";',
      'Acquire::https::Timeout "20";',
      'APT::Update::Error-Mode "any";',
      // Vendor feeds (packages.microsoft.com) must not gate browser deps.
      'Dir::Etc::sourcelist "/etc/apt/sources.list.d/ubuntu.sources";',
      'Dir::Etc::sourceparts "-";',
      '',
    ].join('\n')
  );
});

test('prerequisite failure remains fatal without replaying the caller command', () => {
  const fixture = runSetup('printf attempted >> attempts; exit 37');
  assert.equal(fixture.result.status, 37, fixture.result.stderr);
  assert.equal(
    fs.readFileSync(path.join(fixture.dir, 'attempts'), 'utf8'),
    'attempted'
  );
});

test('apt configuration failure prevents the prerequisite command', () => {
  const fixture = runSetup('printf must-not-run', { sudoFailure: true });
  assert.equal(fixture.result.status, 23, fixture.result.stderr);
  assert.equal(fixture.result.stdout, '');
});

// Run the carry step in a fake checkout: package dist/ output reaches the
// restore workspace, the app's own dist/ never does, and an existing or
// orphaned target fails closed.
function assertCarriesOnlyPackageBuilds(
  script,
  restoreDir = 'native-restore-workspace',
  appDir = 'apps/admin'
) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'native-carry-'));
  const write = (file, body = 'x') => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  };
  const runCarry = (name, layout) => {
    const source = path.join(tmp, name, 'checkout');
    const runnerTemp = path.join(tmp, name, 'runner');
    const restore = path.join(runnerTemp, restoreDir);
    write(path.join(source, 'packages/built/dist/index.js'), 'built');
    write(path.join(source, 'packages/built/dist/nested/deep.js'), 'deep');
    write(path.join(source, 'packages/unbuilt/src/index.ts'));
    write(path.join(source, appDir, 'dist/server/index.js'));
    for (const dir of ['packages/built', 'packages/unbuilt', appDir]) {
      fs.mkdirSync(path.join(restore, dir), { recursive: true });
    }
    layout?.({ source, restore });
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', script], {
      cwd: source,
      env: { ...process.env, RUNNER_TEMP: runnerTemp, APP_DIR: appDir },
      encoding: 'utf8',
      timeout: 5_000,
    });
    return { restore, result };
  };
  try {
    const ok = runCarry('ok');
    assert.equal(ok.result.status, 0, ok.result.stderr);
    assert.equal(
      fs.readFileSync(
        path.join(ok.restore, 'packages/built/dist/index.js'),
        'utf8'
      ),
      'built'
    );
    assert.equal(
      fs.readFileSync(
        path.join(ok.restore, 'packages/built/dist/nested/deep.js'),
        'utf8'
      ),
      'deep'
    );
    assert.ok(!fs.existsSync(path.join(ok.restore, 'packages/unbuilt/dist')));
    assert.ok(!fs.existsSync(path.join(ok.restore, appDir, 'dist')));

    const stale = runCarry('stale', ({ restore }) =>
      write(path.join(restore, 'packages/built/dist/index.js'), 'stale')
    );
    assert.notEqual(stale.result.status, 0);

    const orphan = runCarry('orphan', ({ restore }) =>
      fs.rmSync(path.join(restore, 'packages/built'), { recursive: true })
    );
    assert.notEqual(orphan.result.status, 0);
    assert.ok(!fs.existsSync(path.join(orphan.restore, 'packages/built')));

    const linked = runCarry('linked', ({ source }) => {
      const dist = path.join(source, 'packages/unbuilt/dist');
      fs.symlinkSync(path.join(source, appDir, 'dist'), dist);
    });
    assert.notEqual(linked.result.status, 0);
    assert.match(linked.result.stderr, /Refusing symlinked/u);
    assert.ok(
      !fs.existsSync(path.join(linked.restore, 'packages/unbuilt/dist'))
    );

    const nested = runCarry('nested', ({ source }) =>
      fs.symlinkSync(
        path.join(source, appDir, 'dist'),
        path.join(source, 'packages/built/dist/escape')
      )
    );
    assert.notEqual(nested.result.status, 0);
    assert.match(nested.result.stderr, /Refusing symlinked/u);
    assert.ok(!fs.existsSync(path.join(nested.restore, 'packages/built/dist')));

    const unbuilt = runCarry('unbuilt', ({ source }) =>
      fs.rmSync(path.join(source, 'packages/built/dist'), { recursive: true })
    );
    assert.equal(unbuilt.result.status, 0, unbuilt.result.stderr);
    assert.ok(
      !fs.existsSync(path.join(unbuilt.restore, 'packages/built/dist'))
    );

    const appDist = runCarry('app-dist', ({ restore }) =>
      write(path.join(restore, appDir, 'dist/server/index.js'))
    );
    assert.notEqual(appDist.result.status, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('native validation retains bounded setup, mandatory runtime acceptance, and isolated empty-dir restore', () => {
  const workflow = readWorkflow('native-start-app.yaml');
  assert.deepEqual(Object.keys(workflow.jobs), ['validate']);
  const job = workflow.jobs.validate;
  const setupIndex = job.steps.findIndex(
    (step) => step.name === 'Install runtime prerequisites'
  );
  const setup = job.steps[setupIndex];
  assert.equal(setup.uses, `./${actionPath}`);
  assert.equal(setup['timeout-minutes'], 10);
  assert.equal(setup.if, "env.RUNTIME_SETUP_COMMAND != ''");
  assert.equal(setup.with.command, expression('env.RUNTIME_SETUP_COMMAND'));
  // An empty app-dir resolves to apps/<app>.
  assert.equal(
    setup.with['working-directory'],
    expression("inputs.app-dir || format('apps/{0}', inputs.app)")
  );
  assert.equal(setup['continue-on-error'], undefined);
  const runtime = job.steps[setupIndex + 1];
  assert.equal(runtime['timeout-minutes'], 4);
  assert.equal(runtime.run, 'bash -c "$RUNTIME_COMMAND"');
  assert.equal(runtime['continue-on-error'], undefined);

  // Folded restore-acceptance must start from a provably empty directory
  // outside the build tree with zero dist, caches, or build node_modules.
  const prepIndex = job.steps.findIndex(
    (step) => step.name === 'Prepare isolated empty restore workspace'
  );
  assert.ok(prepIndex > setupIndex + 1);
  const prep = job.steps[prepIndex];
  assert.match(prep.run, /test -z "\$\(ls -A "\$RESTORE_ROOT"\)"/u);
  assert.match(
    prep.run,
    /git archive "\$SOURCE_SHA" \| tar -x -C "\$RESTORE_ROOT"/u
  );
  for (const forbidden of [
    '$RESTORE_ROOT/$APP_DIR/dist',
    '$RESTORE_ROOT/$APP_DIR/.vite',
    '$RESTORE_ROOT/node_modules',
    '$RESTORE_ROOT/$APP_DIR/node_modules',
    '$RESTORE_ROOT/.turbo',
  ]) {
    assert.ok(
      prep.run.includes(`test ! -e "${forbidden}"`),
      `missing isolation assertion for ${forbidden}`
    );
  }
  const carry = job.steps[prepIndex + 1];
  assert.equal(
    carry.name,
    'Carry exact-source workspace package builds into restore workspace'
  );
  assert.equal(
    job.steps[prepIndex + 2].name,
    'Install clean dependencies in isolated restore workspace'
  );
  assertCarriesOnlyPackageBuilds(carry.run);

  const downloadStep = job.steps.find((step) =>
    step.uses?.startsWith('actions/download-artifact@')
  );
  assert.ok(downloadStep, 'missing actions/download-artifact step for restore');
  assert.equal(
    downloadStep.with.name,
    `${expression('inputs.app')}-native-${expression('env.SOURCE_SHA')}${expression('env.ARTIFACT_SUFFIX')}`
  );
  assert.equal(
    downloadStep.with.path,
    `${expression('runner.temp')}/native-download`
  );
  const restoreStep = job.steps.find(
    (step) =>
      step.name === 'Restore into clean output with member/hash/source checks'
  );
  assert.ok(restoreStep, 'missing restore step inside validate');
  assert.match(
    restoreStep.run,
    /--archive "\$RUNNER_TEMP\/native-download\/native\.tar\.gz"/u
  );
  const restoredRuntime = job.steps.find(
    (step) =>
      step.name === 'Repeat emitted runtime acceptance on restored output'
  );
  assert.equal(restoredRuntime['timeout-minutes'], 4);
  assert.equal(
    restoredRuntime['working-directory'],
    `${expression('runner.temp')}/native-restore-workspace/${expression("inputs.app-dir || format('apps/{0}', inputs.app)")}`
  );
  assert.match(restoredRuntime.run, /NEXT_PUBLIC_\*\|TUTURUUU_NOINDEX/u);
  assert.match(
    restoredRuntime.run,
    /env "\$\{unset_args\[@\]\}" bash -c "\$RUNTIME_COMMAND"/u
  );
  assert.equal(restoredRuntime['continue-on-error'], undefined);

  // Execute the empty-directory assertion against real temp directories to
  // prove it succeeds only on an empty restore dir and fails closed if any
  // file (including hidden files) is already present.
  const probeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'native-restore-'));
  try {
    const emptyDir = path.join(probeRoot, 'empty');
    fs.mkdirSync(emptyDir);
    const ok = spawnSync(
      'bash',
      ['-e', '-c', 'test -z "$(ls -A "$RESTORE_ROOT")"'],
      { env: { ...process.env, RESTORE_ROOT: emptyDir } }
    );
    assert.equal(ok.status, 0);

    const dirtyDir = path.join(probeRoot, 'dirty');
    fs.mkdirSync(dirtyDir);
    fs.writeFileSync(path.join(dirtyDir, '.stale'), 'x');
    const fail = spawnSync(
      'bash',
      ['-e', '-c', 'test -z "$(ls -A "$RESTORE_ROOT")"'],
      { env: { ...process.env, RESTORE_ROOT: dirtyDir } }
    );
    assert.notEqual(fail.status, 0);
  } finally {
    fs.rmSync(probeRoot, { recursive: true, force: true });
  }

  const finance = readWorkflow('finance-cloudflare.yaml');
  for (const event of ['pull_request', 'push']) {
    assert.ok(finance.on[event].paths.includes(`${actionPath}/**`));
    assert.ok(
      finance.on[event].paths.includes(
        'scripts/ci/native-runtime-prerequisites.test.js'
      )
    );
  }
  for (const job of Object.values(finance.jobs)) {
    if (!job.uses?.endsWith('/native-start-app.yaml')) continue;
    assert.equal(
      job.with['runtime-setup-command'],
      'cd ../web && bun x --no-install playwright install --with-deps chromium'
    );
  }
});

test('Pay keeps browser setup outside runtime acceptance', () => {
  const pay = readWorkflow('pay-cloudflare.yaml');
  assert.equal(
    pay.jobs.native.with['runtime-setup-command'],
    'cd ../web && bun x --no-install playwright install --with-deps chromium'
  );
  assert.equal(
    pay.jobs.native.with['runtime-command'],
    'node --test --test-concurrency=1 cloudflare/*.runtime.mjs'
  );
  for (const event of ['pull_request', 'push']) {
    assert.ok(pay.on[event].paths.includes(`${actionPath}/**`));
    assert.ok(
      pay.on[event].paths.includes(
        'scripts/ci/native-runtime-prerequisites.test.js'
      )
    );
  }
});

test('native build identity records the environment its caller declares', () => {
  const workflow = readWorkflow('native-start-app.yaml');
  const input = workflow.on.workflow_call.inputs['build-environment'];
  assert.equal(input.default, 'preview');
  const validate = workflow.jobs.validate;
  assert.equal(
    validate.env.BUILD_ENVIRONMENT,
    '${{ inputs.build-environment }}'
  );
  const admit = validate.steps.find(
    (step) => step.name === 'Admit the native profile selector'
  );
  assert.ok(
    admit.run.includes('[[ "$BUILD_ENVIRONMENT" =~ ^(preview|production)$ ]]')
  );
  const identity = validate.steps.find(
    (step) => step.name === 'Generate exact-checkout build identity'
  );
  assert.equal(
    identity.env.PLATFORM_BUILD_ENVIRONMENT,
    '${{ env.BUILD_ENVIRONMENT }}'
  );

  // A caller that pins the production native profile records production in
  // /api/build-info, and only a production profile may claim production.
  // Matrix callers derive it from the profile: production only for the
  // production profile, preview for every other profile.
  const matrixEnvironment = expression(
    "matrix.profile == 'production' && 'production' || 'preview'"
  );
  const resolveMatrixEnvironment = (environment, profile) => {
    assert.equal(environment, matrixEnvironment);
    return profile === 'production' ? 'production' : 'preview';
  };
  const workflowsDir = path.resolve(__dirname, '../../.github/workflows');
  const callers = [];
  const matrixCallers = [];
  for (const name of fs.readdirSync(workflowsDir)) {
    if (!/\.ya?ml$/.test(name) || name === 'native-start-app.yaml') continue;
    const caller = readWorkflow(name);
    for (const [jobName, job] of Object.entries(caller.jobs ?? {})) {
      if (!job.uses?.endsWith('/native-start-app.yaml')) continue;
      const profile = job.with?.['profile-env'] ?? '';
      const environment = job.with?.['build-environment'];
      const label = `${name}:${jobName}`;
      if (/_NATIVE_PROFILE=production$/.test(profile)) {
        callers.push(label);
        assert.equal(environment, 'production', label);
      } else if (
        profile.endsWith(`_NATIVE_PROFILE=${expression('matrix.profile')}`)
      ) {
        matrixCallers.push(label);
        const profiles = job.strategy?.matrix?.profile ?? [];
        assert.ok(profiles.includes('production'), label);
        assert.equal(environment, matrixEnvironment, label);
        for (const value of profiles) {
          assert.equal(
            resolveMatrixEnvironment(environment, value),
            value === 'production' ? 'production' : 'preview',
            `${label}:${value}`
          );
        }
      } else {
        assert.notEqual(environment, 'production', label);
      }
    }
  }
  assert.deepEqual(callers.sort(), [
    'docs-app-cloudflare.yaml:mounted-artifact',
    'finance-cloudflare.yaml:native-production',
    'lettin-cloudflare.yaml:production-artifact',
    'marketing-cloudflare.yaml:production-artifact',
    'parley-cloudflare.yaml:mounted-artifact',
    'playground-cloudflare.yaml:production-artifact',
    'sheets-cloudflare.yaml:mounted-artifact',
    'shortener-cloudflare.yaml:native-production',
    'slides-cloudflare.yaml:mounted-artifact',
    'track-cloudflare.yaml:production-artifact',
    'wiki-cloudflare.yaml:mounted-artifact',
    'workspace-cloudflare.yaml:production-artifact',
  ]);
  assert.deepEqual(matrixCallers.sort(), [
    'external-cloudflare.yaml:build',
    'forms-cloudflare.yaml:native',
    'inventory-cloudflare.yaml:native',
    'mind-cloudflare.yaml:native',
    'nova-cloudflare.yaml:native',
  ]);
  assert.equal(
    resolveMatrixEnvironment(matrixEnvironment, 'production'),
    'production'
  );
  for (const value of ['staging', 'preview', 'development', '']) {
    assert.equal(resolveMatrixEnvironment(matrixEnvironment, value), 'preview');
  }
});

test('Workspace strips server maps before cf checks and seals both profiles', () => {
  const { jobs } = readWorkflow('workspace-cloudflare.yaml');
  for (const profile of ['native', 'production-artifact']) {
    assert.equal(
      jobs[profile].uses,
      './.github/workflows/native-start-app.yaml'
    );
    assert.equal(jobs[profile].with['strip-server-source-maps'], true, profile);
  }

  const { steps } = readWorkflow('native-start-app.yaml').jobs.validate;
  const strip = steps.findIndex(
    (step) => step.name === 'Remove server source maps'
  );
  assert.ok(strip > 0);
  assert.equal(steps[strip].if, 'inputs.strip-server-source-maps');
  const qualify = steps.findIndex((step) =>
    step.run?.includes('cf-dry-worker.mjs')
  );
  const seal = steps.findIndex((step) => step.run?.includes('seal "$APP_DIR"'));
  assert.ok(qualify > strip);
  assert.ok(seal > qualify);
});

test('Storefront cutover carries only workspace package builds', () => {
  const workflow = readWorkflow('storefront-cloudflare.yaml');
  const job = workflow.jobs['cutover-artifact'];
  const prepIndex = job.steps.findIndex(
    (step) => step.name === 'Prepare isolated Storefront restore worktree'
  );
  assert.ok(prepIndex >= 0, 'missing Storefront restore prep step');
  const prep = job.steps[prepIndex];
  assert.ok(prep.run.includes('test ! -e "$RESTORE_ROOT"'));
  assert.match(
    prep.run,
    /git worktree add --detach "\$RESTORE_ROOT" "\$SOURCE_SHA"/u
  );
  const noAppDist = 'test ! -e "$RESTORE_ROOT/apps/storefront/dist"';
  assert.ok(prep.run.includes(noAppDist));

  const carry = job.steps[prepIndex + 1];
  assert.equal(
    carry.name,
    'Carry exact-source workspace package builds into restore workspace'
  );
  assert.equal(
    job.steps[prepIndex + 2].name,
    'Restore and qualify the sealed Storefront archive'
  );
  assertCarriesOnlyPackageBuilds(
    carry.run,
    'storefront-restore',
    'apps/storefront'
  );
});
