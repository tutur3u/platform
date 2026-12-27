import assert from 'node:assert/strict';
import test from 'node:test';
import type { AppsWindow } from '../src/main/apps/calls.ts';
import { PinFile } from '../src/main/apps/pin-file.ts';
import { appsTable } from '../src/main/apps/table.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { lookTable } from '../src/main/theme/table.ts';
import {
  LOOK_AFTER_A_CLICK,
  type LookCall,
} from '../src/shared/theme/calls.ts';

const page = { project: null, isCurrent: () => true };
const clicked = { wasClicked: () => true, page };
const notClicked = { wasClicked: () => false, page };
const failed = { ok: false, why: 'failed' };

test('the Appearance page reaches the look, and files only after a click', async () => {
  const asked: unknown[][] = [];
  const table = lookTable({
    async call(name, value) {
      asked.push([name, value]);
      if (name === 'theme') throw new Error('/Users/anna/look.json');
      return 'fine';
    },
    onChange: () => () => {},
  });
  const calls = createOwnCalls([table], () => true);
  const names: LookCall[] = ['import', 'export'];
  assert.deepEqual([...LOOK_AFTER_A_CLICK].sort(), names.sort());
  for (const name of names)
    assert.deepEqual(await calls(`look.${name}`, {}, notClicked), failed);
  assert.deepEqual(asked, []);
  assert.deepEqual(await calls('look.state', {}, notClicked), {
    ok: true,
    value: 'fine',
  });
  assert.deepEqual(await calls('look.import', {}, clicked), {
    ok: true,
    value: 'fine',
  });
  assert.deepEqual(asked, [
    ['state', {}],
    ['import', {}],
  ]);
  // What went wrong stays in the app.
  assert.deepEqual(await calls('look.theme', {}, clicked), failed);
  assert.deepEqual(await calls('look.other', {}, clicked), failed);
});

test('one click opens one own page, and none without a click', async () => {
  const went: string[] = [];
  const window = {
    isSignedIn: () => true,
    own: () => ['tools'],
    showHere: (app: string) => went.push(app),
  } as unknown as AppsWindow;
  const pins = new PinFile('/no/such/folder/bar.json');
  const calls = createOwnCalls([appsTable(() => window, pins)], () => true);
  const open = (asking: typeof clicked, app = 'tools') =>
    calls('apps.openHere', { app }, asking);
  assert.deepEqual(await open(notClicked), failed);
  assert.deepEqual(went, []);
  let clicks = 1;
  const once = { wasClicked: () => clicks-- > 0, page };
  const fine = { ok: true, value: null };
  assert.deepEqual(await Promise.all([open(once), open(once)]), [fine, failed]);
  assert.deepEqual(went, ['tools']);
  assert.deepEqual(await open(clicked, 'chat'), failed);
  assert.deepEqual(went, ['tools']);
});

test('one click opens one shop, and none without a click', async () => {
  const went: string[] = [];
  const window = {
    isSignedIn: () => true,
    isOffline: () => false,
    openShop: (address: string) => went.push(address),
  } as unknown as AppsWindow;
  const pins = new PinFile('/no/such/folder/bar.json');
  const calls = createOwnCalls([appsTable(() => window, pins)], () => true);
  const open = (asking: typeof clicked) =>
    calls('apps.openShop', { shop: 'demo' }, asking);
  assert.deepEqual(await open(notClicked), failed);
  assert.deepEqual(went, []);
  let clicks = 1;
  const once = { wasClicked: () => clicks-- > 0, page };
  const fine = { ok: true, value: null };
  assert.deepEqual(await Promise.all([open(once), open(once)]), [fine, failed]);
  assert.deepEqual(went, ['https://tuturuuu.com/storefront/demo']);
});

test('a script cannot write the pins again and again', async () => {
  const isNot = { isSignedIn: () => false, isHere: () => true };
  const window = isNot as unknown as AppsWindow;
  // Never written: its folder does not exist.
  const pins = new PinFile('/no/such/folder/bar.json');
  const calls = createOwnCalls([appsTable(() => window, pins)], () => true);
  let done = 0;
  const start = Date.now();
  for (let turn = 0; turn < 60; turn += 1) {
    const on = turn % 2 === 0;
    const answer = await calls('apps.pin', { app: 'chat', on }, notClicked);
    if (answer.ok) done += 1;
  }
  assert.ok(Date.now() - start < 1_000, 'too slow to say anything');
  assert.equal(done, 40);
});
