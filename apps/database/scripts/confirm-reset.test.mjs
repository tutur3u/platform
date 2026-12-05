import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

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
    'fixture-project\n'
  );
  fs.copyFileSync(
    new URL('./confirm-reset.js', import.meta.url),
    path.join(root, 'scripts/confirm-reset.js')
  );
  for (const step of [
    'delete-storage-buckets',
    'run-supabase',
    'project-names',
  ]) {
    fs.writeFileSync(
      path.join(root, 'scripts', `${step}.js`),
      `import { appendFileSync } from 'node:fs';
appendFileSync('calls.log', '${step}\\n');
`
    );
  }
  fs.writeFileSync(
    path.join(root, 'terminal.cjs'),
    'process.stdin.isTTY = true; process.stdout.isTTY = true;\n'
  );
  return root;
}

for (const { title, input, emulateTerminal } of [
  { title: 'closed stdin', input: '' },
  { title: 'a piped yes', input: 'yes\n' },
  { title: 'terminal EOF', input: '', emulateTerminal: true },
]) {
  test(`hosted reset stops before bucket deletion on ${title}`, (t) => {
    const cwd = fixture(t);
    const result = spawnSync(resetCommand, {
      cwd,
      shell: true,
      input,
      encoding: 'utf8',
      timeout: 10_000,
      env: {
        ...process.env,
        PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}`,
        NODE_OPTIONS: emulateTerminal ? '--require ./terminal.cjs' : '',
      },
    });
    assert.ifError(result.error);
    const calls = path.join(cwd, 'calls.log');
    assert.equal(
      fs.existsSync(calls),
      false,
      fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : ''
    );
    assert.equal(result.status, 1, result.stdout + result.stderr);
  });
}
