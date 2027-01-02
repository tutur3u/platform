import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { engine as pin } from './ci-pin.mjs';
import { makeCanary } from './make.mjs';
import { APPS, CANARY, TRIAL } from './rule.mjs';

const root = join(import.meta.dirname, '../..');
const APP = 'apps/desktop/app';
const NAMES = [
  ...['LUMEN_MICROPHONE', 'LUMEN_STARTS_ALONG', 'LUMEN_WINDOW'],
  ...['LUMEN_OFFLINE', 'TEAM_HERE', 'AI_KEYS_HERE'],
];

/** What the switches are in a source, and whether macOS's question is ours. */
function switchesOf(folder) {
  const read = (path) => readFileSync(join(folder, APP, path), 'utf8');
  const config =
    read('src/main/config.ts') +
    read('src/shared/team/screens.ts') +
    read('src/main/key-window/key-apps.ts');
  const is = (name) =>
    config.match(
      new RegExp(`^export const ${name}: boolean = (\\w+);$`, 'mu')
    )?.[1];
  const { mac } = JSON.parse(read('packaging/electron-builder.json'));
  const says = mac.extendInfo.NSMicrophoneUsageDescription.includes('Lumen');
  return [...NAMES.map(is), says];
}

test('only the shared Developer ID configuration can be built', async () => {
  const input = { id: CANARY, folder: tmpdir(), certificate: 'developer-id' };
  const expected = /Only the shared Developer ID build/;
  await assert.rejects(makeCanary({ ...input, browser: true }), expected);
  await assert.rejects(
    makeCanary({ ...input, certificate: 'A'.repeat(40) }),
    expected
  );
  assert.match(
    readFileSync(join(root, APP, 'src/main/config.ts'), 'utf8'),
    /export const BROWSER_SIGN_IN_READY: boolean = false;/
  );
});

test('only Canary has the new window and no app saves AI keys, has the team tools, starts Lumen along, keeps its engine offline or gives it the microphone', async (t) => {
  assert.deepEqual(switchesOf(root), [
    ...['false', 'false', 'false', 'false', 'false', 'false'],
    false,
  ]);
  // An app that is made here one day needs a line of its own below.
  assert.deepEqual(Object.keys(APPS), [CANARY, TRIAL]);
  const engine = 'not a real engine';
  for (const [id, expected] of [
    [CANARY, ['false', 'false', 'true', 'false', 'false', 'false', false]],
    [TRIAL, ['false', 'false', 'false', 'false', 'false', 'false', false]],
  ]) {
    const folder = mkdtempSync(join(tmpdir(), 'switches-test-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    for (const path of [APP, 'scripts/desktop-nightly'])
      cpSync(join(root, path), join(folder, path), {
        recursive: true,
        filter: (from) => !['node_modules', 'dist'].includes(basename(from)),
      });
    writeFileSync(join(folder, 'engine'), engine);
    const made = makeCanary({
      id,
      folder,
      engine: join(folder, 'engine'),
      sha256: createHash('sha256').update(engine).digest('hex'),
      certificate: 'developer-id',
      lumenFormat: '1',
      commit: 'b'.repeat(40),
    });
    // A trial may stop at a text that has changed. It has no switch then either.
    await (id === CANARY ? made : made.catch(() => {}));
    assert.deepEqual(switchesOf(folder), expected, id);
    const config = readFileSync(
      join(folder, APP, 'src/main/config.ts'),
      'utf8'
    );
    assert.ok(
      config.includes(`export const BROWSER_SIGN_IN_READY: boolean = false;`)
    );
    const preload = readFileSync(
      join(folder, APP, 'src/preload/preload.cts'),
      'utf8'
    );
    assert.ok(preload.includes(`browserOAuth: false`));
    if (id === CANARY)
      assert.ok(config.includes(`PROTOCOL_SCHEME = '${CANARY}'`));
  }
});

test('the distribution copy binds the engine without shipping its bytes', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'distribution-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  for (const path of [APP, 'scripts/desktop-nightly']) {
    cpSync(join(root, path), join(folder, path), {
      recursive: true,
      filter: (from) => !['node_modules', 'dist'].includes(basename(from)),
    });
  }
  const input = {
    ...pin,
    id: CANARY,
    folder,
    engine: null,
    source: 'c'.repeat(40),
    certificate: 'developer-id',
  };
  for (const bad of [{ size: 1 }, { sha256: '0'.repeat(64) }, { id: TRIAL }]) {
    await assert.rejects(makeCanary({ ...input, ...bad }), /pinned engine/);
  }
  await makeCanary(input);
  assert.equal(existsSync(join(folder, APP, 'engine/lumen')), false);
  const info = JSON.parse(
    readFileSync(join(folder, APP, 'packaging/engine.json'), 'utf8')
  );
  assert.equal(info.sha256['lumen-darwin-arm64'], pin.sha256);
  assert.equal(info.commit, pin.commit);
  assert.equal(Object.hasOwn(info, 'version'), false);
  const launch = readFileSync(
    join(folder, APP, 'src/main/engine/verified-launch.ts'),
    'utf8'
  );
  assert.match(launch, /spawn\(first, \[\.\.\.before, program, \.\.\.how\]/u);
  assert.ok(launch.includes('!IS_TRIAL && !options.offline'));
});
