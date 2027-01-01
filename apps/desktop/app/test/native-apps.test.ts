import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  AppsRefused,
  type AppsWindow,
  createAppsCalls,
  openAppIn,
} from '../src/main/apps/calls.ts';
import { PinFile } from '../src/main/apps/pin-file.ts';
import { homeOf, isAppId, isPartId } from '../src/shared/apps/list.ts';

function setup(t: TestContext, signedIn: boolean | null) {
  const folder = mkdtempSync(join(tmpdir(), 'native-apps-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'bar.json');
  const saved = {
    since: 2,
    out: ['lumen', 'tasks', 'chat', 'notes'],
    in: ['tasks', 'lumen', 'chat', 'notes'],
  };
  writeFileSync(file, JSON.stringify(saved));
  const calls: string[] = [];
  const record = (what: string) => (app: string | null) => {
    calls.push(`${what} ${app}`);
  };
  const window: AppsWindow = {
    isSignedIn: () => signedIn,
    isHere: () => signedIn === false,
    appInFront: () => 'lumen',
    own: () => ['lumen', 'tasks'],
    kept: () => ['notes'],
    hasOwn: () => true,
    isOffline: () => false,
    workspace: () => null,
    showApps: () => calls.push('apps'),
    showHere: record('here'),
    openWeb: record('web'),
    openShop: record('shop'),
    askToSignIn: record('ask'),
    signIn: record('sign'),
  };
  const pins = new PinFile(file, () => calls.push('write'));
  const read = () => readFileSync(file, 'utf8');
  return {
    window,
    calls,
    read,
    saved,
    file,
    call: createAppsCalls(window, pins),
  };
}

test('old shortcuts require a local page and known session', (t) => {
  assert.ok(isAppId('lumen'));
  assert.ok(isPartId('research'));
  assert.ok(isPartId('mira'));
  assert.equal(homeOf('research'), 'lumen');
  assert.equal(homeOf('mira'), 'lumen');
  assert.equal(homeOf('rewise'), 'lumen');
  for (const signedIn of [false, true, null]) {
    const { window, read, saved, call } = setup(t, signedIn);
    for (const app of ['lumen', 'research', 'mira', 'rewise'] as const) {
      if (signedIn === null)
        assert.throws(() => call('open', { app }), AppsRefused);
      assert.throws(
        () => openAppIn({ ...window, own: () => [] }, app),
        AppsRefused
      );
      assert.throws(() => call('signIn', { app }), AppsRefused);
    }
    assert.throws(
      () => call('pin', { app: 'research', on: true }),
      AppsRefused
    );
    assert.equal(read(), JSON.stringify(saved));
  }
});

test('both pins survive a restart, moving or removing one leaves the other alone', (t) => {
  for (const signedIn of [false, true]) {
    const { file, call, window } = setup(t, signedIn);
    const side = signedIn ? 'in' : 'out';
    for (const app of ['chat', 'lumen']) call('pin', { app, on: true });
    call('move', { app: 'chat', place: 0 });
    const loaded = new PinFile(file);
    assert.deepEqual(loaded.list(side), [
      'chat',
      ...(signedIn ? ['tasks', 'lumen'] : ['lumen', 'tasks']),
      'notes',
    ]);
    const next = createAppsCalls(window, loaded);
    next('pin', { app: 'lumen', on: false });
    assert.deepEqual(new PinFile(file).list(side), ['chat', 'tasks', 'notes']);
    next('pin', { app: 'lumen', on: true });
    next('pin', { app: 'chat', on: false });
    assert.deepEqual(new PinFile(file).list(side), ['tasks', 'notes', 'lumen']);
  }
});

test('native Chat, team Chat and sign-in remain distinct', (t) => {
  const { call, calls } = setup(t, false);
  call('openHere', { app: 'lumen' });
  call('open', { app: 'chat' });
  call('signIn', { app: 'chat' });
  call('signIn', { app: null });
  assert.deepEqual(calls, [
    'here lumen',
    'ask chat',
    'sign https://tuturuuu.com/chat/personal?source=sidebar-apps',
    'sign null',
  ]);
});

test('legacy native shortcuts open local chat once without rewriting the file', (t) => {
  for (const account of [true, false]) {
    const { file, read, window, calls } = setup(t, account);
    const ids = ['research', 'lumen', 'chat', 'research', 'tasks'];
    const saved = JSON.stringify({ since: 2, in: ids, out: ids });
    writeFileSync(file, saved);
    const pins = new PinFile(file);
    const call = createAppsCalls(window, pins);
    assert.deepEqual(
      call('state', {})?.pins,
      account ? ['lumen', 'chat', 'tasks'] : ['lumen', 'tasks']
    );
    call('open', { app: 'research' });
    call('open', { app: 'lumen' });
    call('open', { app: 'mira' });
    assert.deepEqual(calls, ['here lumen', 'here lumen', 'here lumen']);
    assert.equal(read(), saved);
    if (account) {
      call('move', { app: 'lumen', place: 1 });
      assert.deepEqual(call('state', {})?.pins, ['chat', 'lumen', 'tasks']);
      call('pin', { app: 'lumen', on: false });
      assert.deepEqual(call('state', {})?.pins, ['chat', 'tasks']);
    }
  }
});

test('a hidden Git pin takes no room and survives visible reordering', (t) => {
  for (const signedIn of [true, false]) {
    const { file, window, calls } = setup(t, signedIn);
    const ids = ['git', 'tasks', 'lumen', 'notes'];
    writeFileSync(file, JSON.stringify({ since: 3, out: ids, in: ids }));
    const call = createAppsCalls(window, new PinFile(file));
    assert.deepEqual(call('state', {})?.pins, ids.slice(1));
    call('open', { app: 'git' });
    assert.deepEqual(calls, ['apps']);
    call('move', { app: 'notes', place: 0 });
    assert.deepEqual(new PinFile(file).list(signedIn ? 'in' : 'out'), [
      'git',
      'notes',
      'tasks',
      'lumen',
    ]);
  }
});
