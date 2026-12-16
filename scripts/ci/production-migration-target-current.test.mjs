import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const script = resolve(
  import.meta.dirname,
  'production-migration-target-current.sh'
);
const target = 'a'.repeat(40);
const tip = 'b'.repeat(40);
const tree = 'c'.repeat(40);

// The fake gh answers from environment values and records each request.
const fakeGh = `#!/usr/bin/env node
const fs = require('node:fs');
const request = process.argv[3];
fs.appendFileSync(process.env.REQUEST_LOG, request + '\\n');
const kind = request.includes('/compare/') ? 'compare' : request.includes('/contents/') ? 'contents' : 'ref';
if (process.env.FAKE_FAIL === kind) process.exit(1);
const out = (value) => { process.stdout.write(value + '\\n'); process.exit(0); };
if (request.endsWith('/git/ref/heads/main')) out(process.env.FAKE_TIP);
if (request.includes('/compare/')) out(process.env.FAKE_STATUS);
if (request.includes('/contents/apps/database/supabase?ref=')) {
  const ref = request.split('ref=')[1];
  out(ref === process.env.TARGET_SHA ? process.env.FAKE_TARGET_TREE : process.env.FAKE_TIP_TREE);
}
process.exit(8);
`;

function run(t, overrides = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'target-current-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'gh'), fakeGh, { mode: 0o755 });
  const log = join(directory, 'requests');
  writeFileSync(log, '');
  const result = spawnSync('/bin/bash', [script], {
    encoding: 'utf8',
    env: {
      PATH: `${directory}:${process.env.PATH}`,
      REQUEST_LOG: log,
      GITHUB_REPOSITORY: 'example/platform',
      TARGET_SHA: target,
      FAKE_TIP: tip,
      FAKE_STATUS: 'ahead',
      FAKE_TARGET_TREE: tree,
      FAKE_TIP_TREE: tree,
      ...overrides,
    },
  });
  return {
    ...result,
    requests: () => spawnSync('cat', [log]).stdout.toString(),
  };
}

test('the exact main tip is current without further reads', (t) => {
  const result = run(t, { FAKE_TIP: target });
  assert.equal(result.status, 0, result.stdout);
  assert.equal(
    result.requests(),
    'repos/example/platform/git/ref/heads/main\n'
  );
});

test('an ancestor with an unchanged migrations tree is current', (t) => {
  const result = run(t);
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /identical migrations tree/);
  assert.match(
    result.requests(),
    new RegExp(`compare/${target}\\.\\.\\.${tip}\\n`)
  );
});

for (const [label, overrides, reason] of [
  [
    'migrations changed on main',
    { FAKE_TIP_TREE: 'd'.repeat(40) },
    /migrations changed/,
  ],
  ['target not an ancestor', { FAKE_STATUS: 'diverged' }, /does not descend/],
  ['target ahead of main', { FAKE_STATUS: 'behind' }, /does not descend/],
  [
    'unreadable target tree',
    { FAKE_TARGET_TREE: '', FAKE_TIP_TREE: '' },
    /cannot read/,
  ],
  ['main not a commit', { FAKE_TIP: '' }, /did not resolve/],
  ['short target', { TARGET_SHA: 'abc' }, /not a full commit SHA/],
  ['missing repository', { GITHUB_REPOSITORY: '' }, /GITHUB_REPOSITORY/],
]) {
  test(`superseded or unprovable target refuses: ${label}`, (t) => {
    const result = run(t, overrides);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, reason);
  });
}

for (const failing of ['ref', 'compare', 'contents']) {
  test(`a failing GitHub read refuses: ${failing}`, (t) => {
    const result = run(t, { FAKE_FAIL: failing });
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(
      result.stdout,
      /is the main tip|identical migrations tree/
    );
  });
}
