import assert from 'node:assert/strict';
import test from 'node:test';
import type { AppsWindow } from '../src/main/apps/calls.ts';
import { PinFile } from '../src/main/apps/pin-file.ts';
import { appsTable } from '../src/main/apps/table.ts';
import { mayAsk } from '../src/main/pages/apart.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import {
  APART_APPS,
  type Named,
  SHARED_APPS,
} from '../src/shared/apps/apart.ts';
import { APP_IDS, PART_IDS } from '../src/shared/apps/list.ts';

const NAME = 'apps.signIn';
const PLAIN = { app: null };
const failed = { ok: false, why: 'failed' };
const done = { ok: true, value: null };

/** The page Notifications, as `view.ts` asks for it, in an invented window. */
function start() {
  const now = {
    isSignedIn: false as boolean | null,
    isOffline: false,
    isLocked: false,
    clicked: true,
  };
  const begun: (string | null)[] = [];
  const never = () => assert.fail('It does something else');
  const window: AppsWindow = {
    isSignedIn: () => now.isSignedIn,
    isHere: () => now.isSignedIn === false,
    isOffline: () => now.isOffline,
    appInFront: () => null,
    hasOwn: () => true,
    own: () => [],
    kept: () => [],
    workspace: () => null,
    showApps: never,
    showHere: never,
    openWeb: never,
    openShop: never,
    askToSignIn: never,
    signIn: (address) => void begun.push(address),
  };
  // Never written: its folder does not exist.
  const pins = new PinFile('/no/such/folder/bar.json');
  const calls = createOwnCalls(
    [appsTable(() => window, pins)],
    () => !now.isLocked
  );
  const ask = async (value: unknown) =>
    mayAsk('apps', 'notifications', NAME, value)
      ? calls(NAME, value, {
          wasClicked: () => now.clicked,
          page: { project: null, isCurrent: () => true },
        })
      : failed;
  return { ask, begun, now };
}

test('Notifications begins the usual sign-in after a click, with no address', async () => {
  const { ask, begun } = start();
  assert.deepEqual(await ask(PLAIN), done);
  assert.deepEqual(begun, [null]);
});

test('without a click no sign-in begins', async () => {
  const { ask, begun, now } = start();
  now.clicked = false;
  assert.deepEqual(await ask(PLAIN), failed);
  assert.deepEqual(begun, []);
});

test('no sign-in begins while somebody is signed in or nobody can say', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { ask, begun, now } = start();
  for (const isSignedIn of [true, null]) {
    now.isSignedIn = isSignedIn;
    assert.deepEqual(await ask(PLAIN), failed, String(isSignedIn));
  }
  now.isSignedIn = false;
  now.isOffline = true;
  assert.deepEqual(await ask(PLAIN), failed, 'offline');
  now.isOffline = false;
  now.isLocked = true;
  assert.deepEqual(await ask(PLAIN), failed, 'locked');
  assert.deepEqual(begun, []);
});

test('Notifications gives nothing along with the sign-in', () => {
  for (const value of [
    ...[undefined, null, '', 'chat', 0, [], [null], [PLAIN], {}],
    ...[{ app: undefined }, { app: '' }, { app: 0 }, { app: [] }],
    ...[...APP_IDS, ...PART_IDS].map((app) => ({ app })),
    { app: 'https://example.org' },
    { app: null, address: 'https://example.org' },
    { app: null, kind: 'note' },
    { address: null },
    Object.assign([], PLAIN),
  ])
    assert.equal(
      mayAsk('apps', 'notifications', NAME, value),
      false,
      JSON.stringify(value)
    );
  assert.equal(mayAsk('apps', 'notifications', NAME, PLAIN), true);
});

test('Notifications gets this one call of Apps, and no other page gains or loses it', () => {
  for (const name of [
    ...['apps.state', 'apps.open', 'apps.openHere', 'apps.openShop'],
    ...['apps.pin', 'apps.move', 'apps.team', 'apps.openTeam'],
    ...['signIn', 'apps.signin', 'apps', 'home.open', 'settings.go'],
  ])
    assert.equal(mayAsk('apps', 'notifications', name, PLAIN), false, name);

  const values = [PLAIN, { app: 'chat' }];
  const have: Named[] = ['', 'apps', ...SHARED_APPS];
  const haveNot: Named[] = [
    'home',
    'team',
    'settings',
    'search',
    ...APART_APPS,
    ...APP_IDS.filter((app) => !have.includes(app)),
  ];
  for (const value of values) {
    for (const app of have)
      assert.equal(mayAsk('apps', app, NAME, value), true, app);
    for (const app of haveNot)
      assert.equal(mayAsk('apps', app, NAME, value), false, app);
    for (const view of ['settings', 'search'] as const)
      for (const app of [view, 'notifications', 'apps'] as const)
        assert.equal(mayAsk(view, app, NAME, value), false, `${view} ${app}`);
  }
});
