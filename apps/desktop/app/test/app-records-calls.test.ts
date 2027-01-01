import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PARTS } from '../src/main/app-records/apps/list.ts';
import { callsOf, recordsTable } from '../src/main/app-records/calls.ts';
import {
  AppsRefused,
  type AppsWindow,
  openAppIn,
} from '../src/main/apps/calls.ts';
import { mayAsk, recordCalls } from '../src/main/pages/apart.ts';
import { RECORD_APPS } from '../src/shared/app-records/changes.ts';
import {
  APART_APPS,
  isApartApp,
  SHARED_APPS,
} from '../src/shared/apps/apart.ts';
import { add, start, thing } from './app-records-help.ts';

const page = {} as Parameters<ReturnType<typeof recordsTable>['run']>[3];

test('a page gets answers of its app, and no text from inside', async (t) => {
  const mac = start(t);
  let isSure = false;
  const asked: unknown[] = [];
  const sure = async (app: string, count: object) => {
    asked.push([app, count]);
    return isSure;
  };
  const table = recordsTable(
    ...([mac.records, sure, async () => null, async () => false] as const),
    () => true
  );
  const ask = (name: string, value: unknown, isCurrent = () => true) =>
    table.run(name, value, isCurrent, page);
  assert.deepEqual(await ask('inventory.state', {}), {
    ok: true,
    value: { is: 'first' },
  });
  const request = crypto.randomUUID();
  const changes = [thing('Rice')];
  const first = await ask('inventory.save', { request, changes });
  assert.equal(first.ok, true);
  assert.deepEqual(await ask('inventory.save', { request, changes }), first);
  assert.deepEqual(await ask('inventory.read', { name: 'things', given: {} }), {
    ok: true,
    value: ['Rice'],
  });
  const taken = { request: crypto.randomUUID(), changes };
  assert.deepEqual(await ask('inventory.save', taken), {
    ...{ ok: false, why: 'not-allowed', field: 'name' },
  });
  const key = [add('file', { name: 'a', key: 'k' })];
  assert.deepEqual(
    await ask('drive.save', { request: crypto.randomUUID(), changes: key }),
    { ok: false, why: 'not-allowed', field: 'kind' }
  );
  const refused = { ok: false, why: 'not-allowed' };
  for (const [name, value] of [
    ['inventory.state', { app: 'drive' }],
    ['inventory.save', { request, changes, by: 'main' }],
    ['inventory.save', { request, changes, where: { is: 'mac' } }],
    ['inventory.read', { name: 'things' }],
    ['inventory.gone', {}],
    ['track.state', {}],
  ] as const)
    assert.deepEqual(await ask(name, value), refused, name);
  const locked = { request: crypto.randomUUID(), changes: [thing('Tea')] };
  assert.deepEqual(await ask('inventory.save', locked, () => false), {
    ...{ ok: false, why: 'failed' },
  });

  for (const app of RECORD_APPS)
    for (const list of [table.asks, table.afterClick])
      for (const one of ['emptyTrash', 'deleteAll', 'goBack'])
        assert.ok(list?.includes(`${app}.${one}`));
  // Only the person deletes, and a page can't say yes for them.
  const no = { ok: true, value: false };
  assert.deepEqual(await ask('finance.deleteAll', {}), no);
  assert.deepEqual(asked, []);
  assert.deepEqual(await ask('inventory.deleteAll', { sure: true }), refused);
  assert.deepEqual(await ask('inventory.deleteAll', {}), no);
  const count = { is: 'known', entries: 1, trash: 0 };
  assert.deepEqual(asked, [['inventory', count]]);
  isSure = true;
  assert.equal((await ask('inventory.deleteAll', {}, () => false)).ok, false);
  assert.deepEqual(await mac.things(), ['Rice']);
  assert.deepEqual(await ask('inventory.deleteAll', {}), {
    ok: true,
    value: true,
  });
  assert.deepEqual(await mac.things(), []);
});

test('what is added while the question is open is asked about again', async (t) => {
  const mac = start(t);
  await mac.save(thing('Rice'));
  const told: object[] = [];
  const table = recordsTable(
    mac.records,
    async (_app, count) => {
      told.push(count);
      if (told.length === 1) await mac.save(thing('Tea'));
      return told.length === 1;
    },
    async () => null,
    async () => false,
    () => true
  );
  const answer = await table.run('inventory.deleteAll', {}, () => true, page);
  assert.deepEqual(answer, { ok: true, value: false });
  assert.deepEqual(told, [
    { is: 'known', entries: 1, trash: 0 },
    { is: 'known', entries: 2, trash: 0 },
  ]);
  assert.deepEqual(await mac.things(), ['Rice', 'Tea']);
});

test('no app has records yet, in no version', () => {
  assert.deepEqual(PARTS, []);
});

test('without its page, only the app itself reaches the records', async (t) => {
  const mac = start(t);
  await mac.save(thing('Rice'));
  const never = () => assert.fail('nobody is asked');
  const table = recordsTable(
    ...([mac.records, never, never, never] as const),
    (app) => app !== 'inventory'
  );
  for (const name of callsOf('inventory')) {
    for (const list of [table.names, table.asks, table.afterClick])
      assert.ok(!list?.includes(name), name);
    assert.deepEqual(await table.run(name, {}, () => true, page), {
      ...{ ok: false, why: 'not-allowed' },
    });
  }
  assert.ok(table.names.includes('drive.read'));
  // "Delete all entries on this Mac" still finds them.
  const count = { is: 'known', entries: 1, trash: 0 };
  assert.deepEqual(await mac.records.count('inventory'), count);
  await mac.records.deleteAll('inventory');
  assert.deepEqual(await mac.records.state('inventory'), { is: 'first' });
  assert.equal(existsSync(join(mac.root, 'inventory')), false);
});

test('no other page reaches the records of an app', () => {
  assert.deepEqual(
    RECORD_APPS.map((app) => recordCalls(app).calls),
    RECORD_APPS.map(callsOf)
  );
  for (const app of [...APART_APPS, ...SHARED_APPS, 'home', 'apps'] as const)
    for (const one of RECORD_APPS)
      for (const name of [
        ...callsOf(one),
        `${one}.new`,
        `${one.toUpperCase()}.read`,
      ])
        assert.equal(
          mayAsk('apps', app, name, {}),
          app === (one as string) &&
            isApartApp(app) &&
            callsOf(one).includes(name),
          `${app}: ${name}`
        );
  for (const view of ['settings', 'search'] as const)
    assert.equal(mayAsk(view, view, 'inventory.read', {}), false);
});

test('signed out, the bar opens the page of an app with records', () => {
  const did: string[] = [];
  const window = (signedIn: boolean, own: string[], offline = false) =>
    ({
      isSignedIn: () => signedIn,
      isHere: () => !signedIn,
      own: () => own,
      isOffline: () => offline,
      workspace: () => 'w1',
      showHere: (app: string) => did.push(`here ${app}`),
      askToSignIn: (app: string) => did.push(`ask ${app}`),
      openWeb: () => did.push('web'),
    }) as unknown as AppsWindow;
  for (const offline of [true, false])
    openAppIn(window(false, ['finance'], offline), 'finance');
  openAppIn(window(false, []), 'finance');
  openAppIn(window(true, ['finance']), 'finance');
  assert.deepEqual(did, ['here finance', 'here finance', 'ask finance', 'web']);
  assert.throws(
    () => openAppIn(window(false, [], true), 'finance'),
    AppsRefused
  );
});
