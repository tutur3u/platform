import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const read = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const workflow = await read('.github/workflows/desktop-nightly-release.yaml');
const [build, rest] = workflow.split('\n  build:\n')[1].split('\n  sign:\n');
const [sign, smoke] = rest.split('\n  smoke:\n');

test('only a chosen commit on main is released, by hand and read-only', () => {
  const on = workflow.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  for (const job of [build, sign, smoke]) {
    const condition = job.match(/^ {4}if: (.+)$/mu)[1];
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
  assert.deepEqual(
    workflow.match(/^ {4}runs-on: .+$/gmu),
    Array(3).fill('    runs-on: ${{ inputs.runner }}')
  );
  assert.equal(workflow.match(/permissions:/gu).length, 1);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/mu);
  assert.equal(
    workflow.split('persist-credentials: false').length,
    workflow.split('actions/checkout@').length
  );
  for (const [, reference] of workflow.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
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
    '        run: node scripts/desktop-nightly/sign.mjs',
  ]);
});
