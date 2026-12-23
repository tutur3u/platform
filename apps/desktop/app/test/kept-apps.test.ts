import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  APEX_APPS,
  isLauncherLink,
  mayLoadAhead,
  placeOf,
} from '../src/main/app-place.ts';
import { type Identity, identityOf } from '../src/main/identity.ts';
import { type AppPage, KeptApps } from '../src/main/kept-apps.ts';

const MAX_OPEN_APPS = 4;

const at = (path: string) => `https://tuturuuu.com${path}`;
const launch = (path: string) => at(`${path}?source=sidebar-apps`);
const anna: Identity = { person: 'anna', session: '1/aal1' };
const ben: Identity = { person: 'ben', session: '2/aal1' };

class FakePage implements AppPage {
  loads: string[] = [];
  reloads = 0;
  closed = false;
  unsaved = false;
  hidden = false;
  #loaded = () => {};
  look: object | null = {};
  onClosed = (_page: FakePage) => {};
  #url = '';
  #draw = () => {};
  readonly #drawn = new Promise<void>((resolve) => {
    this.#draw = resolve;
  });
  url = () => this.#url;
  load(url: string) {
    this.loads.push(url);
    this.#url = url;
  }
  moveTo(url: string) {
    this.#url = url;
  }
  reload() {
    this.reloads += 1;
  }
  drawn = () => {
    this.hidden = false;
    return this.#drawn;
  };
  show() {
    this.hidden = false;
  }
  loadHidden(url: string) {
    this.hidden = true;
    this.load(url);
    return new Promise<void>((resolve) => {
      this.#loaded = resolve;
    });
  }
  async finishLoading() {
    this.#loaded();
    await new Promise((resolve) => setImmediate(resolve));
  }
  picture = async () => this.look;
  close() {
    this.closed = true;
  }
  closeIfSaved() {
    if (this.unsaved) return;
    this.closed = true;
    this.onClosed(this);
  }
  async draw() {
    this.#draw();
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function setUp(startUrl = at('/personal'), ahead: string[] = []) {
  const pages: FakePage[] = [];
  const waiting: boolean[] = [];
  const pictures: (object | null)[] = [];
  const timers = new Map<number, () => void>();
  let nextTimer = 0;
  const apps = new KeptApps({
    spareMemory: () =>
      300 * (MAX_OPEN_APPS - pages.filter(({ closed }) => !closed).length),
    ahead: () => ahead,
    mayLoadAhead: (place) => mayLoadAhead(place, true),
    onPicture: (picture) => pictures.push(picture),
    createPage: () => {
      const page = new FakePage();
      page.onClosed = (closed) => apps.closed(closed);
      pages.push(page);
      return page;
    },
    onWaiting: (value) => waiting.push(value),
    setTimer: (run) => {
      nextTimer += 1;
      timers.set(nextTimer, run);
      return nextTimer;
    },
    clearTimer: (timer) => timers.delete(timer as number),
  });
  apps.identitySettled(anna);
  apps.start(startUrl);
  const front = () => apps.active as FakePage;
  /** Clicks a link in the front page, as the window code does. */
  const click = async (url: string) => {
    const from = front();
    if (!apps.navigate(from, url)) {
      from.load(url);
      apps.arrived(from, true);
      return;
    }
    await pages.at(-1)?.draw();
  };
  const runTimers = () => {
    for (const [id, run] of [...timers]) {
      timers.delete(id);
      run();
    }
  };
  /** Lets the app tidy up or load ahead until nothing is left to do. */
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) {
      runTimers();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return { apps, pages, waiting, pictures, front, click, runTimers, settle };
}

test('the list of apps matches the mounts of the web platform', () => {
  const source = readFileSync(
    new URL('../../../../packages/utils/src/app-mounts.ts', import.meta.url),
    'utf8'
  );
  const block = /ONE_ORIGIN_APP_BASE_PATHS = \{([^}]+)\}/.exec(source)?.[1];
  const mounts = [...(block ?? '').matchAll(/'\/([a-z-]+)'/g)].map(
    ([, name]) => name
  );
  assert.deepEqual([...APEX_APPS].sort(), mounts.sort());
});

test('an address names its app and workspace', () => {
  const place = (url: string) => {
    const found = placeOf(url);
    return found && [found.app, found.workspace, found.deep];
  };
  assert.deepEqual(place(at('/personal')), ['platform', 'personal', false]);
  assert.deepEqual(place(at('/vi/finance/w1/wallets')), [
    'finance',
    'w1',
    true,
  ]);
  assert.deepEqual(place(launch('/mail/personal/inbox')), [
    'mail',
    'personal',
    false,
  ]);
  assert.deepEqual(place('https://finance.tuturuuu.com/w1'), [
    'finance',
    'w1',
    false,
  ]);
  assert.deepEqual(place('https://meet.tuturuuu.com/'), ['meet', null, false]);
  for (const passing of [
    '/',
    '/login',
    '/en/login?x=1',
    '/verify-token',
    '/finance/verify-token',
    '/logout',
  ])
    assert.equal(placeOf(at(passing)), null, passing);
  assert.equal(placeOf('https://evil.example/finance/w1'), null);
  assert.equal(
    isLauncherLink('https://evil.example/?source=sidebar-apps'),
    false
  );
});

test('only a workspace counts as a workspace in an address', () => {
  const single = [
    '/meet/r/abc-defg-hij',
    '/meet/e/standup',
    '/meet/plans/7',
    '/meet/personal/meetings',
    '/forms/f/7',
    '/forms/embed/7',
    '/git/vhpx/platform',
    '/nova/challenges/7',
    '/parley/r/7',
    '/worlds/explore',
    '/storefront/shop/orders',
    '/inventory/store/shop',
    '/learn/parent-links',
    '/pay/dashboard',
    '/lettin/spaces',
    '/tasks/shared/7',
    '/mail/not-available',
    '/about',
    '/account/settings',
    '/shared/7',
    '/wiki/s/7',
  ];
  for (const path of single) {
    const place = placeOf(at(path));
    assert.equal(place?.workspace, null, path);
    // It means that one page, not whatever the app shows at the moment.
    assert.equal(place?.deep, true, path);
  }
  for (const path of ['/w2', '/forms/w2', '/learn/w2/courses', '/tasks/w2'])
    assert.equal(placeOf(at(path))?.workspace, 'w2', path);
});

test('no page of a web app is taken for a workspace', () => {
  const apps = new URL('../../../', import.meta.url);
  const found: string[] = [];
  /** Names the pages beside `[wsId]`, through folders that add no address. */
  const walk = (app: string, folder: URL) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const { name } = entry;
      if (!entry.isDirectory()) continue;
      const inside = new URL(`${encodeURIComponent(name)}/`, folder);
      if (name === '[locale]' || /^\(.*\)$/.test(name)) walk(app, inside);
      else if (!/^[[_.]/.test(name) && hasPage(inside))
        found.push(app ? `/${app}/${name}` : `/${name}`);
    }
  };
  const hasPage = (folder: URL): boolean =>
    readdirSync(folder, { withFileTypes: true }).some((entry) =>
      entry.isDirectory()
        ? hasPage(new URL(`${encodeURIComponent(entry.name)}/`, folder))
        : /^page\.\w+$/.test(entry.name)
    );
  for (const app of ['', ...APEX_APPS]) {
    const names = [`${app || 'web'}/src/app/`, `${app}-app/src/app/`];
    for (const name of names) {
      const folder = new URL(name, apps);
      if (existsSync(folder)) walk(app, folder);
    }
  }
  assert.ok(found.includes('/lettin/worlds') && found.length > 100);
  const mistaken = found.filter((path) => placeOf(at(path))?.workspace);
  assert.deepEqual(mistaken, []);
});

test('a visited app comes back without loading, where it was left', async () => {
  const { apps, front, click, pages, waiting } = setUp();
  const home = front();
  await click(launch('/finance/personal'));
  const finance = front();
  assert.notEqual(finance, home);
  finance.moveTo(at('/finance/personal/transactions?page=3'));
  await click(launch('/personal'));
  assert.equal(front(), home);
  assert.equal(home.loads.length, 1);
  await click(launch('/finance/personal'));
  assert.equal(front(), finance);
  assert.deepEqual(finance.loads, [launch('/finance/personal')]);
  assert.equal(apps.size, 2);
  assert.equal(pages.length, 2);
  assert.deepEqual(waiting, [true, false]);
});

test('the old app stays in front until the new one has drawn', async () => {
  const { apps, front, pages, waiting } = setUp();
  const home = front();
  assert.ok(apps.navigate(home, launch('/drive/personal')));
  assert.equal(front(), home);
  assert.deepEqual(waiting, [true]);
  await pages[1]?.draw();
  assert.equal(front(), pages[1]);
});

test('a second click wins over a slower first one', async () => {
  const { apps, front, pages } = setUp();
  const home = front();
  apps.navigate(home, launch('/drive/personal'));
  apps.navigate(home, launch('/finance/personal'));
  await pages[1]?.draw();
  assert.equal(front(), home);
  await pages[2]?.draw();
  assert.equal(front(), pages[2]);
});

test('a link to one exact page loads it in the kept app', async () => {
  const { front, click } = setUp();
  await click(launch('/finance/personal'));
  const finance = front();
  await click(launch('/personal'));
  await click(at('/finance/personal/transactions/7'));
  assert.equal(front(), finance);
  assert.equal(finance.loads.at(-1), at('/finance/personal/transactions/7'));
});

test('signing out closes every kept app and reloads the one in front', async () => {
  const { apps, front, click, pages } = setUp();
  await click(launch('/finance/personal'));
  await click(launch('/drive/personal'));
  apps.identityUnknown();
  apps.identitySettled(null, anna);
  assert.deepEqual(
    pages.map(({ closed }) => closed),
    [true, true, false]
  );
  assert.equal(front().reloads, 1);
  assert.equal(apps.size, 1);
});

test('another account, session or assurance level closes every kept app', async () => {
  for (const next of [
    ben,
    { ...anna, session: '9/aal1' },
    { ...anna, session: '1/aal2' },
  ]) {
    const { apps, front, click, pages } = setUp();
    await click(launch('/finance/personal'));
    apps.identitySettled(next, anna);
    assert.equal(pages[0]?.closed, true);
    assert.equal(front().reloads, next.person === anna.person ? 0 : 1);
  }
});

test('no kept page is shown while the sign-in is unknown or unreadable', async () => {
  for (const unreadable of [false, true]) {
    const { apps, front, click, pages } = setUp();
    await click(launch('/finance/personal'));
    apps.identityUnknown();
    if (unreadable) apps.identitySettled(undefined, anna);
    assert.equal(apps.navigate(front(), launch('/personal')), false);
    assert.equal(front(), pages[1]);
    assert.equal(front().reloads, 0);
  }
});

test('a renewed sign-in of the same session keeps the apps', async () => {
  const { apps, click, pages } = setUp();
  await click(launch('/finance/personal'));
  apps.identityUnknown();
  apps.identitySettled({ ...anna }, anna);
  await click(launch('/personal'));
  assert.equal(apps.active, pages[0]);
  assert.equal(pages[0]?.closed, false);
});

test('a page loaded under an older sign-in is never shown again', async () => {
  const { apps, front, pages } = setUp();
  apps.navigate(front(), launch('/finance/personal'));
  apps.identitySettled(ben, anna);
  await pages[1]?.draw();
  assert.equal(pages[1]?.closed, true);
  assert.equal(front(), pages[0]);
});

test('another workspace closes every kept app', async () => {
  const inside = setUp();
  await inside.click(launch('/finance/personal'));
  await inside.click(at('/finance/w2'));
  assert.equal(inside.pages[0]?.closed, true);
  assert.equal(inside.apps.size, 1);

  const across = setUp();
  await across.click(launch('/finance/personal'));
  await across.click(launch('/drive/w2'));
  assert.equal(across.pages[0]?.closed, true);
  assert.equal(across.apps.size, 1);
});

test('a sign-in page in front closes every kept app', async () => {
  const { apps, front, click, pages } = setUp();
  await click(launch('/finance/personal'));
  front().moveTo(at('/login'));
  apps.arrived(front(), true);
  assert.equal(pages[0]?.closed, true);
});

test('leaving Meet closes its page, so the call ends', async () => {
  const { apps, front, click, pages } = setUp();
  await click(launch('/meet/personal'));
  const meet = front();
  assert.equal(pages[0]?.closed, false);
  await click(launch('/personal'));
  assert.equal(front(), pages[0]);
  assert.equal(meet.closed, true);
  assert.equal(apps.size, 1);
});

test('apps make room when memory is short, but unsaved text keeps its page', async () => {
  const { front, click, pages, settle } = setUp();
  await click(launch('/finance/personal'));
  front().unsaved = true;
  for (const app of ['drive', 'calendar', 'mail', 'contacts', 'tasks'])
    await click(launch(`/${app}/personal`));
  await settle();
  assert.deepEqual(
    pages.map(({ closed }) => closed),
    [true, false, true, true, false, false, false]
  );
});

test('an app that made room comes back where it was, with its last look', async () => {
  const { apps, front, click, pages, pictures, settle } = setUp();
  const { look } = front();
  front().moveTo(at('/personal/settings'));
  for (const app of ['finance', 'drive', 'calendar', 'tasks'])
    await click(launch(`/${app}/personal`));
  await settle();
  assert.equal(pages[0]?.closed, true);
  pictures.length = 0;
  apps.open(launch('/personal'));
  assert.equal(pages.at(-1)?.url(), at('/personal/settings'));
  assert.deepEqual(pictures, [look]);
  await pages.at(-1)?.draw();
  assert.equal(front(), pages.at(-1));
  assert.deepEqual(pictures, [look, null]);
});

test('a last look never outlives the sign-in or the workspace', async () => {
  for (const change of [
    (apps: KeptApps) => apps.identitySettled(null, anna),
    (apps: KeptApps) => apps.identitySettled(ben, anna),
    (apps: KeptApps) =>
      apps.identitySettled({ ...anna, session: '9/aal1' }, anna),
    (apps: KeptApps, front: FakePage) => {
      front.moveTo(at('/tasks/w2/tasks'));
      apps.arrived(front, true);
      front.moveTo(at('/tasks/personal/tasks'));
      apps.arrived(front, true);
    },
  ]) {
    const { apps, front, click, pages, pictures, settle } = setUp();
    front().moveTo(at('/personal/settings'));
    for (const app of ['finance', 'drive', 'calendar', 'tasks'])
      await click(launch(`/${app}/personal`));
    await settle();
    assert.equal(pages[0]?.closed, true);
    pictures.length = 0;
    change(apps, front());
    apps.identitySettled(anna);
    apps.arrived(front(), true);
    apps.open(launch('/personal'));
    assert.equal(pages.at(-1)?.url(), launch('/personal'));
    assert.deepEqual(
      pictures.filter((picture) => picture),
      []
    );
  }
});

test('the most used apps load ahead, two at a time, while memory lasts', async () => {
  const ahead = ['chat', 'meet', 'tasks', 'mail', 'drive', 'docs'].map((app) =>
    launch(`/${app}/personal`)
  );
  const { apps, front, pages, settle } = setUp(at('/personal'), ahead);
  const home = front();
  await settle();
  // Nothing competes with the first page.
  assert.equal(pages.length, 1);
  await home.draw();
  await settle();
  // Neither Chat nor Meet may load for nobody.
  assert.equal(pages.length, 3);
  assert.equal(pages[1]?.url(), launch('/tasks/personal'));
  assert.equal(pages[2]?.url(), launch('/mail/personal'));
  for (const page of pages.slice(1, 3)) await page.finishLoading();
  await settle();
  await pages[3]?.finishLoading();
  await settle();
  // None of them may believe that someone sees it.
  assert.deepEqual(
    pages.map(({ hidden }) => hidden),
    [false, true, true, true]
  );
  assert.equal(pages.length, MAX_OPEN_APPS);
  assert.equal(front(), home);
  // Nobody has been there, so "back" does not lead there.
  assert.equal(apps.back(), false);
  assert.ok(apps.navigate(home, launch('/tasks/personal')));
  await pages[1]?.draw();
  assert.equal(front(), pages[1]);
  assert.equal(pages[1]?.loads.length, 1);
  assert.equal(apps.back(), true);
  assert.equal(front(), home);
});

test('only apps that change nothing by loading may load ahead', () => {
  const may = (path: string, visited: boolean) => {
    const place = placeOf(at(path));
    assert.ok(place);
    return mayLoadAhead(place, visited);
  };
  for (const path of ['/personal', '/drive/w1', '/docs/w1', '/apps'])
    assert.equal(may(path, false), true, path);
  // The first visit makes a mailbox or a board.
  for (const path of ['/mail/w1', '/calendar/w1', '/tasks/personal/tasks']) {
    assert.equal(may(path, false), false, path);
    assert.equal(may(path, true), true, path);
  }
  // Colleagues would see the person there, or their messages as read.
  for (const path of [
    '/tasks/w1/tasks',
    '/chat/w1',
    '/meet/personal',
    '/sheets/w1',
  ])
    assert.equal(may(path, true), false, path);
});

test('what loaded ahead goes with the sign-in and the workspace', async () => {
  const ahead = [launch('/tasks/personal'), launch('/mail/personal')];
  for (const next of [null, ben]) {
    const { apps, front, pages, settle } = setUp(at('/personal'), ahead);
    await front().draw();
    await settle();
    await pages[1]?.finishLoading();
    await settle();
    assert.equal(pages.length, 3);
    apps.identityUnknown();
    await settle();
    apps.identitySettled(next, anna);
    assert.deepEqual(
      pages.map(({ closed }) => closed),
      [false, true, true]
    );
  }
  const { apps, front, pages, settle } = setUp(at('/personal'), ahead);
  await front().draw();
  await settle();
  await pages[1]?.finishLoading();
  front().moveTo(at('/w2'));
  apps.arrived(front(), true);
  assert.equal(pages[1]?.closed, true);
});

test('an app that sends the person elsewhere does not stay loaded', async () => {
  const ahead = [launch('/tasks/personal')];
  const { apps, front, pages, settle } = setUp(at('/personal'), ahead);
  await front().draw();
  await settle();
  pages[1]?.moveTo(at('/finance/personal'));
  await pages[1]?.finishLoading();
  await settle();
  assert.equal(pages[1]?.closed, true);
  assert.equal(pages.length, 2);
  assert.equal(apps.size, 1);
});

test('no app loads ahead during a call or once the window is gone', async () => {
  const ahead = [launch('/tasks/personal')];
  const call = setUp(at('/meet/r/abc-defg-hij'), ahead);
  await call.front().draw();
  await call.settle();
  assert.equal(call.pages.length, 1);
  const gone = setUp(at('/personal'), ahead);
  await gone.front().draw();
  gone.apps.stop();
  await gone.settle();
  assert.equal(gone.pages.length, 1);
});

test('resting on a launcher link loads that app ahead, and only that', async () => {
  const { apps, front, click, pages, runTimers } = setUp();
  apps.hover(front(), at('/finance/personal'));
  apps.hover(front(), launch('/meet/personal'));
  apps.hover(front(), launch('/drive/w2'));
  runTimers();
  assert.equal(pages.length, 1);
  apps.hover(front(), launch('/drive/personal'));
  apps.hover(front(), '');
  runTimers();
  assert.equal(pages.length, 1);
  apps.hover(front(), launch('/drive/personal'));
  runTimers();
  assert.equal(pages.length, 2);
  await click(launch('/drive/personal'));
  assert.equal(front(), pages[1]);
  assert.equal(pages[1]?.loads.length, 1);
  runTimers();
  assert.equal(pages[1]?.closed, false);
});

test('only the last link the pointer rested on goes on loading', async () => {
  const { apps, front, pages, runTimers } = setUp();
  apps.hover(front(), launch('/chat/personal'));
  runTimers();
  assert.equal(pages.length, 1);
  apps.hover(front(), launch('/drive/personal'));
  runTimers();
  apps.hover(front(), launch('/mail/personal'));
  runTimers();
  assert.equal(pages[1]?.closed, true);
  await pages[2]?.finishLoading();
  apps.hover(front(), launch('/docs/personal'));
  runTimers();
  assert.equal(pages[2]?.closed, false);
  assert.equal(pages[2]?.hidden, true);
});

const cookie = (claims: object, split?: number) => {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const value = `base64-${part({ access_token: `${part({})}.${part(claims)}.x` })}`;
  const name = 'sb-abc-auth-token';
  const domain = '.tuturuuu.com';
  return split
    ? [
        { name: `${name}.1`, value: value.slice(split), domain },
        { name: `${name}.0`, value: value.slice(0, split), domain },
      ]
    : [{ name, value, domain }];
};

test('the sign-in cookie gives the person and session, whole or in parts', () => {
  const claims = { sub: 'anna', session_id: 's1', aal: 'aal2' };
  const expected = { person: 'anna', session: 's1/aal2' };
  assert.deepEqual(identityOf(cookie(claims)), expected);
  assert.deepEqual(identityOf(cookie(claims, 40)), expected);
  assert.equal(identityOf([]), null);
  assert.equal(identityOf([{ name: 'theme', value: 'dark' }]), null);
  assert.equal(identityOf(cookie(claims, 40).slice(0, 1)), undefined);
  assert.equal(identityOf(cookie({ sub: 'anna' })), undefined);
  const elsewhere = cookie(claims).map((c) => ({
    ...c,
    domain: 'evil.example',
  }));
  assert.equal(identityOf(elsewhere), null);
});

test('an address that leads to an open app leaves one page of it', async () => {
  const { apps, front, pages } = setUp();
  const home = front();
  apps.navigate(home, launch('/tasks/personal'));
  const tasks = pages[1];
  assert.ok(tasks);
  tasks.moveTo(at('/personal'));
  apps.arrived(tasks, true);
  await tasks.draw();
  assert.equal(front(), tasks);
  assert.equal(home.closed, true);
  assert.equal(apps.size, 1);
});

test('going back shows the app used before, while the sign-in holds', async () => {
  const { apps, front, click } = setUp();
  const home = front();
  assert.equal(apps.back(), false);
  await click(launch('/drive/personal'));
  assert.equal(apps.back(), true);
  assert.equal(front(), home);
  apps.identityUnknown();
  assert.equal(apps.back(), false);
});

test('a page in the background can be dropped, the front one cannot', async () => {
  const { apps, front, pages } = setUp();
  const home = front();
  apps.navigate(home, launch('/drive/personal'));
  const drive = pages[1];
  assert.ok(drive && apps.isWanted(drive));
  apps.drop(home);
  assert.equal(home.closed, false);
  apps.drop(drive);
  assert.equal(drive.closed, true);
  assert.equal(apps.isWanted(drive), false);
  await drive.draw();
  assert.equal(front(), home);
});

test('a page is known to stay open only for a switch that keeps it', () => {
  const { apps, front } = setUp(at('/drive/personal'));
  const drive = front();
  assert.equal(apps.staysOpen(drive, launch('/finance/personal')), true);
  assert.equal(apps.staysOpen(drive, at('/drive/personal/x')), false);
  assert.equal(apps.staysOpen(drive, launch('/finance/w2')), false);
  assert.equal(apps.staysOpen(drive, at('/login')), false);
  assert.equal(apps.staysOpen(drive, ''), false);
  drive.moveTo(at('/meet/personal'));
  assert.equal(apps.staysOpen(drive, launch('/finance/personal')), false);
  drive.moveTo(at('/drive/personal'));
  apps.identityUnknown();
  assert.equal(apps.staysOpen(drive, launch('/finance/personal')), false);
});

test('staying on a page while the window closes keeps other unsaved pages', async () => {
  const { apps, front, click } = setUp();
  const home = front();
  await click(launch('/drive/personal'));
  const drive = front();
  await click(launch('/finance/personal'));
  drive.unsaved = true;
  apps.closed(front());
  apps.stayOn(home);
  assert.equal(front(), home);
  assert.equal(drive.closed, false);
  apps.identitySettled(null, anna);
  assert.equal(drive.closed, true);
  assert.equal(home.reloads, 1);
});

test('Meet closes when another app is clicked before it has drawn', async () => {
  for (const [asked, landed] of [
    [launch('/meet/personal'), at('/meet/personal')],
    // Asked for by another address, or still on the way there.
    [launch('/apps'), at('/meet/personal')],
    [launch('/meet/personal'), at('/verify-token')],
  ] as const) {
    const { apps, front, pages } = setUp();
    const home = front();
    apps.navigate(home, asked);
    const meet = pages[1];
    assert.ok(meet);
    meet.moveTo(landed);
    apps.arrived(meet, true);
    assert.equal(meet.closed, false);
    apps.navigate(home, launch('/drive/personal'));
    assert.equal(meet.closed, true, asked);
    await pages[2]?.draw();
    assert.equal(front(), pages[2]);
  }
});

test('a page out of sight closes when it turns into Meet', async () => {
  const { apps, front, click, pages, runTimers } = setUp();
  const home = front();
  await click(launch('/drive/personal'));
  home.moveTo(at('/meet/personal'));
  apps.arrived(home, false);
  assert.equal(home.closed, true);
  apps.hover(front(), launch('/calendar/personal'));
  runTimers();
  const ahead = pages[2];
  assert.ok(ahead);
  ahead.moveTo(at('/meet/personal'));
  apps.arrived(ahead, true);
  assert.equal(ahead.closed, true);
});

test('entering a meeting room keeps the other apps', async () => {
  const { apps, front, click } = setUp(at('/wiki/w1/page'));
  const wiki = front();
  wiki.unsaved = true;
  await click(launch('/meet/personal/meetings'));
  const meet = front();
  assert.notEqual(meet, wiki);
  meet.moveTo(at('/meet/r/abc-defg-hij'));
  apps.arrived(meet, false);
  assert.equal(apps.mustClose(wiki), false);
  assert.equal(wiki.closed, false);
  assert.equal(front(), meet);
});

test('staying on another page lets a call in front go', async () => {
  for (const unsaved of [false, true]) {
    const { apps, front, click, runTimers } = setUp(at('/wiki/w1/page'));
    const wiki = front();
    wiki.unsaved = true;
    await click(launch('/meet/personal/meetings'));
    const meet = front();
    meet.moveTo(at('/meet/r/abc-defg-hij'));
    apps.arrived(meet, false);
    meet.unsaved = unsaved;
    // A new session during the call asks about the page behind it.
    apps.identityUnknown();
    apps.identitySettled({ ...anna, session: '1/aal2' }, anna);
    assert.equal(apps.mustClose(wiki), true);
    apps.stayOn(wiki);
    assert.equal(front(), wiki);
    // With unsaved text it is asked, and closes even without an answer.
    assert.equal(meet.closed, !unsaved);
    assert.equal(apps.mustClose(meet), unsaved);
    runTimers();
    assert.equal(meet.closed, true);
    assert.equal(wiki.closed, false);
  }
});

test('the same click again does not load Meet twice', async () => {
  const { apps, front, pages } = setUp();
  apps.navigate(front(), launch('/meet/personal'));
  assert.ok(apps.navigate(front(), launch('/meet/personal')));
  assert.equal(pages.length, 2);
  await pages[1]?.draw();
  assert.equal(front(), pages[1]);
});

test('leaving Meet from the menu asks first, but never waits for long', async () => {
  const { apps, front, click, pages, runTimers } = setUp();
  await click(launch('/meet/personal'));
  const meet = front();
  meet.unsaved = true;
  apps.open(launch('/personal'));
  assert.equal(front(), pages[0]);
  assert.equal(meet.closed, false);
  assert.equal(apps.mustClose(meet), true);
  runTimers();
  assert.equal(meet.closed, true);

  await click(launch('/meet/personal'));
  const second = front();
  second.unsaved = true;
  apps.open(launch('/personal'));
  apps.stayOn(second);
  runTimers();
  assert.equal(second.closed, false);
  assert.equal(front(), second);
});

test('another workspace asks before an unsaved page closes', async () => {
  for (const leaveTo of [at('/drive/w2'), at('/add-account'), at('/login')]) {
    const { apps, front, click } = setUp(at('/wiki/w1/page'));
    const wiki = front();
    wiki.unsaved = true;
    await click(launch('/drive/w1'));
    const drive = front();
    assert.equal(apps.mustClose(wiki), false);
    // The front page's own question comes first, so nothing closes yet.
    assert.equal(apps.navigate(drive, leaveTo), false);
    assert.equal(apps.mustClose(wiki), false);
    drive.moveTo(leaveTo);
    apps.arrived(drive, true);
    assert.equal(wiki.closed, false, leaveTo);
    assert.equal(apps.mustClose(wiki), true, leaveTo);
    // Not an ordinary kept page until that is answered.
    assert.equal(apps.back(), false);
    assert.equal(apps.navigate(drive, launch('/wiki/w1')), false);
    assert.equal(front(), drive);
    // Staying makes it the page in front, with its text.
    apps.stayOn(wiki);
    assert.equal(front(), wiki);
    assert.equal(apps.mustClose(wiki), false);
    assert.equal(wiki.loads.length, 1);
  }
});

test('a new session of the same person asks, another person does not', async () => {
  for (const [next, closed] of [
    [{ ...anna, session: '1/aal2' }, false],
    [ben, true],
    [null, true],
    [undefined, true],
  ] as const) {
    const { apps, front, click } = setUp();
    const home = front();
    home.unsaved = true;
    await click(launch('/drive/personal'));
    apps.identityUnknown();
    apps.identitySettled(next, anna);
    assert.equal(home.closed, closed);
    if (!closed) assert.equal(apps.mustClose(home), true);
  }
});

test("another person's page is never kept, even if its reload is cut short", async () => {
  const { apps, front, pages } = setUp();
  const home = front();
  apps.identityUnknown();
  apps.identitySettled(ben, anna);
  assert.equal(home.reloads, 1);
  // The old document may still change its own address.
  apps.arrived(home, false);
  apps.identityUnknown();
  apps.identitySettled({ ...ben }, ben);
  assert.equal(apps.staysOpen(home, launch('/drive/personal')), false);
  assert.equal(apps.navigate(home, launch('/drive/personal')), false);
  assert.equal(pages.length, 1);
  apps.arrived(home, true);
  assert.equal(apps.navigate(home, launch('/drive/personal')), true);
});

test('an awaited page is not shown while the sign-in is changing', async () => {
  const { apps, front, pages } = setUp();
  const home = front();
  apps.navigate(home, launch('/drive/personal'));
  const drive = pages[1];
  assert.ok(drive);
  apps.identityUnknown();
  await drive.draw();
  assert.equal(front(), home);
  apps.identitySettled({ ...anna }, anna);
  assert.equal(front(), drive);
  assert.equal(drive.loads.length, 1);
});

test('a page that arrives while the sign-in is changing loads again', async () => {
  const { apps, front, pages } = setUp();
  apps.navigate(front(), launch('/drive/personal'));
  const drive = pages[1];
  assert.ok(drive);
  apps.identityUnknown();
  apps.arrived(drive, true);
  apps.identitySettled({ ...anna }, anna);
  assert.equal(drive.loads.length, 2);
  await drive.draw();
  assert.equal(front(), drive);
});
