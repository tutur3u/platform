import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Libraries } from '../src/main/libraries/libraries.ts';
import type { OwnPages } from '../src/main/pages/own-pages.ts';
import { placeTurns } from '../src/main/places/window.ts';
import { SideLists } from '../src/main/side/lists.ts';
import {
  type FakeContents,
  own as ownSession,
  seen,
  session,
} from './fake-electron.ts';
import { at, openWindow, sidebar } from './window-help.ts';

const { ChosenPlace } = await import('../src/main/chosen-place.ts');
const { createOwnPages } = await import('../src/main/pages/own-pages.ts');
const { PAGES_ORIGIN } = await import('../src/main/pages/files.ts');

export const TEAM = '11111111-1111-4111-8111-111111111111';
export const CLUB = '22222222-2222-4222-8222-222222222222';
const MINE = {
  ...{ id: '33333333-3333-4333-8333-333333333333', name: 'Anna' },
  personal: true,
};
const ALL = [
  MINE,
  { id: TEAM, name: 'Garden', personal: false },
  { id: CLUB, name: 'Books', personal: false },
];

const nameOf = (url: string) => url.split('#/')[1]?.split('/')[0] ?? '';
export const until = async (what: string, is: () => boolean) => {
  for (let turn = 0; turn < 300 && !is(); turn += 1) await sleep(10);
  assert.ok(is(), what);
};

/**
 * The page as it behaves in the app: it takes its time to save, to go to
 * another place and to load, and what a document was told goes with it.
 */
export function livePage(contents: FakeContents) {
  const now = {
    ...{ save: 1, go: 1, load: 1 },
    ...{ saves: true, loads: 0, app: '' },
    /** Somebody follows a link in the page. */
    follow: (place: string) => goTo(place),
  };
  let loaded = 0;
  let wanted: { number: unknown; app: unknown } | null = null;
  const from = () => ({ senderFrame: contents.mainFrame });
  const later = (ms: number, run: () => void) =>
    void sleep(ms).then(() => {
      if (!contents.destroyed) run();
    });
  const look = () => {
    if (!wanted || wanted.app !== now.app) return;
    if (nameOf(contents.url) !== now.app) return;
    const { number } = wanted;
    wanted = null;
    contents.ipc.emit('pages:drawn', from(), number);
  };
  const stands = (url: string) => {
    contents.url = url;
    contents.mainFrame.url = url;
  };
  const goTo = (place: string) => {
    // The page does nothing if it is in that app already.
    if (place === `/${nameOf(contents.url)}`) return;
    const url = `${PAGES_ORIGIN}/#${place}`;
    stands(url);
    contents.emit('did-navigate-in-page', {}, url, true);
  };
  contents.on('did-navigate', (_event, url: string) => {
    loaded += 1;
    now.app = nameOf(url);
    look();
  });
  const send = contents.send.bind(contents);
  contents.send = (channel, ...values) => {
    if (channel === 'pages:draw') {
      wanted = { number: values[0], app: values[1] };
      return look();
    }
    send(channel, ...values);
    const mine = loaded;
    const answer = (ms: number, run: () => void) =>
      later(ms, () => {
        if (mine === loaded) run();
      });
    if (channel === 'pages:save')
      answer(now.save, () =>
        contents.ipc.emit('pages:saved', from(), values[0], now.saves)
      );
    if (channel === 'pages:go') answer(now.go, () => goTo(String(values[0])));
  };
  contents.reload = () => {
    now.loads += 1;
    const { url } = contents;
    contents.emit('did-start-navigation', { isMainFrame: true });
    later(now.load, () => {
      stands(url);
      contents.emit('did-navigate', {}, url);
      contents.emit('did-finish-load');
    });
  };
  return now;
}

/**
 * The window with Home and our page of this app for the workspaces. It starts
 * on Home of this Mac, or with the app open in Anna's own workspace.
 */
export async function withApp(
  t: TestContext,
  name: 'calendar' | 'tasks',
  start: 'here' | 'online' = 'online'
) {
  const { fromPartition } = session;
  session.fromPartition = (partition) =>
    partition.startsWith('persist:tuturuuu-pages')
      ? ownSession
      : fromPartition(partition);
  const live: { page?: ReturnType<typeof livePage> } = {};
  let made: Awaited<ReturnType<typeof openWindow>> | null = null;
  const contents = () =>
    pages.view?.webContents as unknown as FakeContents | undefined;
  const pages: OwnPages = createOwnPages({
    side: new SideLists(),
    apps: ['calendar', 'tasks'],
    colour: '#ffffff',
    calls: async () => ({ ok: true, value: null }),
    openLink: () => assert.fail('no link'),
    leaves: () => false,
    closes: async () => false,
    changed() {
      // The first time, before anything has loaded in it.
      const page = contents();
      if (page) live.page ??= livePage(page);
      made?.app.coverChanged();
    },
  });
  const opens = (app: string) => app === name;
  const turns = placeTurns({ opens, pages: () => pages, changed() {} });
  sidebar.places = { opens, at: (word) => turns.at(word) };
  sidebar.home = { isOn: () => true, at() {} };
  sidebar.libraries = {
    all: ALL,
    isOffline: false,
    at: (word: string) =>
      word === 'personal' ? MINE : (ALL.find(({ id }) => id === word) ?? null),
    hold: (library: unknown) => () => library,
    onChange: () => () => {},
    ...{ opened() {}, shown() {}, staysHere() {} },
    ...{ drawWith: () => undefined, pictureOf: () => '' },
  } as unknown as Libraries;
  if (start === 'here') {
    sidebar.chosen = new ChosenPlace(null);
    sidebar.chosen.choose('mac');
  }
  t.after(() => {
    session.fromPartition = fromPartition;
    sidebar.places = undefined;
    sidebar.home = undefined;
    sidebar.libraries = null;
    sidebar.chosen = undefined;
    return pages.close();
  });
  const opened = await openWindow(
    t,
    start === 'here' ? null : at('/personal'),
    ...([undefined, undefined, undefined, null, undefined, pages] as const)
  );
  made = opened;
  const { app, bar, press, stage } = opened;
  /** Chooses in the menu of the workspaces. */
  const pick = (label: 'Anna' | 'Garden' | 'Only on this Mac') => {
    bar.ipc.emit('bar:press', {}, 'library');
    assert.ok(seen.menu);
    seen.menu.choose(label);
  };
  /** The address, the document and the window all say so. */
  const isAt = (item: string) =>
    nameOf(contents()?.url ?? '') === item &&
    live.page?.app === item &&
    pages.item === item &&
    (stage().children.at(-1) as unknown) === pages.view;
  if (start === 'online') {
    press('platform');
    await until('Home of the account', () => isAt('home'));
    pick('Only on this Mac');
  }
  await until('Home here', () => app.place?.() === 'mac' && isAt('home'));
  if (start === 'online') {
    // Both have been there once, so nothing has to be looked up any more.
    pick('Anna');
    await until('back', () => app.place?.() === 'account' && isAt('home'));
    press(name);
    await until(`${name} of the workspace`, () => isAt(name));
    assert.equal(turns.word, 'personal');
  }
  const { page } = live;
  assert.ok(page);
  return { ...opened, isAt, page, pick, turns };
}
