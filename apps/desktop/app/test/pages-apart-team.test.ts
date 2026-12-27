import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import type { Kind } from '../src/main/pages/view.ts';
import { appIn, isApart } from '../src/shared/apps/apart.ts';
import { APP_IDS } from '../src/shared/apps/list.ts';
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
const { mayAsk, NOTIFICATIONS, SEARCH, SETTINGS, TEAM } =
  await import('../src/main/pages/apart.ts');
const { createOwnCalls, storeTable } =
  await import('../src/main/pages/own-calls.ts');

const STORE = storeTable({} as Parameters<typeof storeTable>[0]).names;
const OTHERS = [
  ...new Set([...SETTINGS, ...SEARCH, ...NOTIFICATIONS, ...TEAM]),
  ...['apps.open', 'apps.openShop', 'apps.team', 'apps.openTeam'],
  ...['chat.chats', 'saveFile', 'signIn', 'worlds.booths'],
  ...['team', 'team.later', 'Team.menu', 'TEAM.menu'],
];

const refused = { ok: false, why: 'failed' };
const cancelled = { ok: false, status: 0, code: 'cancelled' };
const allowed = (name: string) => ({ ok: true, value: name }) as const;

/** The view at this place, with a table that would answer every call. */
async function at(place: string, kind: Kind = 'apps') {
  const reached: string[] = [];
  let now = 0;
  const names = [...STORE, ...OTHERS];
  const run = (name: string) => {
    reached.push(name);
    return allowed(name);
  };
  const view = createPagesView({
    ...{ kind, colour: '#ffffff', passing: false },
    bridge: {
      version: '0.6.5',
      engine: () => null,
      isOpen: () => true,
      maySend: () => true,
      mayLetOut: async () => false,
    },
    // The limit for a script gone wild is tested elsewhere.
    own: createOwnCalls(
      [{ names, run }],
      () => true,
      () => (now += 1_000)
    ),
    leaves: () => true,
    openLink() {},
    toOld() {},
    moved() {},
    lost() {},
  });
  const contents = seen.contents.at(-1) as FakeContents;
  await view.show(place);
  const from = () => ({ senderFrame: contents.mainFrame });
  const { handlers } = contents.ipc;
  return {
    reached,
    ask: (name: string, value: unknown = {}) =>
      handlers.get('pages:own')?.(from(), name, value),
    lumen: () => handlers.get('pages:call')?.(from(), 1, 'meta', {}),
    /** The page changes its own address, as a link or a script does. */
    goes(to: string) {
      contents.url = `${PAGES_ORIGIN}/#${to}`;
      contents.mainFrame.url = contents.url;
      contents.emit('did-navigate-in-page', {}, contents.url, true);
    },
  };
}

test('only the page of the team reaches its calls, and it reaches nothing else', async () => {
  const theirs = ['team.menu', 'team.deployments'];
  const every = ['', 'apps', ...APP_IDS].map((app) => [`/${app}`, 'apps']);
  const over = [
    ['/settings/labs', 'settings'],
    ['/search', 'search'],
  ];
  for (const [place, view] of [...every, ...over]) {
    const { ask, reached } = await at(place ?? '', view as Kind);
    for (const name of [...theirs, 'team', 'team.later', 'TEAM.menu'])
      assert.deepEqual(await ask(name), refused, `${place}: ${name}`);
    assert.deepEqual(reached, [], place);
  }
  const { ask, goes, lumen } = await at('/team/deployments');
  for (const name of [...STORE, ...OTHERS])
    for (const kind of [undefined, 'note', 'doc'])
      assert.deepEqual(
        await ask(name, { kind }),
        theirs.includes(name) || name === 'look.state'
          ? allowed(name)
          : refused,
        `team: ${name} ${kind}`
      );
  assert.deepEqual(await lumen(), cancelled);
  // Not by its address alone: the document is still the one of Notes.
  const notes = await at('/notes');
  notes.goes('/team/deployments');
  assert.deepEqual(await notes.ask('team.deployments'), refused);
  // And the document of the team stays what it is until another one is there.
  goes('/notes');
  assert.deepEqual(await ask('notes'), refused);
});

test('Settings and the search are refused even with the address of the team', () => {
  for (const name of TEAM) {
    assert.equal(mayAsk('apps', 'team', name, {}), true, name);
    for (const view of ['settings', 'search'] as const)
      assert.equal(mayAsk(view, 'team', name, {}), false, `${view}: ${name}`);
  }
});

test('Notifications and the team reach nothing of each other', async () => {
  const news = await at('/notifications');
  for (const name of [...TEAM, 'apps.team', 'apps.openTeam'])
    assert.deepEqual(await news.ask(name), refused, name);
  const team = await at('/team');
  for (const name of NOTIFICATIONS.filter((one) => one !== 'look.state'))
    assert.deepEqual(await team.ask(name), refused, name);
  assert.deepEqual([...news.reached, ...team.reached], []);
});

test('only the page Apps leads to the screens of the team', async () => {
  const names = ['apps.team', 'apps.openTeam'];
  for (const place of ['', 'team', ...APP_IDS]) {
    const page = await at(`/${place}`);
    for (const name of names)
      assert.deepEqual(await page.ask(name), refused, `${place}: ${name}`);
    // Notes and the like share one document with Apps. The others have their own.
    const isShared = !isApart(place === '' ? '' : appIn(`#/${place}`));
    page.goes('/apps');
    for (const name of names)
      assert.deepEqual(
        await page.ask(name),
        isShared ? allowed(name) : refused,
        `${place}, then Apps: ${name}`
      );
  }
  for (const [place, view] of [
    ['/settings/labs', 'settings'],
    ['/search', 'search'],
  ] as const) {
    const page = await at(place, view);
    for (const name of names)
      assert.deepEqual(await page.ask(name), refused, `${place}: ${name}`);
  }
  const { ask, goes } = await at('/apps');
  for (const name of names) assert.deepEqual(await ask(name), allowed(name));
  goes('/notes');
  for (const name of names) assert.deepEqual(await ask(name), refused);
});
