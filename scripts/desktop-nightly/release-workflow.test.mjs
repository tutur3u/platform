import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { isNewer } from '../../apps/desktop/app/src/main/update-notice.ts';
import { OLD_VERSION, renumber } from './old-app.mjs';

const read = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const workflow = await read('.github/workflows/desktop-nightly-release.yaml');
const [build, rest] = workflow.split('\n  build:\n')[1].split('\n  sign:\n');
const [sign, smoke] = rest
  .split('\n  canary-admission:\n')[0]
  .split('\n  smoke:\n');

test('only a chosen commit on main is released, by hand and read-only', () => {
  const on = workflow.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), [
    '  schedule',
    '  workflow_dispatch',
  ]);
  for (const job of [build, sign, smoke]) {
    const condition = job.match(/^ {4}if: (.+)$/mu)[1];
    assert.ok(condition.includes("github.event_name == 'workflow_dispatch'"));
    assert.ok(!condition.includes('||'));
    assert.ok(condition.includes('&& !inputs.withdraw_owner &&'));
    assert.match(condition, /^inputs\.canary != true && /u);
    assert.match(condition, /github\.repository == 'tutur3u\/platform'/u);
    assert.match(condition, /github\.ref == 'refs\/heads\/main'/u);
    assert.match(condition, /github\.sha == inputs\.expected_sha/u);
  }
  assert.match(on, /^ {8}options: \[macos-latest, macos-15\]$/mu);
  // Whatever name a run is started with, the credentials go to these two only.
  assert.ok(
    sign.includes(
      `contains(fromJSON('["macos-latest","macos-15"]'), inputs.runner)\n`
    )
  );
  assert.deepEqual(workflow.match(/^ {4}runs-on: .+$/gmu), [
    ...Array(3).fill('    runs-on: ${{ inputs.runner }}'),
    '    runs-on: ubuntu-latest',
    ...Array(2).fill('    runs-on: macos-15'),
    ...Array(2).fill('    runs-on: ubuntu-latest'),
  ]);
  assert.equal(workflow.match(/permissions:/gu).length, 5);
  assert.match(
    workflow,
    /canary-admission:\n    if: [^\n]+\n    permissions:\n      contents: read\n      actions: read\n      deployments: read\n    outputs:/u
  );
  assert.doesNotMatch(workflow, /: write\b/u);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/mu);
  assert.equal(
    workflow.split('persist-credentials: false').length,
    workflow.split('actions/checkout@').length
  );
  const wrapper = './.github/actions/run-with-turbo-remote-cache';
  const unsigned = workflow
    .split('\n  canary-build:\n')[1]
    .split('\n  canary-sign:\n')[0];
  const localSteps = unsigned
    .split('\n      - ')
    .filter((step) => step.includes('uses: ' + wrapper));
  assert.equal(localSteps.length, 1);
  const [step] = localSteps;
  const [name, env, discovery, action, inputs, command, ...lines] =
    step.split('\n');
  assert.equal(name, 'name: Test app and pages and package without signing');
  assert.equal(env, '        env:');
  assert.equal(discovery, "          CSC_IDENTITY_AUTO_DISCOVERY: 'false'");
  assert.equal(action, '        uses: ' + wrapper);
  assert.equal(inputs, '        with:');
  assert.equal(command, '          command: |');
  assert.ok(
    lines.length > 0 && lines.every((line) => line.startsWith('            '))
  );
  assert.doesNotMatch(step, /secrets\.|vars\.|environment:/u);
  assert.equal(workflow.split('uses: ' + wrapper).length, 2);
  for (const [, reference] of workflow.matchAll(/uses: (\S+)/gu)) {
    if (reference === wrapper) continue;
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  }
});

test('public identity fixtures match the pinned app even in shallow checkouts', async () => {
  const commit = '0aa4517e500858741c9902c39f26bd05417c8e76';
  const git = (...args) => spawnSync('git', args, { cwd: import.meta.dirname });
  const present = git('cat-file', '-e', commit).status === 0;
  const files = {
    'packaging/engine.json':
      'a3ea9e4aa882687ee19ee5491a83416384be8ca52252d1745faf1f5737563b9e',
    'packaging/electron-builder.json':
      '0de2920b48979807de37088c4e29a3d041bb2b6172e00e8c67f02ac584874341',
    'src/main/config.ts':
      'c392ddfa7dc3115995e6e882032a4a847ded1916d49bfb2b87596056ffe4a087',
    'package-pin.json':
      'b287ea444b7f3d1ddaa06cf9f6c83d3abacc559619b0ef9934f18199255ea972',
  };
  for (const [name, digest] of Object.entries(files)) {
    const bytes = await readFile(
      new URL('./stable-inputs/' + name, import.meta.url)
    );
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      digest,
      name
    );
    if (present) {
      const path = name === 'package-pin.json' ? 'package.json' : name;
      const original = git('show', commit + ':apps/desktop/app/' + path);
      assert.equal(original.status, 0, path);
      assert.deepEqual(bytes, original.stdout, path);
    }
  }
});

test('manual release jobs use the frozen public app before numbering or signing', () => {
  for (const job of [build, sign, smoke]) {
    assert.ok(job.includes('ref: 0aa4517e500858741c9902c39f26bd05417c8e76'));
    const check = job.indexOf(
      'git -C public-input rev-parse HEAD:apps/desktop/app)" = f24e0ccc6535886fd56174ced9ea32d82f252624'
    );
    const move = job.indexOf(
      'mv public-input/apps/desktop/app apps/desktop/app'
    );
    const version = job.indexOf(
      'test "$(plutil -extract version raw -o - apps/desktop/app/package.json)" = "$EXPECTED_VERSION"'
    );
    assert.ok(job.includes('EXPECTED_VERSION: ${{ inputs.public_version }}'));
    assert.ok(
      check > 0 &&
        check < move &&
        move < version &&
        version < job.indexOf('actions/setup-node@')
    );
  }
  assert.ok(
    !workflow.split('\n  canary-admission:\n')[1].includes('public-input')
  );
});

test('credentials reach one step of a job that runs no dependency code', () => {
  for (const job of [build, smoke])
    assert.doesNotMatch(job, /secrets\.|vars\.|environment:/u);
  assert.match(sign, /^ {4}environment: desktop-beta$/mu);
  const privileged = sign
    .split('\n      - ')
    .filter((step) => /secrets\./u.test(step));
  assert.equal(privileged.length, 1);
  assert.deepEqual(sign.match(/^ {8}run: .+$/gmu), [
    '        run: |',
    '        run: node scripts/desktop-nightly/old-app.mjs',
    '        run: node scripts/desktop-nightly/sign.mjs',
    '        run: |',
  ]);
});

test('the older app of the update test can never be published', () => {
  const [input] = workflow.match(/^ {6}update_test:\n(?: {8}.+\n)+/mu);
  assert.match(input, /^ {8}default: false\n {8}type: boolean$/mu);
  const steps = (job, name) =>
    job.split('\n      - ').filter((step) => step.includes(name));
  // Both jobs number it, and an ordinary run does in neither.
  for (const job of [build, sign]) {
    const numbers = steps(job, 'old-app.mjs');
    assert.equal(numbers.length, 1);
    assert.match(numbers[0], /^ {8}if: inputs\.update_test$/mu);
  }
  // Publishing takes only a whole release folder with its checksums.
  const [less] = steps(sign, 'Keep only the zip');
  assert.match(less, /^ {8}if: inputs\.update_test$/mu);
  assert.match(
    less,
    /^ {10}rm Tuturuuu-macos-arm64\.dmg releases\.json SHA256SUMS$/mu
  );
  const uploads = steps(sign, 'actions/upload-artifact@');
  assert.equal(uploads.length, 2);
  const [older, release] = uploads;
  assert.ok(sign.indexOf(less) < sign.indexOf(older));
  assert.match(older, /^ {8}if: inputs\.update_test$/mu);
  assert.match(
    older,
    /^ {10}name: desktop-update-test-\$\{\{ github\.sha \}\}$/mu
  );
  assert.match(older, /^ {10}retention-days: 1$/mu);
  assert.match(release, /^ {8}if: \$\{\{ !inputs\.update_test \}\}$/mu);
  assert.match(
    release,
    /^ {10}name: desktop-nightly-\$\{\{ github\.sha \}\}$/mu
  );
  assert.match(smoke, /^ {4}if: .+ && !inputs\.update_test$/mu);
  assert.doesNotMatch(workflow, /\bgh |contents: write/u);
});

test('only the number of the older app is another one', async () => {
  const numbered = (text) => renumber(text, 'version', '1.0.0', OLD_VERSION);
  assert.equal(numbered('{"version": "1.0.0"}'), '{"version": "0.9.9"}');
  const twice = '"version": "1.0.0"'.repeat(2);
  for (const text of ['{}', '{"version": "1.0.1"}', twice])
    assert.throws(() => numbered(text), /No single version/u);
  assert.ok(isNewer('1.0.0', OLD_VERSION));
  assert.match(
    await read('scripts/desktop-nightly/old-app.mjs'),
    /GITHUB_ACTIONS !== 'true'/u
  );
});
