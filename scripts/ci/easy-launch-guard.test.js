const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { validLaunch } = require('./easy-launch-guard');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const job = readWorkflow('easy-parent-app-build.yaml', { raw: true }).jobs[
  'launch-ios'
];

test('the diagnostic upload cannot replace the launch or its output', () => {
  assert.ok(validLaunch(job));
  for (const change of [
    (copy) => copy.steps.reverse(),
    (copy) => copy.steps.push({ run: 'true' }),
    (copy) => (copy.steps.at(-2)['continue-on-error'] = true),
    (copy) => (copy.steps.at(-1).id = 'launch'),
    (copy) => (copy.steps.at(-1).with.path = '*'),
    (copy) => (copy.outputs.tested_sha = 'other'),
  ]) {
    const copy = structuredClone(job);
    change(copy);
    assert.ok(!validLaunch(copy));
  }
});

test('a successful log capture preserves launch failure and filters raw output', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'easy-launch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const result = spawnSync(
    'bash',
    [
      '-ec',
      `bash() {
        echo "EASY launch boot: 7s (exit 0)"
        echo "EASY launch start: 1s (exit 0) private"
        echo "Test Case private testReleaseLaunch private started"
        echo "    t =     1.20s Waiting 5s for private"
        echo "    t =     1.30s Private words"
        echo "EASY launch machine: load 9.12, memory free 7%, busiest Xcode 180%"
        echo "EASY launch machine: load 9.12, memory free 7%, busiest private words 180%"
        echo "EASY launch output left open"
        echo "EASY launch test: 9s (exit 65)"
        echo "Test Case private testReleaseLaunch private failed" >&2
        return 65
      }
      ${job.steps.at(-2).run}`,
    ],
    { env: { PATH: process.env.PATH, RUNNER_TEMP: dir, BUILD_NUMBER: '1' } }
  );
  assert.equal(result.status, 65);
  assert.equal(
    fs.readFileSync(path.join(dir, 'easy-launch.log'), 'utf8'),
    'EASY launch started\nEASY launch boot: 7s (exit 0)\nSimulator test started\nSimulator step 1.20s Waiting\nEASY launch machine: load 9.12, memory free 7%, busiest Xcode 180%\nEASY launch output left open\nEASY launch test: 9s (exit 65)\nSimulator test failed\n'
  );
});
