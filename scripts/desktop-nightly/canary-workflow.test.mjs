import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  assertGate,
  inspect,
  inspectionFailure,
} from '../desktop-canary/ci-audit.mjs';
import { readInfo } from '../desktop-canary/verify/app-info.mjs';
import expressions from '../ci/github-expression-test-helper.js';
import { checkMain, shouldBuild } from '../desktop-canary/ci-main.mjs';
import { sharedInputs } from '../desktop-canary/prepare.mjs';
import { buildNumber } from '../desktop-canary/ci-pin.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const workflow = read('../../.github/workflows/desktop-nightly-release.yaml');
const [nightly, canary] = workflow.split('\n  canary-admission:\n');
const [admit, build, sign, approval, withdraw] = canary.split(
  /\n  canary-(?:build|sign|start|approval|withdraw):\n/u
);

test('Canary and Nightly cannot run together or reuse a run number', () => {
  assert.equal(
    nightly.match(/^    if: inputs\.canary != true &&/gmu)?.length,
    3
  );
  const gates = [
    admit.match(/ALLOWED: (.+)/u)[1],
    build.match(/^    if: (.+)$/mu)[1],
    sign.match(/^    if: (.+)$/mu)[1],
  ];
  const base = {
    repository: 'tutur3u/platform',
    ref: 'refs/heads/main',
    ref_protected: true,
    run_attempt: 1,
    sha: 'abc',
    event: { after: 'abc', deleted: false },
  };
  const needs = {
    'canary-admission': { result: 'success', outputs: { build: 'true' } },
    'canary-build': { result: 'success' },
  };
  const group = nightly.match(/^  group: (.+)$/mu)[1];
  assert.match(nightly, /^  cancel-in-progress: false$/mu);
  assert.match(nightly, /schedule:\n    - cron: '30 \*\/4 \* \* \*'/u);
  assert.doesNotMatch(nightly, /^  push:/mu);
  for (const event_name of ['schedule', 'workflow_dispatch']) {
    const github = { ...base, event_name };
    const inputs =
      event_name === 'workflow_dispatch'
        ? { canary: true, update_test: false, expected_sha: 'abc' }
        : {};
    const scope = { github, inputs, needs };
    const evaluate = (gate, changes = {}) =>
      expressions.evaluateExpression(gate, { ...scope, ...changes });
    assert.equal(evaluate(group), 'desktop-private-canary');
    for (const gate of gates) {
      assert.equal(evaluate(gate), true);
      assert.equal(
        evaluate(gate, { github: { ...github, run_attempt: 2 } }),
        gate === gates[2]
      );
      for (const change of [
        { ref: 'refs/heads/other' },
        { repository: 'fork/platform' },
        { ref_protected: false },
        { run_attempt: 3 },
        { event_name: 'pull_request' },
        { event_name: 'push' },
      ])
        assert.equal(
          evaluate(gate, { github: { ...github, ...change } }),
          false
        );
      if (event_name === 'workflow_dispatch')
        for (const change of [
          { canary: false },
          { withdraw_owner: true },
          { update_test: true },
          { expected_sha: 'bad' },
        ])
          assert.equal(
            evaluate(gate, { inputs: { ...inputs, ...change } }),
            false
          );
    }
    for (const result of ['skipped', 'failure', 'cancelled']) {
      assert.equal(
        evaluate(gates[2], { needs: { 'canary-build': { result } } }),
        false
      );
    }
    assert.equal(
      evaluate(gates[1], {
        needs: {
          'canary-admission': {
            result: 'success',
            outputs: { build: 'false' },
          },
        },
      }),
      false
    );
  }
  assert.match(sign, /ci-main\.mjs\n      - name: Sign, notarize and staple/u);
  assert.equal(buildNumber('123'), '144');
  for (const value of ['0', '01', '-1', '1.1', '1000000000', ''])
    assert.throws(() => buildNumber(value), /run number/u);
});

test('only encrypted objects cross jobs and signing never launches the app', () => {
  assert.doesNotMatch(
    canary,
    /release-files|releases\.json|personal-browser|contents: write|continue-on-error|canary-start|smoke\.mjs/u
  );
  assert.match(build, /--publish never/u);
  assert.ok(
    build.includes(
      'scripts/desktop-canary/{prepare,ci-transport,ci-approval,ci-green,ci-snapshot}.test.mjs'
    )
  );
  assert.match(build, /node --test scripts\/desktop-canary\/\*\.test\.mjs/u);
  assert.doesNotMatch(build, /secrets\.|LUMEN_ENGINE|ENGINE_URL/u);
  assert.match(sign, /^    environment: desktop-beta$/mu);
  assert.match(sign, /^    runs-on: macos-15$/mu);
  assert.match(sign, /package-manager-cache: false/u);
  assert.doesNotMatch(
    sign,
    /prepare\.mjs|actions\/cache|node_modules|\b(?:npm|bun|yarn|pnpm|npx)\b/u
  );
  const uploads = canary
    .split('      - uses: actions/upload-artifact@')
    .slice(1);
  const paths = [
    'unsigned.age',
    'Canary.zip.age',
    '${{ runner.temp }}/owner.age',
  ];
  assert.equal(uploads.length, paths.length);
  for (const [index, step] of uploads.entries()) {
    assert.ok(step.includes('          path: ' + paths[index] + '\n'));
    assert.match(step, /^          retention-days: 1$/mu);
  }
  const privileged = sign
    .split('\n      - ')
    .filter((step) => step.includes('secrets.'));
  assert.equal(privileged.length, 5);
  const fetchStep = privileged.shift();
  assert.match(fetchStep, /CANARY_ENGINE_URL/u);
  assert.doesNotMatch(fetchStep, /SIGNING_AGE_KEY|MACOS_|APP_STORE_CONNECT/u);
  assert.match(privileged[0], /CANARY_SIGNING_AGE_KEY/u);
  assert.doesNotMatch(privileged[0], /APPLE_|MACOS_|APP_STORE_CONNECT/u);
  const [inspection] = privileged.splice(1, 1);
  assert.match(inspection, /ci-sign\.mjs inspect/u);
  assert.deepEqual(inspection.match(/secrets\.\w+/gu), [
    'secrets.CANARY_OWNER_PUBLIC_JSON',
  ]);
  assert.ok(inspection.includes("vars.CANARY_OWNER_RECEIVER == 'true' &&"));
  assert.equal(workflow.match(/secrets\.CANARY_OWNER_PUBLIC_JSON/gu).length, 1);
  const sealing = privileged.pop();
  assert.deepEqual(sealing.match(/secrets\.\w+/gu), [
    'secrets.CANARY_OWNER_RECIPIENT',
  ]);
  assert.match(sealing, /ci-approval\.mjs seal/u);
  assert.match(privileged[1], /ci-sign\.mjs sign/u);
  assert.doesNotMatch(privileged[1], /CANARY_SIGNING_AGE_KEY/u);
  for (const field of ['manifest', 'size', 'sha256'])
    assert.ok(privileged[0].includes('needs.canary-build.outputs.' + field));
  assert.ok(
    sign.indexOf('ci-transport.mjs decrypt') <
      sign.indexOf('ci-sign.mjs inspect')
  );
  assert.ok(
    sign.indexOf('ci-sign.mjs inspect') < sign.indexOf('ci-sign.mjs sign')
  );
});

test('require Developer ID checks for both app and engine', () => {
  const gate = [
    "signedAs('com.tuturuuu.desktop.canary')",
    "signedAs('com.tuturuuu.desktop.canary.engine')",
    '113635.100.6.2.6] exists',
    '113635.100.6.1.13] exists',
    'certificate leaf[subject.OU] = "8H6TTBD6T8"',
    "await ask('/usr/bin/codesign', check)",
    "await ask('/usr/bin/codesign', inside)",
  ];
  assertGate(gate.join('\n'));
  for (const line of gate)
    assert.throws(
      () => assertGate(gate.filter((part) => part !== line).join('\n')),
      /Incomplete/u
    );
  assert.throws(() => assertGate(gate.join('\n') + '100.6.1.12]'));
});

test('inspect the unsigned app in the checkout before packing and transport', () => {
  const pack = build.indexOf('run: node scripts/desktop-canary/ci-pack.mjs');
  const encrypt = build.indexOf(
    'node scripts/desktop-canary/ci-transport.mjs unsigned'
  );
  assert.ok(build.indexOf('node_modules/.bin/electron-builder') > 0);
  assert.ok(build.indexOf('node_modules/.bin/electron-builder') < pack);
  assert.ok(pack < encrypt);
});

test('bundle failure diagnostics expose only the failing check', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'canary-audit-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  assert.equal(inspectionFailure(new Error('untrusted value')), null);
  for (const signed of [false, true]) {
    await assert.rejects(
      inspect(folder, signed),
      (error) => inspectionFailure(error) === 'Canary check failed at bundle'
    );
  }
  writeFileSync(join(folder, 'unexpected.txt'), 'fixture');
  await assert.rejects(
    inspect(folder, false),
    (error) => inspectionFailure(error) === 'Canary check failed at files'
  );
});

test(
  'pack replaces the entire Electron transport exception before rejecting incomplete files',
  { skip: process.platform !== 'darwin' },
  (t) => {
    const temp = mkdtempSync(join(tmpdir(), 'canary-pack-'));
    t.after(() => rmSync(temp, { recursive: true, force: true }));
    const app = join(
      temp,
      'canary/apps/desktop/app/release/mac-arm64/Tuturuuu (Canary).app'
    );
    mkdirSync(join(app, 'Contents'), { recursive: true });
    writeFileSync(
      join(app, 'Contents/Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>TuturuuuBuild</key><string>37</string>
<key>NSAppTransportSecurity</key><dict>
<key>NSAllowsArbitraryLoads</key><true/>
<key>NSExceptionDomains</key><dict>
<key>localhost</key><dict><key>NSExceptionAllowsInsecureHTTPLoads</key><true/></dict>
</dict></dict></dict></plist>`
    );
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(
          new URL('../desktop-canary/ci-pack.mjs', import.meta.url)
        ),
      ],
      {
        env: { RUNNER_TEMP: temp, GITHUB_OUTPUT: join(temp, 'output') },
        encoding: 'utf8',
        timeout: 10000,
      }
    );
    assert.equal(result.status, 1);
    assert.equal(result.stderr.trim(), 'Canary check failed at files');
    assert.deepEqual(readInfo(app), {
      TuturuuuBuild: '37',
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: false },
    });
  }
);

test('only successful Canary signing consumes a protected main SHA', async () => {
  const sha = 'a'.repeat(40);
  const env = {
    GITHUB_SHA: sha,
    GITHUB_RUN_ID: '42',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_EVENT_NAME: 'schedule',
  };
  const main = { name: 'main', protected: true, commit: { sha } };
  const read = (jobs) => async (path) => {
    if (path === 'branches/main') return main;
    if (path === 'actions/runs/41/jobs?filter=latest&per_page=100')
      return { jobs, total_count: jobs.length };
    assert.equal(
      path,
      'actions/workflows/desktop-nightly-release.yaml/runs?branch=main&per_page=100'
    );
    return {
      total_count: 2,
      workflow_runs: [
        { id: 42 },
        { id: 41, status: 'completed', head_sha: sha, head_branch: 'main' },
      ],
    };
  };
  const built = { name: 'canary-build', conclusion: 'success' };
  for (const conclusion of [
    'cancelled',
    'skipped',
    'failure',
    'timed_out',
    'success',
  ]) {
    const signed = { name: 'canary-sign', conclusion };
    assert.equal(
      await shouldBuild(env, read([built, signed])),
      conclusion !== 'success'
    );
  }
  assert.equal(await shouldBuild(env, read([built])), true);
  assert.equal(
    await shouldBuild(
      env,
      read([
        { name: 'build', conclusion: 'success' },
        { name: 'canary-build', conclusion: 'skipped' },
      ])
    ),
    true
  );
  assert.equal(await shouldBuild(env, read([])), true);
  await assert.rejects(
    shouldBuild({ ...env, GITHUB_EVENT_NAME: 'push' }, read([]))
  );
  await checkMain(env, read([]));
  const tip = 'b'.repeat(40);
  const advanced = (comparison) => async (path) => {
    if (path === 'branches/main') return { ...main, commit: { sha: tip } };
    assert.equal(path, `compare/${sha}...${tip}`);
    return comparison;
  };
  const proof = { status: 'ahead', merge_base_commit: { sha }, behind_by: 0 };
  await checkMain(env, advanced(proof));
  for (const invalid of [
    { ...proof, status: 'diverged' },
    { ...proof, status: 'behind' },
    { ...proof, merge_base_commit: { sha: tip } },
    { ...proof, behind_by: 1 },
    {},
    null,
  ])
    await assert.rejects(checkMain(env, advanced(invalid)));
  await assert.rejects(
    checkMain(env, advanced(Promise.reject(new Error('unreadable')))),
    /unreadable/u
  );
  for (const branch of [
    { ...main, protected: false },
    { ...main, commit: { sha: 'old' } },
  ])
    await assert.rejects(
      shouldBuild(env, async () => branch),
      /main moved/u
    );
  await assert.rejects(
    shouldBuild({ ...env, GITHUB_REF: 'refs/heads/Main' }, read([])),
    /protected main run/u
  );
});

test('only a signer that never acquired a Mac can reuse a successful build', async () => {
  assert.match(
    sign,
    /permissions:\n      contents: read\n      actions: read\n    environment: desktop-beta/u
  );
  const sha = 'a'.repeat(40);
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_RUN_ATTEMPT: '2',
    GITHUB_RUN_ID: '41',
    GITHUB_SHA: sha,
    GITHUB_JOB: 'canary-sign',
  };
  const first = {
    run_id: 41,
    head_sha: sha,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'success',
  };
  const admission = { ...first, name: 'canary-admission' };
  const built = { ...first, name: 'canary-build' };
  const unused = {
    ...first,
    name: 'canary-sign',
    conclusion: 'cancelled',
    runner_id: 0,
    runner_name: '',
    steps: [],
  };
  const history = (jobs) => async (path) => {
    if (path === 'branches/main')
      return { name: 'main', protected: true, commit: { sha } };
    assert.equal(path, 'actions/runs/41/attempts/1/jobs?per_page=100');
    return { jobs, total_count: 3 };
  };
  const valid = history([admission, built, unused]);
  await checkMain(env, valid);
  for (const change of [
    { GITHUB_JOB: 'canary-build' },
    { GITHUB_RUN_ATTEMPT: '3' },
  ])
    await assert.rejects(checkMain({ ...env, ...change }, valid));
  for (const jobs of [
    [admission, built],
    [admission, built, unused, unused],
    [admission, { ...built, conclusion: 'failure' }, unused],
    [admission, { ...built, head_sha: 'b'.repeat(40) }, unused],
    ...[
      { runner_id: 7 },
      { runner_name: 'Mac' },
      { steps: [{}] },
      { steps: null },
      { conclusion: 'success' },
      { run_id: 42 },
      { run_attempt: 2 },
    ].map((change) => [admission, built, { ...unused, ...change }]),
  ])
    await assert.rejects(checkMain(env, history(jobs)));
});

test('the timer skips unrelated commits and detects each Desktop input', async () => {
  const sha = 'a'.repeat(40);
  const prior = 'b'.repeat(40);
  const env = {
    GITHUB_SHA: sha,
    GITHUB_RUN_ID: '42',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_EVENT_NAME: 'schedule',
  };
  const workflow = 'desktop-nightly-release.yaml';
  const external = sharedInputs.map((path) =>
    path.slice(path.indexOf('/') + 1)
  );
  const page = 'web/src/app/example/page.tsx';
  const inputs = [
    ...external,
    'desktop',
    'desktop-canary',
    'desktop-deployment',
    'desktop-nightly',
    'safe-fs.js',
    workflow,
  ];
  const read = (changed) => async (path) => {
    if (path === 'branches/main')
      return { name: 'main', protected: true, commit: { sha } };
    if (path.startsWith('actions/workflows/'))
      return {
        total_count: 2,
        workflow_runs: [
          { id: 42 },
          { id: 41, head_sha: prior, head_branch: 'main', status: 'completed' },
        ],
      };
    if (path.includes('/jobs?filter=latest'))
      return {
        total_count: 1,
        jobs: [{ name: 'canary-sign', conclusion: 'success' }],
      };
    assert.ok(path.startsWith('git/trees/'));
    const revision = path.slice('git/trees/'.length).split('?')[0];
    return {
      truncated: changed === 'truncated',
      tree: [
        'apps',
        'packages',
        'scripts',
        '.github',
        'workflows',
        'web',
        ...inputs,
        ...(path.endsWith('?recursive=1')
          ? [
              page,
              ...(changed === 'new route' && revision === sha
                ? ['web/src/app/page.tsx']
                : []),
            ]
          : []),
      ].map((name) => ({
        path: name,
        type:
          external.includes(name) ||
          name.includes('/page.') ||
          name === workflow ||
          name === 'safe-fs.js'
            ? 'blob'
            : 'tree',
        sha: ['apps', 'packages', 'scripts', '.github', 'workflows'].includes(
          name
        )
          ? revision
          : name === changed && revision === sha
            ? 'c'.repeat(40)
            : 'd'.repeat(40),
      })),
    };
  };
  const timer = async (path) => {
    if (path.includes('/jobs?filter=latest'))
      return {
        total_count: 2,
        jobs: [
          { name: 'canary-admission', conclusion: 'success' },
          { name: 'canary-build', conclusion: 'skipped' },
        ],
      };
    const result = await read('web')(path);
    if (result.workflow_runs)
      Object.assign(result.workflow_runs[1], {
        event: 'schedule',
        conclusion: 'success',
      });
    return result;
  };
  assert.equal(await shouldBuild(env, timer), true);
  const cutoff = async (path) =>
    path.startsWith('actions/workflows/')
      ? {
          total_count: 101,
          workflow_runs: Array.from({ length: 100 }, (_, n) => ({
            id: 42 + n,
            status: 'queued',
          })),
        }
      : read('web')(path);
  await assert.rejects(shouldBuild(env, cutoff), /Incomplete Canary history/u);
  assert.equal(await shouldBuild(env, read('web')), false);
  assert.equal(await shouldBuild(env, read(page)), false);
  assert.equal(await shouldBuild(env, read('new route')), true);
  const missingSharedInput = (revision) => async (path) => {
    const result = await read('web')(path);
    if (path === 'git/trees/' + revision + '?recursive=1')
      result.tree = result.tree.filter((item) => item.path !== external[0]);
    return result;
  };
  assert.equal(await shouldBuild(env, missingSharedInput(prior)), true);
  await assert.rejects(
    shouldBuild(env, missingSharedInput(sha)),
    /Missing Desktop input/u
  );
  for (const path of inputs)
    assert.equal(await shouldBuild(env, read(path)), true, path);
  await assert.rejects(
    shouldBuild(env, read('truncated')),
    /Incomplete Desktop inputs/u
  );
});

test('owner updates require governed opt-in and first-attempt Canary success', () => {
  const gate = approval.match(/^    if: (.+)$/mu)[1];
  const seal = sign.match(/id: seal\n        if: (.+)/u)[1];
  const upload = sign.match(/id: owner_upload\n        if: (.+)/u)[1];
  const vars = {
    CANARY_OWNER_RECEIVER: 'true',
    CANARY_OWNER_ENABLED: 'true',
    CANARY_FEED_REPLACE: 'true',
  };
  const github = {
    repository: 'tutur3u/platform',
    ref: 'refs/heads/main',
    ref_protected: true,
    run_attempt: 1,
    event_name: 'workflow_dispatch',
    sha: 'abc',
  };
  const inputs = { canary: true, expected_sha: 'abc', update_test: false };
  const outputs = { owner: 'evidence', owner_artifact: '42', sha256: 'digest' };
  const needs = {
    'canary-admission': { result: 'success', outputs: { build: 'true' } },
    'canary-build': { result: 'success' },
    'canary-sign': { result: 'success', outputs },
  };
  const steps = { seal: { outcome: 'success', outputs } };
  const run = (condition, changes = {}) =>
    expressions.evaluateExpression(condition, {
      github,
      inputs,
      needs,
      vars,
      steps,
      ...changes,
    });
  for (const step of [gate, seal, upload]) {
    assert.equal(run(step), true);
    assert.equal(run(step, { vars: {} }), false);
    for (const name of Object.keys(vars))
      assert.equal(run(step, { vars: { ...vars, [name]: 'false' } }), false);
    assert.equal(run(step, { github: { ...github, run_attempt: 2 } }), false);
  }
  assert.equal(run(upload, { steps: {} }), false);
  assert.equal(
    run(gate, {
      github: { ...github, event_name: 'schedule' },
      inputs: {},
    }),
    true
  );
  for (const change of [
    { ref: 'refs/heads/other' },
    { ref_protected: false },
    { repository: 'fork/repo' },
    { event_name: 'pull_request' },
    { event_name: 'pull_request_target' },
    { event_name: 'push' },
  ])
    assert.equal(run(gate, { github: { ...github, ...change } }), false);
  for (const change of [
    { canary: false },
    { update_test: true },
    { withdraw_owner: true },
    { expected_sha: 'other' },
  ])
    assert.equal(run(gate, { inputs: { ...inputs, ...change } }), false);
  for (const [name, job] of Object.entries(needs))
    for (const result of ['cancelled', 'failure', 'skipped'])
      assert.equal(
        run(gate, {
          needs: { ...needs, [name]: { ...job, result } },
        }),
        false
      );
  for (const name of Object.keys(outputs))
    assert.equal(
      run(gate, {
        needs: {
          ...needs,
          'canary-sign': {
            result: 'success',
            outputs: { ...outputs, [name]: '' },
          },
        },
      }),
      false
    );

  const stop = withdraw.match(/^    if: (.+)$/mu)[1];
  const request = {
    inputs: { ...inputs, canary: false, withdraw_owner: true },
    vars: {
      CANARY_FEED_REPLACE: 'true',
      CANARY_OWNER_WITHDRAW_ENABLED: 'true',
    },
  };
  assert.equal(run(stop, request), true);
  assert.equal(run(stop, { ...request, vars: {} }), false);
  assert.equal(run(gate, request), false);
  for (const change of [
    { canary: true },
    { update_test: true },
    { withdraw_owner: false },
  ])
    assert.equal(
      run(stop, { ...request, inputs: { ...request.inputs, ...change } }),
      false
    );
  for (const event_name of ['schedule', 'pull_request', 'pull_request_target'])
    assert.equal(
      run(stop, { ...request, github: { ...github, event_name } }),
      false
    );
});

test('only the exact encrypted owner artifact reaches the approval job', () => {
  assert.match(approval, /^    environment: desktop-owner-approval$/mu);
  assert.match(withdraw, /^    environment: desktop-owner-withdraw$/mu);
  assert.match(
    approval,
    /^    needs: \[canary-admission, canary-build, canary-sign\]$/mu
  );
  assert.ok(
    sign.includes(
      'owner_artifact: ${{ steps.owner_upload.outputs.artifact-id }}'
    )
  );
  assert.ok(
    approval.includes(
      'artifact-ids: ${{ needs.canary-sign.outputs.owner_artifact }}'
    )
  );
  assert.ok(
    approval.includes('CANARY_EVIDENCE: ${{ needs.canary-sign.outputs.owner }}')
  );
  assert.doesNotMatch(
    sign + build + admit,
    /CANARY_APPROVAL_KEY|CANARY_FEED_WRITE_KEY/u
  );
  assert.doesNotMatch(
    approval + withdraw,
    /APPLE_|MACOS_|SIGNING_AGE_KEY|actions\/cache|node_modules/u
  );
  assert.doesNotMatch(
    withdraw,
    /CANARY_APPROVAL|ci-sign|download-artifact|upload-artifact/u
  );
  const privileged = (job) =>
    job.split('\n      - ').filter((step) => step.includes('secrets.'));
  const steps = privileged(approval);
  assert.equal(steps.length, 3);
  assert.doesNotMatch(workflow, /CANARY_RELEASE_RECEIPT|CANARY_FEED_TOKEN/);
  assert.match(steps[0], /ci-approval\.mjs current/);
  assert.match(steps[1], /secrets\.CANARY_APPROVAL_KEY/);
  assert.doesNotMatch(steps[1], /CANARY_FEED_WRITE_KEY/);
  assert.match(steps[1], /ci-approval\.mjs approve/);
  for (const step of [steps[0], steps[2], withdraw]) {
    assert.doesNotMatch(step, /CANARY_APPROVAL_KEY/);
    assert.match(step, /secrets\.CANARY_FEED_WRITE_KEY/);
    assert.match(step, /secrets\.CANARY_FEED_HOST_KEY/);
  }
  for (const step of steps.slice(1))
    assert.ok(
      step.includes('CANARY_CHECKED_HEAD: ${{ steps.current.outputs.head }}')
    );
  assert.match(steps[2], /ci-approval\.mjs publish/);
  assert.equal(approval.match(/ci-main\.mjs/gu).length, 3);
  assert.ok(
    build.includes('ref: ${{ needs.canary-admission.outputs.source }}')
  );
  for (const job of [build, sign, approval]) {
    assert.ok(
      job.includes('ref: ${{ needs.canary-admission.outputs.source }}')
    );
    assert.ok(job.includes('test "$(git rev-parse HEAD)" = "$CANARY_SOURCE"'));
  }
  for (const job of [build, sign, approval])
    assert.ok(
      job.includes(
        'CANARY_SOURCE: ${{ needs.canary-admission.outputs.source }}'
      )
    );
  assert.equal(privileged(withdraw).length, 1);
  assert.match(withdraw, /secrets\.CANARY_EXPECTED_HEAD/u);
  assert.match(withdraw, /ci-approval\.mjs withdraw/u);
});

test('only confirmed delivery counts and uncertain writes require reconciliation', async () => {
  const sha = 'f'.repeat(40);
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_SHA: sha,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_RUN_ID: '44',
    CANARY_OWNER_ENABLED: 'true',
  };
  const read =
    (conclusion, assisted = false) =>
    async (path) => {
      if (path === 'branches/main')
        return { name: 'main', protected: true, commit: { sha } };
      if (path.startsWith('actions/workflows/'))
        return {
          total_count: assisted ? 3 : 2,
          workflow_runs: [
            { id: 44 },
            ...(assisted
              ? [
                  {
                    id: 45,
                    head_sha: sha,
                    head_branch: 'main',
                    status: 'completed',
                  },
                ]
              : []),
            { id: 43, head_sha: sha, head_branch: 'main', status: 'completed' },
          ],
        };
      if (path.includes('/45/jobs'))
        return {
          total_count: 2,
          jobs: [
            {
              name: 'canary-sign',
              conclusion: 'success',
              steps: [
                {
                  name: 'Verify the signed ZIP and encrypt for one device',
                  conclusion: 'skipped',
                },
              ],
            },
            { name: 'canary-approval', conclusion: 'skipped' },
          ],
        };
      return {
        total_count: 2,
        jobs: [
          {
            name: 'canary-sign',
            conclusion: 'success',
            steps: [
              {
                name: 'Verify the signed ZIP and encrypt for one device',
                conclusion: 'success',
              },
            ],
          },
          {
            name: 'canary-approval',
            conclusion,
            steps: [
              {
                name: 'Revalidate the offer and replace only the private feed snapshot',
                conclusion,
              },
            ],
          },
        ],
      };
    };
  for (const assisted of [false, true]) {
    assert.equal(await shouldBuild(env, read('skipped', assisted)), true);
    await assert.rejects(
      shouldBuild(env, read('failure', assisted)),
      /Reconcile/
    );
    assert.equal(await shouldBuild(env, read('success', assisted)), false);
  }
  for (const status of ['failure', 'cancelled'])
    await assert.rejects(shouldBuild(env, read(status)), /Reconcile/);
  assert.equal(await shouldBuild(env, read('success')), false);
});
