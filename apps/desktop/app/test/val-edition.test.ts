import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { valEdition, valHere } from '../src/main/val/edition.ts';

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

const dev = [
  'Tuturuuu (Dev)',
  'com.tuturuuu.desktop.dev',
  'Tuturuuu Dev',
] as const;

test('only the packaged macOS Canary and Dev have Val, each with its own names', () => {
  const editions = { canary: [product, id, data], dev } as const;
  const others = [
    [
      'Tuturuuu (Trial copy)',
      'com.tuturuuu.desktop.canary.trial',
      'Tuturuuu Canary Trial',
    ],
    ['Tuturuuu (Local Dev)', 'com.tuturuuu.desktop.localdev', 'Tuturuuu Local'],
    nightly,
    ['Tuturuuu', 'com.tuturuuu.desktop', 'Tuturuuu Desktop'],
  ] as const;
  for (const channel of ['canary', 'dev'] as const) {
    const [name, bundle, folder] = editions[channel];
    const ask = (
      own: readonly [string, string, string],
      platform = 'darwin',
      packaged = true,
      from: string = channel
    ) => valEdition(from, own[0], platform, packaged, own[1], own[2]);
    const own = [name, bundle, folder] as const;
    assert.equal(ask(own), channel);
    const strangers = [
      ...others,
      editions[channel === 'dev' ? 'canary' : 'dev'],
    ];
    for (const [otherName, otherId, otherData] of strangers) {
      assert.equal(ask([otherName, otherId, otherData]), null);
      assert.equal(ask([otherName, bundle, folder]), null);
      assert.equal(ask([name, otherId, folder]), null);
      assert.equal(ask([name, bundle, otherData]), null);
    }
    for (const from of ['nightly', 'stable', 'team', '', 'constructor'])
      assert.equal(ask(own, 'darwin', true, from), null);
    for (const platform of ['linux', 'win32', 'freebsd', ''])
      assert.equal(ask(own, platform), null);
    assert.equal(ask(own, 'darwin', false), null);
  }
  assert.equal(
    valEdition('nightly', nightly[0], 'darwin', true, nightly[1], nightly[2]),
    null
  );
  assert.equal(
    valEdition(
      'stable',
      'Tuturuuu',
      'darwin',
      true,
      'com.tuturuuu.desktop',
      'Tuturuuu Desktop'
    ),
    null
  );
});

test('edition gate has no runtime environment switch and stays off from source', () => {
  const source = readFileSync(join(root, 'src/main/val/edition.ts'), 'utf8');
  assert.doesNotMatch(source, /process\.(?:env|argv)/);
  assert.equal(valHere(), null);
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
