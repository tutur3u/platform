import assert from 'node:assert/strict';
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
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  for (const job of [build, sign, smoke]) {
    const condition = job.match(/^ {4}if: (.+)$/mu)[1];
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
  ]);
  assert.equal(workflow.match(/permissions:/gu).length, 1);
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

test('credentials reach one step of a job that runs no dependency code', () => {
  for (const job of [build, smoke])
    assert.doesNotMatch(job, /secrets\.|vars\.|environment:/u);
  assert.match(sign, /^ {4}environment: desktop-beta$/mu);
  const privileged = sign
    .split('\n      - ')
    .filter((step) => /secrets\./u.test(step));
  assert.equal(privileged.length, 1);
  assert.deepEqual(sign.match(/^ {8}run: .+$/gmu), [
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
