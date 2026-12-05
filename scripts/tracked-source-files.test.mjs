import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { trackedFiles } from './tracked-source-files.mjs';

function repository(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'tracked-source-files-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const write = (file, source = 'select * from meet_ai_chunks;\n') => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), source);
  };
  git('init', '-q');
  return { root, git, write };
}

test('lists tracked regular files and skips build output, untracked work and symlinks', (t) => {
  const { root, git, write } = repository(t);
  write('.gitignore', '.open-next/\n.vinext/\n.cloudflare/\nbuild\nout\n');
  write('apps/web/src/reader.ts');
  write('apps/web/src/gone.ts');
  write('apps/web/dist/tracked-output.js');
  write('packages/db/migrations/0001_reader.sql');
  symlinkSync('../../apps/web/src', path.join(root, 'packages/db/linked.ts'));
  git('add', '.');
  rmSync(path.join(root, 'apps/web/src/gone.ts'));
  write('apps/web/.open-next/server/reader.js');
  write('apps/web/.vinext/reader.js');
  write('apps/web/.cloudflare/reader.js');
  write('apps/web/build/reader.js');
  write('apps/web/out/reader.js');
  write('apps/web/src/untracked.ts');

  assert.deepEqual(trackedFiles(root, ['apps/web', 'packages'], ['dist']), [
    'apps/web/src/reader.ts',
    'packages/db/migrations/0001_reader.sql',
  ]);
  assert.deepEqual(trackedFiles(root, ['apps/web']), [
    'apps/web/dist/tracked-output.js',
    'apps/web/src/reader.ts',
  ]);
});

test('lists only the requested directories', (t) => {
  const { root, git, write } = repository(t);
  write('apps/web/a.ts');
  write('apps/webhooks/b.ts');
  write('scripts/c.mjs');
  git('add', '.');

  assert.deepEqual(trackedFiles(root, ['apps/web']), ['apps/web/a.ts']);
  assert.deepEqual(trackedFiles(root, ['scripts', 'apps/web']), [
    'apps/web/a.ts',
    'scripts/c.mjs',
  ]);
});
