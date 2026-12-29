import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import {
  APART_APPS,
  appIn,
  isApart,
  isListed,
  needsNewDocument,
  SHARED_APPS,
} from '../src/shared/apps/apart.ts';
import { APP_IDS, PART_IDS } from '../src/shared/apps/list.ts';
import type { Kind } from '../src/main/pages/view.ts';
import { type FakeContents, own, seen, session } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
session.fromPartition = () => own;
const { createPagesView } = await import('../src/main/pages/view.ts');
const { PAGES_ORIGIN } = await import('../src/main/pages/files.ts');
const { HOME, NOTIFICATIONS, SEARCH, SETTINGS } =
  await import('../src/main/pages/apart.ts');
const { FORMATS } = await import('../src/main/this-mac/formats.ts');
const { createOwnCalls, storeTable } =
  await import('../src/main/pages/own-calls.ts');
const { TABLE } = await import('../src/main/this-mac/store.ts');
const { APPS } = await import('../src/main/this-mac/apps/list.ts');

import { ITEM, MAY } from './page-permissions.ts';
const NO_MAC = {} as Parameters<typeof storeTable>[0];
const STORE = [...storeTable(NO_MAC).names];
const OTHERS = [
  ...new Set([...SETTINGS, ...SEARCH, ...NOTIFICATIONS, ...HOME]),
  ...['apps.open', 'chat.chats', 'saveFile', 'signIn', 'worlds.booths'],
  'apps.openShop',
  'habits.read',
  'habits.change',
  ...['team.menu', 'team.deployments', 'team', 'team.later', 'Team.menu'],
  ...['apps.team', 'apps.openTeam'],
];
const KINDS = [
  ...Object.keys(TABLE),
  ...APPS.flatMap(({ kinds }) => kinds.map(({ kind }) => kind)),
];
const refused = { ok: false, why: 'failed' };
const cancelled = { ok: false, status: 0, code: 'cancelled' };
const soon = () => new Promise((resolve) => setImmediate(resolve));

/** The view at this place, and a page in it that can save or not. */
async function at(
  place: string,
  kind: Kind = 'apps',
  afterClick: string[] = []
) {
  const reached: string[] = [];
  const page = { saves: true, asked: 0 };
  const person = { leaves: true, lost: 0 };
  const view = createPagesView({
    kind,
    colour: '#ffffff',
    passing: false,
    bridge: {
      version: '0.6.5',
      engine: () => null,
      isOpen: () => true,
      maySend: () => true,
      mayLetOut: async () => false,
    },
    own: createOwnCalls(
      [
        {
          names: [...STORE, ...OTHERS],
          afterClick,
          run(name) {
            reached.push(name);
            return { ok: true, value: name };
          },
        },
      ],
      () => true,
      // The limit for a script gone wild is tested elsewhere.
      (
        (now) => () =>
          (now += 1_000)
      )(0)
    ),
    leaves: () => person.leaves,
    openLink() {},
    toOld() {},
    moved() {},
    lost() {
      person.lost += 1;
    },
  });
  const contents = seen.contents.at(-1) as FakeContents;
  const send = contents.send.bind(contents);
  contents.send = (channel, ...values) => {
    send(channel, ...values);
    if (channel !== 'pages:save') return;
    page.asked += 1;
    const from = { senderFrame: contents.mainFrame };
    setImmediate(() =>
      contents.ipc.emit('pages:saved', from, values[0], page.saves)
    );
  };
  let loads = 0;
  contents.reload = () => {
    loads += 1;
    contents.emit('did-start-navigation', { isMainFrame: true });
    contents.emit('did-navigate', {}, contents.url);
  };
  await view.show(place);
  return {
    contents,
    page,
    reached,
    view,
    loads: () => loads,
    lost: () => person.lost,
    stay() {
      person.leaves = false;
    },
    ask: (
      name: string,
      value: unknown = {},
      frame: object = contents.mainFrame
    ) =>
      contents.ipc.handlers.get('pages:own')?.(
        { senderFrame: frame },
        name,
        value
      ),
    lumen: () =>
      contents.ipc.handlers.get('pages:call')?.(
        { senderFrame: contents.mainFrame },
        1,
        'meta',
        {}
      ),
    /** The page changes its own address, as a link or a script does. */
    goes(to: string) {
      contents.url = `${PAGES_ORIGIN}/#${to}`;
      contents.mainFrame.url = contents.url;
      contents.emit('did-navigate-in-page', {}, contents.url, true);
    },
  };
}
const allowed = (name: string) => ({ ok: true, value: name });

test('each of these pages reaches its own calls and kinds, and nothing else', async () => {
  assert.deepEqual([...APART_APPS], Object.keys(MAY));
  for (const app of APART_APPS) {
    const { alone, entries, kinds } = MAY[app];
    const { ask, lumen, reached } = await at(`/${app}/one`);
    let count = 0;
    for (const name of [...STORE, ...OTHERS]) {
      const isFree = alone.includes(name) || name === 'look.state';
      for (const kind of [undefined, null, ['x'], ...KINDS]) {
        const isMine =
          isFree || (entries.includes(name) && kinds.includes(kind as string));
        const answer = await ask(name, kind === undefined ? {} : { kind });
        const what = `${app}: ${name} ${String(kind)}`;
        assert.deepEqual(answer, isMine ? allowed(name) : refused, what);
        count += isMine ? 1 : 0;
      }
    }
    assert.equal(reached.length, count);
    // Without a value, or with one that hides the kind in a list.
    assert.deepEqual(await ask('read', null), refused);
    assert.deepEqual(await ask('read', [{ kind: kinds[0] }]), refused);
    // Lumen's own way is closed, not only without an engine.
    assert.deepEqual(await lumen(), cancelled);
  }
});

test('LMS cannot open other apps, including Learn and Teach', async () => {
  const { ask } = await at('/lms');
  for (const app of [...APP_IDS, ...PART_IDS])
    assert.deepEqual(await ask('apps.open', { app }), refused, app);
  for (const bad of [null, {}, 'learn', [{ app: 'learn' }]])
    assert.deepEqual(await ask('apps.open', bad), refused);
  for (const app of APART_APPS.filter((one) => one !== 'lms')) {
    const page = await at(`/${app}`);
    assert.deepEqual(
      await page.ask('apps.open', { app: 'learn' }),
      refused,
      app
    );
  }
  const settings = await at('/settings/appearance', 'settings');
  assert.deepEqual(await settings.ask('apps.open', { app: 'learn' }), refused);
  for (const place of ['/apps', '/notes']) {
    const page = await at(place);
    assert.deepEqual(
      await page.ask('apps.open', { app: 'learn' }),
      allowed('apps.open'),
      place
    );
  }
});

test('the other pages keep their list, without what belongs to these', async () => {
  const { ask, lumen } = await at('/notes');
  for (const name of ['notes', 'contacts', 'chat.chats', 'saveFile'])
    assert.deepEqual(await ask(name), allowed(name));
  assert.deepEqual(await ask('read', { kind: 'note' }), allowed('read'));
  const alone = ['docs', 'sheets', 'boards', 'cmsEntries', 'forms'];
  for (const name of [...alone, 'worlds.booths'])
    assert.deepEqual(await ask(name), refused, name);
  const theirs = ['doc', 'sheet', 'slides', 'board', 'cms-entry', 'form'];
  for (const kind of theirs)
    for (const name of [...ITEM, 'find'])
      assert.deepEqual(await ask(name, { kind }), refused, `${name} ${kind}`);
  assert.notDeepEqual(await lumen(), cancelled);
});

test('only the page of Storefront may ask for a shop', async () => {
  const others = APP_IDS.filter((app) => app !== 'storefront');
  for (const place of ['/', '/apps', ...others.map((app) => `/${app}`)]) {
    const { ask, reached } = await at(place);
    const answer = await ask('apps.openShop', { shop: 'demo' });
    assert.deepEqual(answer, refused, place);
    assert.deepEqual(reached, [], place);
  }
  const settings = await at('/settings', 'settings');
  const no = await settings.ask('apps.openShop', { shop: 'demo' });
  assert.deepEqual(no, refused);
  const { ask, goes } = await at('/storefront');
  const yes = allowed('apps.openShop');
  assert.deepEqual(await ask('apps.openShop', { shop: 'demo' }), yes);
  // Not by its address alone: the document is still the one of Notes.
  const notes = await at('/notes');
  notes.goes('/storefront');
  assert.deepEqual(await notes.ask('apps.openShop', { shop: 'demo' }), refused);
  goes('/notes');
  assert.deepEqual(await ask('notes'), refused);
});

test('Settings reaches its own list, and no page reaches any of it', async () => {
  const here = SETTINGS.filter((name) => name !== 'settings.startEngine');
  for (const kind of [undefined, 'note', 'doc', 'cms-entry', 'form']) {
    const { ask, lumen } = await at('/settings/appearance', 'settings');
    for (const name of [...STORE, ...OTHERS])
      assert.deepEqual(
        await ask(name, { kind }),
        here.includes(name) ? allowed(name) : refused,
        `settings: ${name} ${kind}`
      );
    assert.equal(lumen(), undefined);
    for (const app of ['apps', ...SHARED_APPS, ...APART_APPS]) {
      const page = await at(`/${app}`);
      for (const name of SETTINGS)
        assert.deepEqual(
          await page.ask(name, { kind }),
          name === 'look.state' ? allowed(name) : refused,
          `${app}: ${name} ${kind}`
        );
    }
  }
});

test('the box reaches its own list, and nobody else reaches any of it', async () => {
  // Written out once more, so that a wider list is seen here.
  const mine = [
    ...['look.state', 'search.here', 'search.open', 'search.close'],
    ...['search.pins', 'search.app'],
  ];
  assert.deepEqual([...SEARCH], mine);
  const kinds = [undefined, 'note', 'doc', 'cms-entry', 'form'];
  for (const kind of kinds) {
    const { ask, lumen } = await at('/search', 'search');
    for (const name of [...STORE, ...OTHERS, 'search', 'trash'])
      assert.deepEqual(
        await ask(name, { kind }),
        mine.includes(name) ? allowed(name) : refused,
        `search: ${name} ${kind}`
      );
    assert.equal(lumen(), undefined);
    for (const place of [
      '/',
      ...['apps', ...APP_IDS].map((app) => `/${app}`),
    ]) {
      const page = await at(place);
      for (const name of SEARCH)
        assert.deepEqual(
          await page.ask(name, { kind }),
          name === 'look.state' ? allowed(name) : refused,
          `${place}: ${name} ${kind}`
        );
    }
    const settings = await at('/settings/appearance', 'settings');
    for (const name of mine.slice(1))
      assert.deepEqual(await settings.ask(name, { kind }), refused, name);
  }
});

test('Home reaches its own list, and nobody else reaches any of it', async () => {
  // Written out once more, so that a wider list is seen here.
  const mine = [
    'home.state',
    'home.refresh',
    'home.open',
    'home.cards',
    'home.layout',
    'home.customize',
    'home.log',
  ];
  assert.deepEqual([...HOME], mine);
  const { ask, lumen } = await at('/home');
  for (const kind of [undefined, 'note', 'doc', 'cms-entry', 'form'])
    for (const name of [...STORE, ...OTHERS, 'search', 'trash', 'home.done'])
      assert.deepEqual(
        await ask(name, { kind }),
        name === 'look.state' || mine.includes(name) ? allowed(name) : refused,
        `home: ${name} ${kind}`
      );
  assert.deepEqual(await lumen(), cancelled);
  const pages = ['/', ...['apps', ...APP_IDS].map((app) => `/${app}`)];
  for (const place of pages) {
    const page = await at(place);
    for (const name of mine)
      assert.deepEqual(await page.ask(name), refused, `${place}: ${name}`);
  }
  for (const kind of ['settings', 'search'] as const) {
    const over = await at(`/${kind}`, kind);
    for (const name of mine)
      assert.deepEqual(await over.ask(name), refused, `${kind}: ${name}`);
  }
  // Not by its address alone: the document is still the one of Notes.
  const notes = await at('/notes');
  notes.goes('/home');
  assert.deepEqual(await notes.ask('home.state'), refused);
});

test('a page that has to forget is another document from then on', async () => {
  const { ask, contents, loads, view } = await at('/home');
  const load = contents.reload;
  contents.reload = () => {
    contents.emit('did-start-navigation', { isMainFrame: true });
  };
  const late = ask('home.state');
  view.loadAnew();
  assert.deepEqual(await late, refused);
  // Until the next one is there, nobody may ask, and nobody is told.
  assert.deepEqual(await ask('home.state'), refused);
  contents.last.delete('pages:change');
  view.send('pages:change');
  assert.equal(contents.last.has('pages:change'), false);
  view.send('pages:go', '/notes');
  assert.equal(contents.last.get('pages:go'), undefined);
  load();
  assert.equal(loads(), 1);
  contents.emit('did-finish-load');
  assert.deepEqual(contents.last.get('pages:go'), ['/notes']);
  assert.deepEqual(await ask('home.state'), allowed('home.state'));
});

test('a view at an address of the other one reaches nothing', async () => {
  for (const [view, from, to] of [
    ['apps', '/notes', '/settings/appearance'],
    ['apps', '/docs', '/settings'],
    ['settings', '/settings/appearance', '/notes'],
    ['settings', '/settings/appearance', '/docs'],
    ['settings', '/settings/appearance', '/search'],
    ['apps', '/notes', '/search'],
    ['apps', '/docs', '/search'],
    ['search', '/search', '/notes'],
    ['search', '/search', '/docs'],
    ['search', '/search', '/settings/appearance'],
  ] as const) {
    const { ask, goes, reached } = await at(from, view);
    goes(to);
    for (const name of [...STORE, ...OTHERS])
      for (const kind of ['note', 'doc'])
        assert.deepEqual(await ask(name, { kind }), refused, `${to}: ${name}`);
    assert.deepEqual(reached, []);
  }
});

test('an app that nobody has listed stays alone and reaches nothing', async () => {
  const unlisted = APP_IDS.filter((app) => !isListed(app));
  for (const app of ['finance', 'track', 'inventory', 'drive'])
    assert.ok(
      unlisted.some((one) => one === app),
      app
    );
  for (const app of unlisted) {
    assert.ok(isApart(app), app);
    const { ask, lumen } = await at(`/${app}`);
    for (const name of [...STORE, ...OTHERS])
      for (const kind of [undefined, 'note', 'doc'])
        assert.deepEqual(
          await ask(name, { kind }),
          name === 'look.state' ? allowed(name) : refused,
          `${app}: ${name} ${kind}`
        );
    assert.deepEqual(await lumen(), cancelled);
  }
});

test('the planner of this version keeps the formats that Canary knows', () => {
  assert.deepEqual([...FORMATS], [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(
    APPS.flatMap(({ kinds }) => kinds.map(({ kind }) => kind)).sort(),
    ['board', 'cms-collection', 'cms-entry', 'doc', 'form', 'sheet', 'slides']
  );
});

test('no page gets what a search or the trash finds in every app', async () => {
  for (const app of ['notes', 'contacts', 'chat', ...APART_APPS]) {
    const { ask, reached } = await at(`/${app}`);
    for (const value of [{}, { typed: 'rice' }, { kind: 'note' }])
      for (const name of ['search', 'trash'])
        assert.deepEqual(await ask(name, value), refused, `${app}: ${name}`);
    assert.deepEqual(reached, []);
  }
});

test('an address that the app never writes is trusted with nothing', async () => {
  for (const place of [
    '//cms',
    '/Cms',
    '/CMS/x',
    '/%63ms',
    '/%2Fcms',
    '/cms%2F',
    '/cms;x',
    '/./cms',
    '/nothing-of-ours',
    '/toString',
    'cms',
    '/notes%2F',
    '//notes',
  ]) {
    const { ask, contents, lumen } = await at(place);
    assert.equal(appIn(contents.url), null, place);
    for (const name of ['cmsEntries', 'notes', 'look.state', 'contacts'])
      assert.deepEqual(await ask(name), refused, `${place} ${name}`);
    assert.deepEqual(await ask('read', { kind: 'cms-entry' }), refused, place);
    assert.deepEqual(await lumen(), cancelled, place);
  }
  const { ask } = await at('/cms?x=1');
  assert.deepEqual(await ask('cmsEntries'), allowed('cmsEntries'));
});

test('another app is another document, and the list belongs to the document', async () => {
  const { ask, contents, goes, loads, page } = await at('/cms');
  goes('/cms/2026-12');
  await soon();
  assert.equal(loads(), 0);
  goes('/contacts');
  // The old document is still there. It keeps its own list, also while it saves.
  assert.deepEqual(await ask('contacts'), refused);
  assert.deepEqual(await ask('cmsEntries'), allowed('cmsEntries'));
  await soon();
  await soon();
  assert.equal(page.asked, 1);
  assert.equal(loads(), 1);
  assert.deepEqual(await ask('contacts'), allowed('contacts'));
  assert.deepEqual(await ask('cmsEntries'), refused);
  contents.emit('did-finish-load');
  // And back, into one of these.
  goes('/sheets/new');
  assert.deepEqual(await ask('sheets'), refused);
  await soon();
  await soon();
  assert.equal(loads(), 2);
  assert.deepEqual(await ask('sheets'), allowed('sheets'));
  assert.deepEqual(await ask('contacts'), refused);
});

test('pages that share a document load nothing again', async () => {
  const { goes, loads, page } = await at('/notes');
  for (const place of ['/contacts', '/apps', '/tools/qr']) {
    goes(place);
    await soon();
  }
  assert.equal(loads(), 0);
  assert.equal(page.asked, 0);
});

test('what can not be saved keeps its document', async () => {
  const { ask, goes, loads, page } = await at('/cms');
  page.saves = false;
  goes('/notes');
  await soon();
  await soon();
  assert.equal(page.asked, 1);
  assert.equal(loads(), 0);
  assert.deepEqual(await ask('notes'), refused);
  // The page went back by itself, as it does when it asks the person.
  goes('/cms');
  await soon();
  assert.equal(loads(), 0);
  assert.deepEqual(await ask('cmsEntries'), allowed('cmsEntries'));
});

test('an answer that comes after the document has changed says nothing', async () => {
  const { ask, contents, goes } = await at('/cms');
  const late = ask('cmsCollections');
  goes('/notes');
  contents.reload();
  assert.deepEqual(await late, refused);
  // While it loads, nobody is there who may ask.
  contents.emit('did-start-navigation', { isMainFrame: true });
  assert.deepEqual(await ask('notes'), refused);
  assert.deepEqual(await ask('cmsEntries'), refused);
});

test('a frame inside such a page reaches nothing', async () => {
  const { ask, contents } = await at('/cms');
  for (const place of ['/cms', '/notes'])
    for (const name of ['cmsEntries', 'notes', 'look.state'])
      assert.deepEqual(
        await ask(name, {}, { url: `${PAGES_ORIGIN}/#${place}` }),
        refused
      );
  // No other window either, for one of our own addresses or any other.
  const open = contents.newWindow as unknown as (o: { url: string }) => object;
  for (const url of [`${PAGES_ORIGIN}/#/notes`, 'https://example.com/'])
    assert.deepEqual(open({ url }), { action: 'deny' });
});

test('a place chosen while the page loads again is told to the new document', async () => {
  const { contents, goes, view } = await at('/cms');
  const asked = () => contents.last.get('pages:go')?.[0];
  goes('/notes');
  await soon();
  await soon();
  view.send('pages:go', '/contacts');
  assert.equal(asked(), undefined);
  contents.emit('did-finish-load');
  assert.equal(asked(), '/contacts');
  view.send('pages:go', '/tools');
  assert.equal(asked(), '/tools');
});

test('the bar still leads somewhere when the other document does not come', async () => {
  for (const [what, end] of [
    ['it loads', (c: FakeContents) => c.emit('did-finish-load')],
    [
      'the load fails',
      (c: FakeContents) => c.emit('did-fail-load', {}, -6, '', '', true),
    ],
    [
      'another load replaces it',
      (c: FakeContents) => c.emit('did-fail-load', {}, -3, '', '', true),
    ],
    [
      'the person stays',
      (c: FakeContents, stay: () => void) => {
        stay();
        c.emit('will-prevent-unload', { preventDefault() {} });
      },
    ],
  ] as const) {
    const { contents, goes, lost, stay, view } = await at('/cms');
    goes('/notes');
    await soon();
    await soon();
    // A picture or a frame that fails is not the page.
    contents.emit('did-fail-load', {}, -6, '', '', false);
    view.send('pages:go', '/tools');
    assert.equal(contents.last.get('pages:go'), undefined, what);
    end(contents, stay);
    view.send('pages:go', '/contacts');
    assert.deepEqual(contents.last.get('pages:go'), ['/contacts'], what);
    // Only then is nothing there, so the app opens the page once more.
    assert.equal(lost(), what === 'the load fails' ? 1 : 0, what);
  }
});

test('the same address once more tries again', async () => {
  const { goes, loads, page } = await at('/cms');
  page.saves = false;
  goes('/notes');
  await soon();
  await soon();
  assert.equal(loads(), 0);
  page.saves = true;
  goes('/notes');
  await soon();
  await soon();
  assert.equal(loads(), 1);
});

test('which ways take a new document', () => {
  const ways = [
    ['notes', 'contacts', false],
    ['notes', 'cms', true],
    ['cms', 'notes', true],
    ['cms', 'sheets', true],
    ['sheets', 'sheets', false],
    ['cms', null, true],
    [null, 'notes', true],
    ['', 'slides', true],
    ['forms', 'notes', true],
    ['', 'settings', false],
    ['notes', 'notifications', true],
    ['notifications', 'notes', true],
    ['forms', 'notifications', true],
    ['notifications', 'notifications', false],
    ['home', 'notes', true],
    ['apps', 'home', true],
    ['home', 'home', false],
  ] as const;
  for (const [from, to, expected] of ways)
    assert.equal(needsNewDocument(from, to), expected, `${from} ${to}`);
});

test('Notifications reaches only its own calls in an isolated document, and no other page reaches them', async () => {
  const mine = [
    'look.state',
    'notifications.state',
    'notifications.load',
    'notifications.setRead',
    'notifications.markAllRead',
    'notifications.open',
  ];
  assert.deepEqual([...NOTIFICATIONS], mine);
  const { ask, lumen } = await at('/notifications');
  for (const name of [...STORE, ...OTHERS, 'search', 'trash']) {
    for (const kind of [undefined, 'note', 'doc', 'form']) {
      assert.deepEqual(
        await ask(name, kind === undefined ? {} : { kind }),
        mine.includes(name) ? allowed(name) : refused,
        `notifications: ${name} ${String(kind)}`
      );
    }
  }
  assert.deepEqual(await lumen(), cancelled);

  // No other page, Settings or Search may reach any notifications.* call.
  for (const place of ['/', '/apps', ...APP_IDS.map((app) => `/${app}`)]) {
    const page = await at(place);
    for (const name of mine.slice(1))
      assert.deepEqual(await page.ask(name), refused, `${place}: ${name}`);
  }
  const settings = await at('/settings/notifications', 'settings');
  for (const name of mine.slice(1))
    assert.deepEqual(await settings.ask(name), refused, `settings: ${name}`);
  const search = await at('/search', 'search');
  for (const name of mine.slice(1))
    assert.deepEqual(await search.ask(name), refused, `search: ${name}`);

  // Navigating in-page from Notes to Notifications must not grant notifications.*
  // until the document reloads.
  const notes = await at('/notes');
  notes.goes('/notifications');
  for (const name of mine.slice(1))
    assert.deepEqual(
      await notes.ask(name),
      refused,
      `in-page notes->notifications: ${name}`
    );
});

test('an app that loads as a new document is asked there whether it has drawn', async () => {
  const { contents, goes, loads, view } = await at('/notes');
  const load = contents.reload;
  // It answers only when this test says so.
  contents.busy = true;
  // The document before it is gone, and the next one is not there yet.
  contents.reload = () => {
    contents.emit('did-start-navigation', { isMainFrame: true });
  };
  const asked = () => contents.last.get('pages:draw')?.slice(0, 2);
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  let drawn = 0;
  goes('/docs');
  void view.drawn('docs').then(() => {
    drawn += 1;
  });
  const [first] = asked() ?? [];
  await settled();
  await settled();
  contents.last.delete('pages:draw');
  // Chosen once more while it loads: nothing of it is there yet.
  void view.drawn('docs').then(() => {
    drawn += 10;
  });
  await settled();
  assert.equal(drawn, 0);
  assert.equal(asked(), undefined);
  load();
  assert.equal(loads(), 1);
  contents.emit('did-finish-load');
  const [second, app] = asked() ?? [];
  assert.equal(app, 'docs');
  assert.notEqual(second, first);
  contents.ipc.emit('pages:drawn', {}, second);
  await settled();
  assert.equal(drawn, 10);
  contents.ipc.emit('pages:drawn', {}, first);
  await settled();
  assert.equal(drawn, 11);
  // Nobody waits any more, so a later load is not asked.
  contents.last.delete('pages:draw');
  contents.emit('did-finish-load');
  assert.equal(asked(), undefined);
});

test('each fresh arrow on Home allows one layout write only', async () => {
  const { ask, contents, view } = await at('/home', 'apps', [
    'home.customize',
    'home.open',
  ]);
  const arrow = () =>
    contents.emit(
      'before-input-event',
      {},
      {
        type: 'keyDown',
        key: 'ArrowDown',
        isAutoRepeat: false,
      }
    );
  assert.deepEqual(await ask('home.customize'), refused);
  for (let n = 0; n < 2; n++) {
    await new Promise((resolve) => setTimeout(resolve, 1050));
    arrow();
    assert.deepEqual(await ask('home.customize'), allowed('home.customize'));
    assert.deepEqual(await ask('home.customize'), refused);
  }
  arrow();
  assert.deepEqual(await ask('home.open'), refused);
  arrow();
  view.setBehind(true);
  view.setBehind(false);
  assert.deepEqual(await ask('home.customize'), refused);
});
