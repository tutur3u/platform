import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { permitsVal, valHere } from '../src/main/val/edition.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const product = 'Tuturuuu (Canary)';
const id = 'com.tuturuuu.desktop.canary';
const data = 'Tuturuuu Canary';
// The staging script rewrites literal Nightly identities throughout the tests.
const edition = 'Nightly';
const nightly = [
  `Tuturuuu (${edition})`,
  `com.tuturuuu.desktop.${edition.toLowerCase()}`,
  `Tuturuuu ${edition}`,
] as const;

test('only the packaged macOS shared Canary permits Val', () => {
  assert.equal(permitsVal('canary', product, 'darwin', true, id, data), true);
  for (const [otherName, otherId, otherData] of [
    [
      'Tuturuuu (Trial copy)',
      'com.tuturuuu.desktop.canary.trial',
      'Tuturuuu Canary Trial',
    ],
    nightly,
    ['Tuturuuu', 'com.tuturuuu.desktop', 'Tuturuuu Desktop'],
  ] as const) {
    assert.equal(
      permitsVal('canary', otherName, 'darwin', true, id, data),
      false
    );
    assert.equal(
      permitsVal('canary', product, 'darwin', true, otherId, data),
      false
    );
    assert.equal(
      permitsVal('canary', product, 'darwin', true, id, otherData),
      false
    );
  }
  assert.equal(
    permitsVal('nightly', nightly[0], 'darwin', true, nightly[1], nightly[2]),
    false
  );
  assert.equal(
    permitsVal(
      'stable',
      'Tuturuuu',
      'darwin',
      true,
      'com.tuturuuu.desktop',
      'Tuturuuu Desktop'
    ),
    false
  );
  for (const channel of ['nightly', 'stable', 'dev', 'team', '']) {
    assert.equal(permitsVal(channel, product, 'darwin', true, id, data), false);
  }
  for (const platform of ['linux', 'win32', 'freebsd', '']) {
    assert.equal(
      permitsVal('canary', product, platform, true, id, data),
      false
    );
  }
  assert.equal(permitsVal('canary', product, 'darwin', false, id, data), false);
});

test('edition gate has no runtime environment switch and stays off from source', () => {
  const source = readFileSync(join(root, 'src/main/val/edition.ts'), 'utf8');
  assert.doesNotMatch(source, /process\.(?:env|argv)/);
  assert.equal(valHere(), false);
});

test('app code leaves crash collection, uploads and memory dumps off', () => {
  const dumpApi =
    /\b(?:crashReporter|crashDumps|crashpad|breakpad|minidump|sentry|requestGlobalDump|dumpWithoutCrashing|\w*HeapSnapshot|enable-crash-reporter|enable-crashpad|process\.report)\b/i;
  for (const folder of ['src', 'pages/src', 'engine']) {
    const base = join(root, folder);
    const paths = readdirSync(base, { recursive: true, encoding: 'utf8' });
    for (const path of paths) {
      if (!/\.[cm]?[jt]sx?$/.test(path)) continue;
      assert.doesNotMatch(
        readFileSync(join(base, path), 'utf8'),
        dumpApi,
        path
      );
    }
  }
});
