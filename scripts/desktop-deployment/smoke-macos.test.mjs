import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { evaluateExpression } from '../ci/github-expression-test-helper.js';
import { smokeMacos } from './smoke-macos.mjs';

const workflow = readFileSync(
  new URL('../../.github/workflows/desktop-beta.yaml', import.meta.url),
  'utf8'
);
const job = workflow
  .split('\n  macos-smoke:\n')[1]
  .split('\n  approval-summary:\n')[0];
const publish = workflow
  .split('\n  publish:\n')[1]
  .split('\n  report-beta-status:\n')[0];

test('fresh Mac starts only the staged package and never holds a credential', () => {
  assert.match(job, /needs: \[sign-macos, release-status, qualify\]/u);
  assert.match(job, /runs-on: macos-latest\n/u);
  assert.match(job, /permissions:\n {6}contents: write\n {4}outputs:/u);
  assert.doesNotMatch(
    job,
    /secrets\.|environment:|id-token|upload-artifact|download-artifact|continue-on-error|uses: \.\//u
  );
  assert.match(
    job,
    /ref: \$\{\{ github\.sha \}\}\n +persist-credentials: false/u
  );
  const [settings, ...steps] = job.split('\n      - ');
  // A variable of the job or the workflow would reach the started app.
  assert.doesNotMatch(workflow.split('\njobs:\n')[0], /\nenv:/u);
  assert.doesNotMatch(settings, /\n {4}env:|github\.token/u);
  const download = steps.find((step) => step.includes('staged-release.mjs'));
  const launch = steps.find((step) => step.includes('smoke-macos.mjs'));
  // Only the download step sees the token, so the started app never does.
  assert.deepEqual(
    steps.filter((step) => step.includes('github.token')),
    [download]
  );
  for (const step of [download, launch])
    for (const line of [
      'STAGED_RELEASE_ID: ${{ needs.sign-macos.outputs.release_id }}',
      'STAGED_SHA256: ${{ needs.sign-macos.outputs.sha256 }}',
    ])
      assert.ok(step.includes(line), line);
  assert.ok(
    launch.includes(
      'BUILD_ATTEMPT: ${{ needs.sign-macos.outputs.build_attempt }}'
    )
  );
  assert.deepEqual(
    [...job.matchAll(/^ +- uses: actions\/(.+?)@[a-f0-9]{40} /gmu)].map(
      (m) => m[1]
    ),
    ['checkout', 'setup-node']
  );
  assert.deepEqual(
    [...job.matchAll(/^ +run: (.+)$/gmu)].map((m) => m[1]),
    [
      'node scripts/desktop-deployment/staged-release.mjs fetch',
      'node scripts/desktop-deployment/smoke-macos.mjs',
    ]
  );
  assert.ok(job.includes('sha256: ${{ steps.smoke.outputs.sha256 }}'));
  assert.ok(
    publish.includes(
      'TESTED_MACOS_SHA256: ${{ needs.macos-smoke.outputs.sha256 }}'
    )
  );
});

test('launch requires an exact manual signed build and qualification success outside dry runs', () => {
  const expression = job.match(/^ {4}if: (.+)$/mu)[1];
  const valid = {
    inputs: { dry_run: false },
    github: { event_name: 'workflow_dispatch', ref: 'refs/heads/main' },
    needs: {
      'sign-macos': { result: 'success', outputs: { release_id: '159' } },
      qualify: { result: 'success' },
      'release-status': {
        result: 'success',
        outputs: { enabled: 'true', superseded: 'false', platforms: 'macos' },
      },
    },
  };
  assert.equal(evaluateExpression(expression, valid), true);
  for (const [path, value] of [
    ['github.event_name', 'pull_request'],
    ['github.ref', 'refs/heads/other'],
    ['inputs.dry_run', true],
    ['needs.sign-macos.outputs.release_id', ''],
    ['needs.release-status.outputs.enabled', 'false'],
    ['needs.release-status.outputs.superseded', 'true'],
    ...['sign-macos', 'qualify', 'release-status'].flatMap((id) =>
      ['failure', 'skipped', 'cancelled'].map((result) => [
        `needs.${id}.result`,
        result,
      ])
    ),
  ]) {
    const ctx = structuredClone(valid);
    const parts = path.split('.');
    const last = parts.pop();
    parts.reduce((o, k) => o[k], ctx)[last] = value;
    assert.equal(
      evaluateExpression(expression, ctx),
      false,
      `${path}=${value}`
    );
  }
});

function fixture(t, fault) {
  const root = mkdtempSync(join(tmpdir(), 'desktop smoke-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, 'desktop-artifacts');
  const name = 'Tuturuuu-macos-universal.dmg';
  const image = join(folder, name);
  const installed = join(root, 'Applications/Tuturuuu.app');
  const sha256 = createHash('sha256').update('signed image').digest('hex');
  const env = {
    HOME: root,
    RUNNER_TEMP: root,
    GITHUB_SHA: 'a'.repeat(40),
    GITHUB_RUN_ID: '408',
    GITHUB_RUN_ATTEMPT: '2',
    BUILD_ATTEMPT: '1',
    STAGED_RELEASE_ID: '159',
    STAGED_SHA256: sha256,
    GITHUB_ACTIONS: 'true',
    RUNNER_ENVIRONMENT: 'github-hosted',
    GITHUB_JOB: 'macos-smoke',
    GITHUB_WORKFLOW_REF:
      'tutur3u/platform/.github/workflows/desktop-beta.yaml@refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    DESKTOP_BUILD: '58',
    DESKTOP_VERSION: '1.2.3',
  };
  mkdirSync(folder);
  writeFileSync(image, 'signed image');
  writeFileSync(
    join(folder, 'verified-macos.json'),
    JSON.stringify({
      name,
      platform: 'macos',
      verification: 'developer-id-notarized-stapled',
      sha256,
      source: env.GITHUB_SHA,
      run: env.GITHUB_RUN_ID,
    })
  );
  const calls = [];
  const run = (file, args, input) => {
    const tool = basename(file);
    calls.push([tool, ...args]);
    if (fault === args[0] || fault === tool) throw new Error('fixture refused');
    if (tool === 'hdiutil' && args[0] === 'attach') {
      const contents = join(args.at(-2), 'Tuturuuu.app/Contents');
      mkdirSync(contents, { recursive: true });
      writeFileSync(join(contents, 'embedded.provisionprofile'), 'fixture');
    }
    if (tool === 'plutil')
      return {
        CFBundleIdentifier: 'com.tuturuuu.app.mobile',
        CFBundleExecutable: 'Tuturuuu',
        CFBundleShortVersionString: '1.2.3',
        CFBundleVersion: fault === 'version' ? '57' : '58',
      }[args[1]];
    if (tool === 'codesign' && args[0] === '-d') return 'fixture entitlements';
    if (tool === 'python3') assert.equal(input, 'fixture entitlements');
    if (tool === 'ditto') {
      cpSync(args.at(-2), args.at(-1), { recursive: true });
      if (fault === 'copy') writeFileSync(join(installed, 'extra'), 'changed');
    }
    if (args[0] === 'swift') {
      assert.equal(args.at(-1), installed);
      if (fault === 'image') writeFileSync(image, 'changed');
      if (fault === 'installed')
        writeFileSync(join(installed, 'extra'), 'changed');
    }
    return '';
  };
  return {
    calls,
    sha256,
    env,
    installed,
    check: (uid = 501, effective = uid) =>
      smokeMacos(
        {
          env,
          platform: 'darwin',
          getuid: () => uid,
          geteuid: () => effective,
        },
        run
      ),
  };
}

test('receipt, trust and exact installed app are checked before launching after eject', async (t) => {
  const { calls, check, sha256, installed } = fixture(t);
  assert.equal(await check(), sha256);
  const names = calls.map(([tool, ...args]) => [tool, args[0]].join(' '));
  const signatures = calls.filter(
    ([tool, ...args]) => tool === 'codesign' && args.includes('-R')
  );
  assert.equal(signatures.length, 3);
  for (const args of signatures) {
    // codesign treats an unprefixed argument as a requirements file.
    assert.equal(
      args[args.indexOf('-R') + 1],
      '=anchor apple generic and certificate leaf[subject.OU] = "8H6TTBD6T8" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
    );
  }
  assert.ok(names.includes('xcrun stapler'));
  assert.equal(names.filter((x) => x === 'spctl --assess').length, 2);
  assert.ok(calls.find((c) => c[0] === 'ditto').includes('--qtn'));
  assert.ok(calls.find((c) => c[1] === 'attach').includes('-readonly'));
  assert.deepEqual(
    calls
      .filter((c) => c[1] === '-d' && c.at(-1) === installed)
      .map((c) => c[3]),
    ['arm64', 'x86_64']
  );
  assert.ok(names.indexOf('hdiutil detach') > names.indexOf('ditto --rsrc'));
  assert.ok(
    names.lastIndexOf('spctl --assess') > names.indexOf('hdiutil detach')
  );
  assert.equal(names.at(-1), 'xcrun swift');
});

test('root or changed effective user cannot start any native smoke step', async (t) => {
  const f = fixture(t);
  for (const [uid, effective] of [
    [0, 0],
    [501, 0],
    [501, 502],
  ]) {
    await assert.rejects(f.check(uid, effective));
  }
  assert.deepEqual(f.calls, []);
});

for (const [field, value] of [
  ['STAGED_RELEASE_ID', ''],
  ['STAGED_RELEASE_ID', '1,2'],
  ['STAGED_SHA256', ''],
  ['STAGED_SHA256', 'b'.repeat(64)],
  ['BUILD_ATTEMPT', '3'],
  ['GITHUB_RUN_ATTEMPT', '0'],
  ['RUNNER_ENVIRONMENT', 'self-hosted'],
  ['GITHUB_JOB', 'build'],
  ['GITHUB_EVENT_NAME', 'pull_request'],
  ['GITHUB_SHA', 'b'.repeat(40)],
  ['GITHUB_RUN_ID', '409'],
  ['DESKTOP_BUILD', '1;false'],
]) {
  test(`rejects unexpected ${field} before invoking native tools`, async (t) => {
    const f = fixture(t);
    f.env[field] = value;
    await assert.rejects(f.check);
    assert.deepEqual(f.calls, []);
  });
}

for (const fault of [
  'codesign',
  'stapler',
  'spctl',
  'verify',
  'attach',
  'version',
  'python3',
  'copy',
  'detach',
  'swift',
  'image',
  'installed',
]) {
  test(`failed ${fault} check cannot produce a publishable digest`, async (t) => {
    const f = fixture(t, fault);
    await assert.rejects(f.check);
    if (!['swift', 'image', 'installed'].includes(fault))
      assert.ok(!f.calls.some((c) => c[1] === 'swift'));
    if (['version', 'python3', 'copy'].includes(fault))
      assert.ok(f.calls.some((c) => c[1] === 'detach'));
  });
}

test('an existing installed app is never merged or launched', async (t) => {
  const f = fixture(t);
  mkdirSync(f.installed, { recursive: true });
  await assert.rejects(f.check);
  assert.ok(!f.calls.some((c) => c[0] === 'ditto' || c[1] === 'swift'));
});
