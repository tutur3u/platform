const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readAllWorkflows } = require('./workflow-yaml-test-helper');

const workflow = readAllWorkflows(undefined, { raw: true })[
  'pr-hold-label.yaml'
];
const job = workflow.jobs.label;
const HOLDS = ['do-not-merge', 'hold:db-migration'];

// Stands in for gh: keeps the labels in a file and records every write.
const GH = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const file = process.env.FAKE_LABELS;
const labels = JSON.parse(fs.readFileSync(file, 'utf8'));
const method = args.includes('-X') ? args[args.indexOf('-X') + 1] : 'GET';
const url = args.find((arg) => arg.startsWith('repos/'));
if (method !== 'GET') fs.appendFileSync(file + '.writes', method + ' ' + url + '\\n');
if (/\\/pulls\\/\\d+$/.test(url)) console.log(process.env.FAKE_STATE);
else if (method === 'GET') { if (labels.length) console.log(labels.join('\\n')); }
else if (process.env.FAKE_IGNORE !== 'true') {
  const next = method === 'POST'
    ? [...labels, args.find((arg) => arg.startsWith('labels[]=')).slice(9)]
    : labels.filter((label) => !url.endsWith('/' + label));
  fs.writeFileSync(file, JSON.stringify(next));
}
`;

function run(t, { labels = [], state = 'open', ignore = false, ...inputs }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hold-label-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  fs.writeFileSync(path.join(dir, 'gh'), GH, { mode: 0o755 });
  const file = path.join(dir, 'labels.json');
  fs.writeFileSync(file, JSON.stringify(labels));
  const result = spawnSync('bash', ['-c', job.steps[0].run], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      FAKE_LABELS: file,
      FAKE_STATE: state,
      FAKE_IGNORE: String(ignore),
      REPOSITORY: 'tutur3u/platform',
      PULL_REQUEST: '12',
      LABEL: 'do-not-merge',
      ACTION: 'set',
      ...inputs,
    },
  });
  const writes = `${file}.writes`;
  return {
    status: result.status,
    labels: JSON.parse(fs.readFileSync(file, 'utf8')),
    writes: fs.existsSync(writes) ? fs.readFileSync(writes, 'utf8') : '',
  };
}

test('hold labels change only by hand, from main and with one permission', () => {
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  const { inputs } = workflow.on.workflow_dispatch;
  assert.deepEqual(inputs.label.options, HOLDS);
  assert.deepEqual(inputs.action.options, ['set', 'remove']);
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(Object.keys(workflow.jobs), ['label']);
  assert.deepEqual(job.permissions, { 'pull-requests': 'write' });
  assert.match(job.if, /github\.ref == 'refs\/heads\/main'/u);
  assert.equal(job.steps.length, 1);
  // Another token would start the pull request checks again.
  assert.equal(job.steps[0].env.GH_TOKEN, '${{ github.token }}');
  assert.doesNotMatch(job.steps[0].run, /\$\{\{/u);
});

test('sets and removes only the requested label', (t) => {
  for (const LABEL of HOLDS) {
    const set = run(t, { labels: ['ready-for-ci'], LABEL });
    assert.equal(set.status, 0);
    assert.deepEqual(set.labels, ['ready-for-ci', LABEL]);
    const removed = run(t, { labels: set.labels, LABEL, ACTION: 'remove' });
    assert.equal(removed.status, 0);
    assert.deepEqual(removed.labels, ['ready-for-ci']);
  }
});

test('repeating a change writes nothing', (t) => {
  for (const inputs of [
    { labels: ['do-not-merge'] },
    { labels: ['ready-for-ci'], ACTION: 'remove' },
  ]) {
    const result = run(t, inputs);
    assert.equal(result.status, 0);
    assert.equal(result.writes, '');
  }
});

test('refuses other labels, bad numbers and closed pull requests', (t) => {
  for (const inputs of [
    { LABEL: 'ready-for-ci' },
    { PULL_REQUEST: '12/../13' },
    { PULL_REQUEST: '0' },
    { ACTION: 'other' },
    { state: 'closed' },
  ]) {
    const result = run(t, inputs);
    assert.notEqual(result.status, 0, JSON.stringify(inputs));
    assert.equal(result.writes, '');
  }
});

test('fails when GitHub does not keep the change', (t) => {
  assert.notEqual(run(t, { ignore: true }).status, 0);
});
