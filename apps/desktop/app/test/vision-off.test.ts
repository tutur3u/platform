import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  AppsRefused,
  type AppsWindow,
  createAppsCalls,
  openAppIn,
} from '../src/main/apps/calls.ts';
import { PinFile } from '../src/main/apps/pin-file.ts';
import { localDestination } from '../src/main/deep-link.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import {
  isAvailable,
  isHidden,
} from '../src/shared/apps/native-availability.ts';
import { ONLY_IN_DEV } from '../src/shared/apps/only-in-dev.ts';
import { findApps, findTiles } from '../src/shared/apps/search.ts';
import { tileInfo } from '../src/shared/apps/tile-info.ts';
import { CHANGES } from '../src/shared/news/changes.ts';
import { type Channel, isIn } from '../src/shared/news/entries.ts';
import { VISION_CALLS } from '../src/shared/vision/calls.ts';
import { app } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { visionHere } = await import('../src/main/vision/start.ts');

// Once every version may have Vision Board, its line in `ONLY_IN_DEV` goes, and
// this file with it. The tests read the source, which is not Tuturuuu (Dev).
const OTHERS: Channel[] = ['stable', 'nightly', 'canary'];

test('Vision Board is in Tuturuuu (Dev) alone', () => {
  assert.ok(ONLY_IN_DEV.includes('vision'));
  assert.equal(isHidden('vision', 'dev'), false);
  for (const channel of OTHERS) {
    assert.equal(isHidden('vision', channel), true, channel);
    // The rule is about this app alone.
    for (const other of ['habits', 'notes', 'tasks', 'chat'])
      assert.equal(isHidden(other, channel), false, `${other} ${channel}`);
    const news = CHANGES.filter((change) => isIn(channel, change));
    assert.ok(!news.some(({ about }) => about === 'vision'), channel);
  }
});

test('switched off, no tile, search result or link leads to it', () => {
  assert.equal(isAvailable('vision'), false);
  for (const here of [true, false])
    assert.equal(tileInfo('vision', here), null);
  for (const [language, typed] of [
    ['en', 'Vision Board'],
    ['vi', 'Bảng ước mơ'],
    ['en', ''],
    ['vi', ''],
  ] as const) {
    assert.ok(!findApps(typed, language).includes('vision'), typed);
    const tiles = findTiles(typed, language);
    assert.ok(!tiles.some((tile) => tile.app === 'vision'), typed);
  }
  for (const path of ['/vision', '/vi/vision', '/vision/1'])
    assert.equal(localDestination(`https://tuturuuu.com${path}`), 'apps');
});

test('switched off, a page can neither open nor pin it', () => {
  const did: string[] = [];
  const note = (what: string) => (value?: unknown) => {
    did.push(`${what} ${value}`);
  };
  for (const signedIn of [true, false]) {
    const window: AppsWindow = {
      isSignedIn: () => signedIn,
      isHere: () => !signedIn,
      appInFront: () => null,
      hasOwn: () => true,
      // Even if its page were there. Habits shows that a page here opens.
      own: () => ['habits', 'vision'],
      kept: () => ['notes'],
      isOffline: () => false,
      workspace: () => 'w1',
      showApps: note('apps'),
      showHere: note('here'),
      openWeb: note('web'),
      openShop: note('shop'),
      askToSignIn: note('ask'),
      signIn: note('sign-in'),
    };
    const pins = new PinFile('/no/such/folder/bar.json');
    const call = createAppsCalls(window, pins);
    const vision = { app: 'vision' };
    assert.throws(() => call('openHere', vision), AppsRefused);
    assert.throws(() => call('signIn', vision), AppsRefused);
    assert.throws(() => call('pin', { ...vision, on: true }), AppsRefused);
    assert.throws(() => call('move', { ...vision, place: 0 }), AppsRefused);
    assert.deepEqual(call('state', {})?.own, ['habits']);
    assert.deepEqual(did, []);
    call('openHere', { app: 'habits' });
    assert.deepEqual(did.splice(0), ['here habits']);
    // As in a real build, where its page is not in the list.
    const without = { ...window, own: () => ['habits'] as const };
    assert.throws(() => openAppIn(without, 'vision'), AppsRefused);
    openAppIn(without, 'habits');
    assert.deepEqual(did.splice(0), ['here habits']);
  }
});

test('switched off, the app answers none of its calls and makes no file', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'vision-off-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  Object.assign(app, { getPath: () => folder });
  const never = () => {
    throw new Error('Nobody may ask for this');
  };
  const rules = {
    refused: never,
    places: never,
    guard: never,
    get keychain(): never {
      return never();
    },
  };
  const tables = visionHere(rules);
  assert.deepEqual(tables, []);
  const call = createOwnCalls(tables, () => true);
  const page = { isCurrent: () => true } as never;
  const asking = { wasClicked: () => true, page };
  assert.ok(VISION_CALLS.length > 0);
  const refused = { ok: false, why: 'failed' };
  for (const name of VISION_CALLS)
    assert.deepEqual(await call(name, {}, asking), refused, name);
  assert.equal(existsSync(join(folder, 'Vision Board')), false);
});
