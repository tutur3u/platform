// A Worker whose emitted config binds its build commit as a text var gets a
// new value on every publish. The restore passes it to cf output as a var
// override only when it is the publish SHA, so the strict binding check lets
// that one var differ from the serving version and still checks its value.
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildCommitVarFlags,
  restore,
  SCHEDULES,
} from './serving-workers-restore.mjs';

const sha = 'a'.repeat(40);
const other = 'b'.repeat(40);

test('the emitted build commit becomes a var override only at the publish SHA', () => {
  assert.deepEqual(
    buildCommitVarFlags({ vars: { PLATFORM_BUILD_COMMIT_HASH: sha } }, sha),
    ['--var', `PLATFORM_BUILD_COMMIT_HASH=${sha}`]
  );
  assert.throws(
    () =>
      buildCommitVarFlags({ vars: { PLATFORM_BUILD_COMMIT_HASH: other } }, sha),
    /emitted PLATFORM_BUILD_COMMIT_HASH is not the publish SHA/
  );
  assert.throws(
    () =>
      buildCommitVarFlags({ vars: { PLATFORM_BUILD_COMMIT_HASH: '' } }, sha),
    /not the publish SHA/
  );
  assert.throws(() => buildCommitVarFlags({ vars: { OTHER: sha } }, sha));
  assert.throws(() => buildCommitVarFlags({}, sha));
});

function restoreWith(t, vars) {
  const root = mkdtempSync(path.join(tmpdir(), 'serving-restore-test-'));
  const cwd = process.cwd();
  t.after(() => {
    process.chdir(cwd);
    rmSync(root, { recursive: true, force: true });
  });
  mkdirSync(path.join(root, 'apps/playground'), { recursive: true });
  writeFileSync(
    path.join(root, 'apps/playground/emitted.json'),
    JSON.stringify({ name: 'tuturuuu-playground', vars })
  );
  const outDir = path.join(root, 'out');
  mkdirSync(outDir);
  const calls = [];
  const exec = (command, args) => {
    calls.push([command, args]);
    if (command === 'python3' && args.includes('verify')) {
      const receipt = args[args.indexOf('--receipt') + 1];
      writeFileSync(receipt, JSON.stringify({ configPath: 'emitted.json' }));
    }
  };
  const config = {
    archive: 'native.tar.gz',
    restore: { script: 'restore.py', profile: false, env: () => ({}) },
  };
  process.chdir(root);
  const run = () => restore('playground', sha, root, outDir, exec, config);
  return { run, calls, outDir };
}

const outputArgs = (calls) =>
  calls.find(
    ([command, args]) =>
      command === 'node' && args[0] === 'scripts/ci/void-cf-output.mjs'
  )?.[1];

test('restore passes the build commit override to cf output', (t) => {
  const { run, calls, outDir } = restoreWith(t, {
    PLATFORM_BUILD_COMMIT_HASH: sha,
  });
  run();
  const args = outputArgs(calls);
  assert.deepEqual(args.slice(-3), [
    '--stamp-build',
    '--var',
    `PLATFORM_BUILD_COMMIT_HASH=${sha}`,
  ]);
  assert.deepEqual(
    JSON.parse(readFileSync(path.join(outDir, SCHEDULES), 'utf8')),
    { crons: [] }
  );
});

test('restore refuses an emitted build commit other than the publish SHA', (t) => {
  const { run, calls } = restoreWith(t, { PLATFORM_BUILD_COMMIT_HASH: other });
  assert.throws(run, /not the publish SHA/);
  assert.equal(outputArgs(calls), undefined);
});

test('Playground refuses a missing build commit', (t) => {
  const { run, calls } = restoreWith(t, { TUTURUUU_NOINDEX: '1' });
  assert.throws(run, /not the publish SHA/);
  assert.equal(outputArgs(calls), undefined);
});
