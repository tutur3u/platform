import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { AppWindow } from '../src/main/app-window.ts';
import type { Planner } from '../src/main/home/here.ts';
import type { Libraries } from '../src/main/libraries/libraries.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import type { OwnPages } from '../src/main/pages/own-pages.ts';
import { Notes } from '../src/main/this-mac/notes.ts';
import type { HomeState } from '../src/shared/home.ts';
import { followersOf } from './account-store.ts';
import { FakeCover } from './covers-help.ts';
import { app as electronApp, session } from './fake-electron.ts';
import { aMac, task, temporary } from './this-mac-help.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

const { account } = await import('../src/main/active-account.ts');
const { openChosen } = await import('../src/main/chosen-place.ts');
const { SESSION_PARTITION } = await import('../src/main/config.ts');
const { startHome } = await import('../src/main/home/start.ts');
const { isOn, set } = await import('../src/main/offline/gate.ts');
const { startOffline } = await import('../src/main/offline/start.ts');
const followers = followersOf(account);
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const website = session.fromPartition(SESSION_PARTITION) as unknown as {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  cookies: { value: string };
};
const TYPED = 'Buy rice for Grandma';
const MINE = { id: '11111111-1111-4111-8111-111111111111', name: 'Mine' };

/** Anna's sign-in, which lasts for an hour. */
function lasting(): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Date.now() / 1000 + 3600;
  const claims = { sub: 'anna', session_id: 'anna', aal: 'aal1', exp };
  return `base64-${part({ access_token: `x.${part(claims)}.x` })}`;
}

/** The page of Home, as far as a task that is typed there goes. */
class HomePage extends FakeCover {
  /** One for each document. The app loads a new one for another place. */
  document = {} as Page;
  typed: { id: string; name: string } | null = null;
  /** The planner has it, and the page never hears of that. */
  losesAnswer = false;
  added = 0;
  call: (name: string, value: object) => unknown = () => null;
  loadAnew() {
    this.document = {} as Page;
    this.typed = null;
  }
  /** What Home shows, once the place has answered. */
  async shown(): Promise<HomeState> {
    for (let n = 0; n < 200; n += 1) {
      const answer = (await this.call('home.state', {})) as {
        ok: boolean;
        value: HomeState | null;
      };
      const { value } = answer;
      if (answer.ok && value?.tasks.status === 'known') return value;
      await later(10);
    }
    throw new Error('Home has nothing to show');
  }
  override async save() {
    this.saved += 1;
    if (!this.typed) return true;
    const { id, name } = this.typed;
    const { layoutSession } = await this.shown();
    const fields = { ...task('', name), list: null };
    const answer = (await this.call('home.add', {
      ...{ session: layoutSession, id, fields },
    })) as { ok: boolean };
    if (answer.ok) this.added += 1;
    if (!answer.ok || this.losesAnswer) return false;
    this.typed = null;
    return true;
  }
}

/** The real Home, window, planner and switch. Only the page is made up. */
async function atHome(t: TestContext) {
  const folder = temporary(t);
  const mac = await aMac(t, folder);
  const { store } = await mac.begin();
  store.db.close();
  writeFileSync(join(folder, 'place.json'), '{"place":"account"}');
  const { getPath } = electronApp;
  const { fetch } = website;
  electronApp.getPath = (() => folder) as typeof getPath;
  t.after(() => {
    electronApp.getPath = getPath;
    website.fetch = fetch;
    sidebar.chosen = undefined;
    sidebar.home = undefined;
    sidebar.offline = undefined;
    sidebar.opened = undefined;
    followers.quit();
    set(false);
  });
  /** All that the account is sent, the content included. */
  const sent: string[] = [];
  website.fetch = async (url, init) => {
    sent.push(`${url} ${String(init?.body ?? '')}`);
    if (url.includes('/ai/chats')) return Response.json([]);
    if (!url.includes('/users/me/tasks')) return Response.json({ data: [] });
    const none = { overdue: [], today: [], upcoming: [] };
    return Response.json({ ...none, totalActiveTasks: 0 });
  };
  const pages = new HomePage('apps');
  let appWindow: AppWindow | null = null;
  let planner: Planner | null = null;
  const libraries = {
    at: () => ({ ...MINE, personal: true }),
    hold: (library: object) => () => library,
    onChange: () => () => {},
  } as unknown as Libraries;
  const home = startHome(
    { isOn: () => true },
    () => libraries,
    () => ({
      ...{ window: appWindow, planner },
      pages: pages as unknown as OwnPages,
    }),
    true
  );
  pages.call = (name, value) =>
    home.table.run(name, value, () => true, pages.document);
  const offline = startOffline(() => ({
    ...{ appWindow, lumen: null, notices: { changed() {} } },
    showMenu() {},
    tellPages() {},
  }));
  sidebar.chosen = openChosen(folder);
  sidebar.home = home;
  sidebar.offline = offline;
  sidebar.opened = (app) => void (appWindow = app);
  const { app, press, thisMac } = await openWindow(
    ...([t, null, undefined, 'anna', mac] as const),
    ...([undefined, undefined, pages as unknown as OwnPages] as const)
  );
  website.cookies.value = lasting();
  planner = { thisMac, notes: new Notes(thisMac, Date.now) };
  for (let n = 0; n < 100 && app.place?.() === null; n += 1) await tick();
  await later(50);
  press('platform');
  await later(200);
  assert.equal(pages.item, 'home');
  const turn = async (wanted: boolean) => {
    offline.toggle();
    for (let n = 0; n < 100 && isOn() !== wanted; n += 1) await tick();
    await later(200);
    assert.equal(isOn(), wanted);
  };
  /** Every task of this planner, by its name. */
  const names = async () => {
    const open = await thisMac.storeToWrite();
    const lists = open.lists();
    return lists.flatMap(({ id }) => open.tasks(id).map((one) => one.name));
  };
  return { names, pages, sent, turn };
}

test('a task typed on Home is there once when the mode goes off, and the account has none of it', async (t) => {
  const { names, pages, sent, turn } = await atHome(t);
  assert.equal((await pages.shown()).here, undefined);
  // The account was asked, so what is missing below is no silence of the test.
  assert.ok(sent.length > 0);
  await turn(true);
  assert.ok((await pages.shown()).here);
  sent.length = 0;
  pages.typed = { id: randomUUID(), name: TYPED };
  // The planner has it, but the answer is lost: Home stays, and so does the mode.
  pages.losesAnswer = true;
  await turn(true);
  assert.equal(pages.typed?.name, TYPED);
  assert.deepEqual(await names(), [TYPED]);
  assert.equal(sent.join(), '');
  // The second click says it again, with the same ID.
  pages.losesAnswer = false;
  await turn(false);
  assert.equal(pages.added, 2);
  assert.equal(pages.typed, null);
  assert.deepEqual(await names(), [TYPED]);

  // Home of the account is asked again, and knows nothing of the task.
  const { here, tasks } = await pages.shown();
  assert.equal(here, undefined);
  assert.ok(tasks.status === 'known');
  assert.deepEqual(tasks.rows, []);
  assert.ok(sent.length > 0);
  assert.ok(!sent.some((one) => one.includes('rice')));
});
