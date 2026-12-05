import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  BUILD_OUTPUT_IGNORES,
  scratchRepository,
} from './tracked-source-files.fixture.mjs';
import { trackedFiles } from './tracked-source-files.mjs';

const SOURCE = 'export const reader = 1;\n';

test('lists tracked regular files and skips build output, untracked work and symlinks', (t) => {
  const { root, git, write } = scratchRepository(t);
  write('.gitignore', BUILD_OUTPUT_IGNORES);
  write('apps/web/src/reader.ts', SOURCE);
  write('apps/web/src/gone.ts', SOURCE);
  write('apps/web/dist/tracked-output.js', SOURCE);
  write('packages/db/migrations/0001_reader.sql', SOURCE);
  symlinkSync('../../apps/web/src', path.join(root, 'packages/db/linked.ts'));
  git('add', '.');
  git('add', '-f', 'apps/web/dist/tracked-output.js');
  rmSync(path.join(root, 'apps/web/src/gone.ts'));
  write('apps/web/.open-next/server/reader.js', SOURCE);
  write('apps/web/.vinext/reader.js', SOURCE);
  write('apps/web/.cloudflare/reader.js', SOURCE);
  write('apps/web/build/reader.js', SOURCE);
  write('apps/web/out/reader.js', SOURCE);
  write('apps/web/src/untracked.ts', SOURCE);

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
  const { root, git, write } = scratchRepository(t);
  write('apps/web/a.ts', SOURCE);
  write('apps/webhooks/b.ts', SOURCE);
  write('scripts/c.mjs', SOURCE);
  git('add', '.');

  assert.deepEqual(trackedFiles(root, ['apps/web']), ['apps/web/a.ts']);
  assert.deepEqual(trackedFiles(root, ['scripts', 'apps/web']), [
    'apps/web/a.ts',
    'scripts/c.mjs',
  ]);
});

test('skips files under a tracked directory replaced by a symlink', (t) => {
  const { root, git, write } = scratchRepository(t);
  write('apps/web/src/lib/reader.ts', SOURCE);
  write('apps/web/src/keep.ts', SOURCE);
  git('add', '.');
  // An untracked directory holding a file at the same relative path.
  write('elsewhere/lib/reader.ts', 'untracked target\n');
  rmSync(path.join(root, 'apps/web/src/lib'), { recursive: true });
  symlinkSync('../../../elsewhere/lib', path.join(root, 'apps/web/src/lib'));

  assert.deepEqual(trackedFiles(root, ['apps']), ['apps/web/src/keep.ts']);
});

test('skips files under a tracked directory replaced by a regular file', (t) => {
  const { root, git, write } = scratchRepository(t);
  write('apps/web/src/lib/reader.ts', SOURCE);
  write('apps/web/src/lib/nested/deep.ts', SOURCE);
  write('apps/web/src/keep.ts', SOURCE);
  git('add', '.');
  rmSync(path.join(root, 'apps/web/src/lib'), { recursive: true });
  write('apps/web/src/lib', 'now a regular file\n');

  assert.deepEqual(trackedFiles(root, ['apps']), ['apps/web/src/keep.ts']);
});

test('skips files under a symlinked top-level directory', (t) => {
  const { root, git, write } = scratchRepository(t);
  write('apps/web/reader.ts', SOURCE);
  git('add', '.');
  mkdirSync(path.join(root, 'outside/web'), { recursive: true });
  write('outside/web/reader.ts', 'untracked target\n');
  rmSync(path.join(root, 'apps'), { recursive: true });
  symlinkSync('outside', path.join(root, 'apps'));

  assert.deepEqual(trackedFiles(root, ['apps']), []);
});
