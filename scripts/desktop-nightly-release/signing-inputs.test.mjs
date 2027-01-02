import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { signingInputs } from './signing-inputs.mjs';

const root = new URL('../../', import.meta.url);
const workflow = readFileSync(
  new URL('.github/workflows/desktop-preview-release.yaml', root),
  'utf8'
);

test('the signing workflow derives its shell, transitive modules and entitlements', () => {
  const paths = signingInputs(workflow);
  for (const suffix of [
    'node.sh',
    'ci-transport.mjs',
    'audit-bundle.mjs',
    'isolated-engine.mjs',
    'codesign-diagnostic.mjs',
    'entitlements.mac.plist',
    'entitlements.engine.plist',
    'developer-id-entitlements.py',
  ])
    assert.ok(
      paths.some((path) => path.endsWith('/' + suffix)),
      suffix
    );
  assert.throws(
    () =>
      signingInputs(workflow, (path) => {
        if (path.endsWith('/audit-bundle.mjs'))
          throw new Error('missing signing file');
        return readFileSync(new URL(path, root), 'utf8');
      }),
    /missing signing file/u
  );
});

test('the large licence notice is compared by its Git blob ID', async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const { worktreeBlob } = await import('./approval.mjs');
  const path = 'scripts/desktop-stable/lumen-notices.json';
  assert.ok(readFileSync(new URL(path, root)).length > 1_000_000);
  const gitBlob = execFileSync(
    'git',
    ['hash-object', fileURLToPath(new URL(path, root))],
    {
      encoding: 'utf8',
    }
  ).trim();
  assert.equal(worktreeBlob(path), gitBlob);
});
