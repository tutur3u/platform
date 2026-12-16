// Several staging-verified main commits can share one pending migration set,
// so two production runs can wait for approval over the same range. The deploy
// job re-reads the production marker after the coordinator lease: the second
// approval must refuse instead of pushing again or moving the marker back.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const workflow = readFileSync(
  new URL('../../.github/workflows/supabase-production.yaml', import.meta.url),
  'utf8'
);
const STEP = '- name: Require the production migration base to be unchanged';

function fenceScript() {
  const lines = workflow.slice(workflow.indexOf(STEP)).split('\n');
  const runLine = lines.findIndex((line) => /^\s+run: \|$/.test(line));
  assert.ok(runLine > 0, 'the fence step has a run block');
  const body = [];
  for (const line of lines.slice(runLine + 1)) {
    if (line.trim() !== '' && !line.startsWith(' '.repeat(10))) break;
    body.push(line.slice(10));
  }
  return body.join('\n');
}

const BASE = 'a'.repeat(40);
const TARGET = 'b'.repeat(40);

function runFence(t, { currentBase, resolverExit = 0 }) {
  const dir = mkdtempSync(join(tmpdir(), 'migration-base-fence-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const argsFile = join(dir, 'args');
  // Stands in for `node … resolve-changed-files.ts`: records its arguments and
  // writes the marker base the GitHub deployments API would return.
  const fakeNode = join(dir, 'node');
  writeFileSync(
    fakeNode,
    `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "$FAKE_ARGS"\nif [ -n "$FAKE_BASE" ]; then printf 'base_sha=%s\\nhead_sha=%s\\n' "$FAKE_BASE" "$TARGET_SHA" >> "$GITHUB_OUTPUT"; fi\nexit "$FAKE_EXIT"\n`
  );
  chmodSync(fakeNode, 0o755);
  const result = spawnSync('bash', ['-c', fenceScript()], {
    encoding: 'utf8',
    env: {
      BASE_SHA: BASE,
      FAKE_ARGS: argsFile,
      FAKE_BASE: currentBase ?? '',
      FAKE_EXIT: String(resolverExit),
      PATH: `${dir}:${process.env.PATH}`,
      RUNNER_TEMP: dir,
      TARGET_SHA: TARGET,
    },
  });
  let args = '';
  try {
    args = readFileSync(argsFile, 'utf8');
  } catch {}
  return { ...result, args };
}

test('an unchanged production marker lets the approved run push', (t) => {
  const run = runFence(t, { currentBase: BASE });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(
    run.args,
    /resolve-changed-files\.ts\n--head-sha\nb{40}\n--ref-name\nproduction\n--require-deployment-range/
  );
});

test('a stale second approval refuses once another run moved the marker', (t) => {
  const run = runFence(t, { currentBase: 'c'.repeat(40) });
  assert.equal(run.status, 1);
  assert.match(
    run.stdout,
    /::error::The production migration marker moved from a{40} to c{40} after evaluation; another run applied this range\. Do not replay\./
  );
});

test('an unreadable marker range refuses', (t) => {
  const run = runFence(t, { currentBase: BASE, resolverExit: 1 });
  assert.equal(run.status, 1);
  assert.match(
    run.stdout,
    /Cannot re-read the production migration marker range/
  );
});

test('a missing current marker refuses', (t) => {
  const run = runFence(t, {});
  assert.equal(run.status, 1);
  assert.match(run.stdout, /marker moved from a{40} to none/);
});
