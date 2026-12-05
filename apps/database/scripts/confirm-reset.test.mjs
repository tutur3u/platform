import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const CURRENT = 'a'.repeat(20);
const DIFFERENT = 'b'.repeat(20);
const ANSWER = CURRENT + '\n';
const resetCommand = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')
).scripts['sbr:reset'];

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hosted-reset-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.mkdirSync(path.join(root, 'supabase/.temp'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(
    path.join(root, 'supabase/.temp/project-ref'),
    CURRENT + '\n'
  );
  for (const script of [
    'confirm-reset.js',
    'hosted-write-fence.js',
    'delete-storage-buckets.js',
  ]) {
    fs.copyFileSync(
      new URL('./' + script, import.meta.url),
      path.join(root, 'scripts', script)
    );
  }
  fs.writeFileSync(
    path.join(root, 'scripts/project-names.js'),
    "import { appendFileSync } from 'node:fs';\nappendFileSync('calls.log','project-names\\n');\n"
  );
  fs.writeFileSync(
    path.join(root, 'scripts/run-supabase.js'),
    [
      "import { appendFileSync, writeFileSync } from 'node:fs';",
      'export const workspaceDir = process.cwd();',
      'function relink(stage) {',
      "  if (process.env.FIXTURE_RELINK === stage) writeFileSync('supabase/.temp/project-ref', 'b'.repeat(20));",
      '}',
      'export async function ensureSupabaseBinary() {',
      "  appendFileSync('calls.log', 'locate-cli\\n');",
      "  relink('after-confirm');",
      "  return 'fixture-supabase';",
      '}',
      'export async function runCommand(command, args) {',
      "  const storage = args[0].endsWith('/delete-storage-buckets.js');",
      "  const label = storage ? 'delete-storage-buckets ' + args.slice(1).join(' ') : command + ' ' + args.join(' ');",
      "  appendFileSync('calls.log', label + '\\n');",
      "  if (storage) relink('after-storage');",
      '  return { code: storage && process.env.FIXTURE_STORAGE_FAILURE ? 3 : 0 };',
      '}',
    ].join('\n')
  );
  fs.writeFileSync(
    path.join(root, 'terminal.cjs'),
    'process.stdin.isTTY = process.stdout.isTTY = process.stderr.isTTY = true;\n'
  );
  return root;
}

function runReset(cwd, { input = '', terminal = false, env = {} } = {}) {
  return spawnSync(resetCommand, {
    cwd,
    shell: true,
    input,
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      PATH:
        path.dirname(process.execPath) +
        path.delimiter +
        (process.env.PATH ?? ''),
      NODE_OPTIONS: terminal ? '--require ./terminal.cjs' : '',
      ...env,
    },
  });
}

function calls(cwd) {
  const log = path.join(cwd, 'calls.log');
  return fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
}

for (const [name, input, terminal] of [
  ['closed stdin', '', false],
  ['piped confirmation', ANSWER, false],
  ['terminal EOF', '', true],
  ['a different project reference', DIFFERENT + '\n', true],
]) {
  test('remote reset refuses ' + name + ' before any mutation', (t) => {
    const cwd = fixture(t);
    const result = runReset(cwd, { input, terminal });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(calls(cwd), '');
    assert.match(result.stderr, /a human must run it at a real terminal/i);
  });
}

test('confirmation binds both destructive stages to the displayed ref', (t) => {
  const cwd = fixture(t);
  const result = runReset(cwd, { input: ANSWER, terminal: true });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, new RegExp(CURRENT));
  assert.equal(
    calls(cwd),
    [
      'locate-cli',
      'delete-storage-buckets --project-ref ' + CURRENT,
      'fixture-supabase db reset --remote=' + CURRENT,
      'project-names',
      '',
    ].join('\n')
  );
});

test('a changed link after confirmation stops before bucket deletion', (t) => {
  const cwd = fixture(t);
  const result = runReset(cwd, {
    input: ANSWER,
    terminal: true,
    env: { FIXTURE_RELINK: 'after-confirm' },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /linked project changed after confirmation/);
  assert.equal(calls(cwd), 'locate-cli\n');
});

test('a changed link after storage cleanup stops before the reset', (t) => {
  const cwd = fixture(t);
  const result = runReset(cwd, {
    input: ANSWER,
    terminal: true,
    env: { FIXTURE_RELINK: 'after-storage' },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /linked project changed after confirmation/);
  assert.equal(
    calls(cwd),
    'locate-cli\ndelete-storage-buckets --project-ref ' + CURRENT + '\n'
  );
});

test('bucket cleanup failure stops the hosted reset sequence', (t) => {
  const cwd = fixture(t);
  const result = runReset(cwd, {
    input: ANSWER,
    terminal: true,
    env: { FIXTURE_STORAGE_FAILURE: '1' },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 3, result.stderr);
  assert.equal(
    calls(cwd),
    'locate-cli\ndelete-storage-buckets --project-ref ' + CURRENT + '\n'
  );
});
