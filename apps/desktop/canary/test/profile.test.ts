import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { unreadText } from '../src/shared/profile/words.ts';
import { menuPageUrl } from '../src/main/profile/menu-page.ts';
import type { Member } from '../src/main/bar-view.ts';
import { signInLastsMs } from '../src/main/identity.ts';
import {
  BaseWindow,
  type FakeContents,
  nativeTheme,
  seen,
  View,
  website,
} from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { createProfile, PROFILE_PAGES } =
  await import('../src/main/profile/profile.ts');
const { LEFT_MS } = await import('../src/main/account-renewal.ts');
const { setLocked } = await import('../src/main/lock/state.ts');
const { useLanguage } = await import('../src/main/language.ts');

const PROFILE = 'https://tuturuuu.com/api/v1/users/me/profile';
const UNREAD = 'https://tuturuuu.com/api/v1/notifications/unread-count';
const PLACE = { x: 8, y: 700, width: 200, height: 38 };
const ALL = { news: true, settings: true };
const NOBODY = { name: '', picture: '', unread: null };
const UNKNOWN = { ...NOBODY, name: 'Your account', nameless: true };
const ANNA = { name: 'Anna Lê', picture: '', unread: 2 };
const minutes = (count: number) => count * 60_000;

const settle = async () => {
  for (let i = 0; i < 20; i += 1)
    await new Promise((resolve) => setImmediate(resolve));
};
const json = (value: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(value), init);

/** The cookie of somebody whose sign-in holds for this long. */
const cookieOf = (person: string, lasts = minutes(50)) => {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = {
    ...{ sub: person, session_id: person, aal: 'aal1' },
    exp: (Date.now() + lasts) / 1000,
  };
  return `base64-${part({ access_token: `${part({})}.${part(claims)}.x` })}`;
};

type Asked = { url: string; init: RequestInit };
type Answer = (asked: Asked) => Promise<Response> | Response;
const anna: Answer = ({ url }) =>
  json(
    url === PROFILE
      ? { id: 'anna', display_name: 'Anna Lê', email: 'anna@example.com' }
      : { count: 2 }
  );

/** The row and its menu in a window, with a website that answers like this. */
function open(
  t: test.TestContext,
  answer: Answer = anna,
  options: {
    isOffline?: boolean;
    lasts?: number;
    person?: string;
    here?: boolean;
    hasPages?: boolean;
  } = {}
) {
  const { person = 'anna', lasts, isOffline = false, here = false } = options;
  seen.contents.length = 0;
  const asked: Asked[] = [];
  const { cookies } = website;
  const signedIn = (name: string | null, forMs?: number) => {
    cookies.value = name ? cookieOf(name, forMs) : '';
  };
  signedIn(person, lasts);
  Object.assign(website, {
    fetch: async (url: string, init: RequestInit) => {
      asked.push({ url, init });
      return answer({ url, init });
    },
  });
  const window = new BaseWindow();
  const stage = new View();
  const bar = new View();
  bar.setBounds({ x: 4, y: 20, width: 240, height: 840 });
  const rows: (Member | null)[] = [];
  const opened: string[] = [];
  const now = { library: 'Anna', isHere: false, isFolded: false };
  let focused = 0;
  const profile = createProfile({
    ...{ window, stage, bar },
    show: (row: Member | null) => rows.push(row),
    openWeb: (url: string) => opened.push(url),
    openNews: () => opened.push('news'),
    openNotifications: options.hasPages
      ? () => opened.push('notifications')
      : null,
    openSettings: () => opened.push('settings'),
    now: () => now,
    openLibraries: (at: object) => opened.push(JSON.stringify(at)),
    fold: (isFolded: boolean) => opened.push(isFolded ? 'folded' : 'open'),
    setMode(mode: typeof nativeTheme.themeSource) {
      nativeTheme.themeSource = mode;
      opened.push(mode);
    },
    isOffline: () => isOffline,
    focus: () => {
      focused += 1;
    },
  } as unknown as Parameters<typeof createProfile>[0]);
  profile.chosen(here);
  t.after(() => {
    setLocked(false);
    nativeTheme.themeSource = 'system';
    signedIn(null);
    window.destroy();
    Reflect.deleteProperty(website, 'fetch');
  });
  const is = (name: string) => ({ person: name, session: name });
  const contents = () => seen.contents.at(-1) as FakeContents;
  /** The menu's own page asks for something. */
  const say = (
    word: unknown,
    from: object = contents().mainFrame,
    ...top: unknown[]
  ) =>
    contents().ipc.emit('profile:choose', { senderFrame: from }, word, ...top);
  return {
    ...{ asked, contents, is, opened, profile, rows, say, signedIn, stage },
    ...{ now, window, focused: () => focused },
    shown: () => contents().last.get('profile:state')?.[0],
    /** Clicks the row, and the page of the menu arrives. */
    async click() {
      profile.open(PLACE);
      await settle();
      if (seen.contents.length > 0) contents().emit('dom-ready');
    },
  };
}

test('the row waits for its name, and shows it with the number', async (t) => {
  const { asked, is, profile, rows } = open(t);
  profile.belongsTo(is('anna'));
  assert.deepEqual(rows.at(-1), NOBODY);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await settle();
  assert.deepEqual(rows.at(-1), ANNA);
  // Two fixed addresses, only to read, and never on to another one.
  assert.deepEqual(asked.map(({ url }) => url).sort(), [UNREAD, PROFILE]);
  for (const { init } of asked) {
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'include');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.body, undefined);
  }
  profile.belongsTo(null);
  assert.equal(rows.at(-1), null);
});

/** Signs Anna in and waits for whatever comes of it. */
async function after(
  opened: ReturnType<typeof open>
): Promise<Member | null | undefined> {
  opened.profile.belongsTo(opened.is('anna'));
  await new Promise((resolve) => setTimeout(resolve, 5));
  await settle();
  return opened.rows.at(-1);
}

test('an answer about another person is thrown away', async (t) => {
  const row = await after(
    open(t, ({ url }) =>
      json(url === PROFILE ? { id: 'ben', display_name: 'Ben' } : { count: 5 })
    )
  );
  assert.deepEqual(row, UNKNOWN);
});

test('an answer for somebody who has left is thrown away', async (t) => {
  const answers: ((answer: Response) => void)[] = [];
  const opened = open(
    t,
    () => new Promise<Response>((resolve) => answers.push(resolve))
  );
  await after(opened);
  assert.equal(answers.length, 2);
  // Only the cookie has changed; the window has not heard of it.
  opened.signedIn('ben');
  for (const answer of answers)
    answer(json({ id: 'anna', display_name: 'Anna Lê', count: 2 }));
  await settle();
  assert.deepEqual(opened.rows.at(-1), UNKNOWN);
});

for (const [name, change] of [
  ['signing out', (now) => now.profile.belongsTo(null)],
  ['another person', (now) => now.profile.belongsTo(now.is('ben'))],
  ['the lock', () => setLocked(true)],
  ['a change of the sign-in', (now) => now.profile.unsure()],
] as [string, (now: ReturnType<typeof open>) => void][])
  test(`${name} stops the question that is open`, async (t) => {
    const stopped: boolean[] = [];
    const opened = open(
      t,
      ({ init }) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            stopped.push(true);
            reject(new Error('Stopped'));
          });
        })
    );
    await after(opened);
    assert.equal(opened.asked.length, 2);
    change(opened);
    await settle();
    assert.equal(stopped.length, 2);
    assert.ok(opened.rows.every((row) => !row?.unread));
  });

test('nothing of the person stays after signing out or locking', async (t) => {
  for (const leave of ['out', 'lock']) {
    const opened = open(t);
    const { click, contents, profile, rows, stage } = opened;
    assert.equal((await after(opened))?.name, 'Anna Lê');
    await click();
    const menu = contents();
    assert.equal(stage.children.length, 1);
    if (leave === 'out') profile.belongsTo(null);
    else setLocked(true);
    assert.equal(stage.children.length, 0, leave);
    assert.equal(menu.destroyed, true, leave);
    assert.deepEqual(rows.at(-1), leave === 'out' ? null : NOBODY);
    setLocked(false);
  }
});

test('a sign-in that changes hides the person at once', async (t) => {
  const opened = open(t);
  const { click, is, profile, rows, stage } = opened;
  await after(opened);
  await click();
  profile.unsure();
  assert.deepEqual(rows.at(-1), NOBODY);
  assert.equal(stage.children.length, 0);
  await click();
  assert.equal(stage.children.length, 1);
  assert.equal((opened.shown() as { name: string }).name, 'Your account');
  // It was only renewed, so the same name is back without another question.
  profile.belongsTo(is('anna'));
  assert.deepEqual(rows.at(-1), ANNA);
  assert.equal(opened.asked.length, 2);
  // Nothing of the one person is there for the other, not for a moment.
  const before = rows.length;
  profile.belongsTo(is('ben'));
  for (const row of rows.slice(before)) assert.deepEqual(row, NOBODY);
  assert.ok(rows.length > before);
});

/** Never answers, and only gives up when nobody waits any more. */
const silent: Answer = ({ init }) =>
  new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(new Error('Stopped')));
  });

test('a menu without a name stays open while the sign-in is renewed', async (t) => {
  const opened = open(t, silent);
  const { click, is, profile, stage } = opened;
  await after(opened);
  await click();
  profile.unsure();
  assert.equal(stage.children.length, 1);
  profile.belongsTo(is('anna'));
  assert.equal(stage.children.length, 1);
  profile.open(PLACE);
  // The click comes in the middle of it.
  profile.unsure();
  profile.open(PLACE);
  profile.belongsTo(is('anna'));
  await settle();
  opened.contents().emit('dom-ready');
  assert.equal(stage.children.length, 1);
  assert.equal((opened.shown() as { name: string }).name, 'Your account');
  // It was opened for Anna, so it is not there for anybody else.
  for (const next of [is('ben'), undefined, null]) {
    if (!profile.isOpen()) await click();
    assert.equal(stage.children.length, 1);
    profile.unsure();
    profile.belongsTo(next);
    assert.equal(stage.children.length, 0, String(next));
  }
});

/**
 * Lets the time pass at once, and says how much was asked by then. The clock
 * may be `behind` the timers.
 */
function clock(t: test.TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = Math.ceil(performance.now());
  t.mock.method(performance, 'now', () => now);
  return async (ms: number, asked: Asked[], behind = 0) => {
    now += ms - behind;
    t.mock.timers.tick(ms);
    await settle();
    return asked.length;
  };
}
const broken: Answer = () => json({}, { status: 500 });

test('while the name is missing, it is asked for again soon', async (t) => {
  const wait = clock(t);
  let answer = silent;
  const { asked, is, profile } = open(t, (question) => answer(question));
  profile.belongsTo(is('anna'));
  assert.equal(await wait(0, asked), 2);
  // The renewal ended the question, so the next one does not wait for long.
  profile.unsure();
  profile.belongsTo(is('anna'));
  assert.equal(await wait(1_000, asked), 2);
  answer = broken;
  assert.equal(await wait(1_000, asked), 4);
  // Without an answer the pause grows.
  assert.equal(await wait(29_000, asked), 4);
  assert.equal(await wait(1_000, asked), 6);
  assert.equal(await wait(59_000, asked), 6);
  answer = anna;
  assert.equal(await wait(1_000, asked), 8);
  assert.equal(await wait(minutes(4), asked), 8);
});

test('a renewed sign-in asks soon for a name that the old one did not bring', async (t) => {
  const wait = clock(t);
  const { asked, is, profile } = open(t, broken);
  profile.belongsTo(is('anna'));
  assert.equal(await wait(0, asked), 2);
  profile.unsure();
  profile.belongsTo(is('anna'));
  assert.equal(await wait(1_000, asked), 2);
  assert.equal(await wait(1_000, asked), 4);
});

test('a timer that comes a moment early does not end the asking', async (t) => {
  const wait = clock(t);
  const { asked, is, profile } = open(t, broken);
  profile.belongsTo(is('anna'));
  assert.equal(await wait(0, asked), 2);
  assert.equal(await wait(30_000, asked, 1), 2);
  assert.equal(await wait(1, asked), 4);
});

for (const [name, change] of [
  ['while the app is locked', () => setLocked(true)],
  ['once nobody is signed in', ({ profile }) => profile.belongsTo(null)],
  ['with this Mac chosen', ({ profile }) => profile.chosen(true)],
] as [string, (now: ReturnType<typeof open>) => void][])
  test(`a missing name is not asked for again ${name}`, async (t) => {
    const wait = clock(t);
    const opened = open(t, broken);
    opened.profile.belongsTo(opened.is('anna'));
    assert.equal(await wait(0, opened.asked), 2);
    change(opened);
    assert.equal(await wait(30_000, opened.asked), 2);
    assert.equal(await wait(minutes(4), opened.asked), 2);
  });

test('nothing is asked while the app is locked, only afterwards', async (t) => {
  const opened = open(t);
  setLocked(true);
  await after(opened);
  assert.equal(opened.asked.length, 0);
  setLocked(false);
  await settle();
  assert.equal(opened.asked.length, 2);
  assert.equal(opened.rows.at(-1)?.name, 'Anna Lê');
});

test('with this Mac chosen, only the open menu asks the account', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const now = performance.now.bind(performance);
  let later = 0;
  t.mock.method(performance, 'now', () => now() + later);
  const opened = open(t, anna, { here: true });
  const { asked, click, profile, rows, window } = opened;
  /** Everything that asks again by itself, long after the last time. */
  const wait = async () => {
    later += minutes(6);
    window.emit('focus');
    await settle();
    later += minutes(6);
    t.mock.timers.tick(minutes(5));
    await settle();
  };
  // No name is on its way, so other words stand there at once.
  assert.deepEqual(await after(opened), UNKNOWN);
  await wait();
  setLocked(true);
  setLocked(false);
  await settle();
  assert.equal(asked.length, 0);

  await click();
  assert.equal(asked.length, 2);
  assert.deepEqual(rows.at(-1), ANNA);
  await wait();
  assert.equal(asked.length, 2);

  // With the account chosen, each of them asks.
  profile.chosen(false);
  await settle();
  assert.equal(asked.length, 4);
  await wait();
  assert.equal(asked.length, 8);
});

test('nothing is asked in offline mode', async (t) => {
  const opened = open(t, anna, { isOffline: true });
  assert.deepEqual(await after(opened), UNKNOWN);
  assert.equal(opened.asked.length, 0);
});

test('nothing is asked with a sign-in that is about to run out', async (t) => {
  // 90 seconds before the end the website renews it; a question takes up to 10.
  assert.ok(LEFT_MS > 90_000 + 10_000);
  const late = open(t, anna, { lasts: LEFT_MS - 1000 });
  assert.deepEqual(await after(late), UNKNOWN);
  assert.equal(late.asked.length, 0);
  const early = open(t, anna, { lasts: LEFT_MS + 5000 });
  assert.equal((await after(early))?.name, 'Anna Lê');
});

test('how long a sign-in holds is read from its cookie', () => {
  const cookie = (value: string) => [{ name: 'sb-test-auth-token', value }];
  const left = signInLastsMs(cookie(cookieOf('anna', 5000)));
  assert.ok(left > 3000 && left <= 5000);
  assert.equal(signInLastsMs(cookie(cookieOf('anna', -5000))), 0);
  assert.equal(signInLastsMs(cookie('damaged')), 0);
  assert.equal(signInLastsMs([]), 0);
});

test('only a short answer that says yes counts', async (t) => {
  const about = { id: 'anna', display_name: 'Anna Lê' };
  const answers: Record<string, Answer> = {
    // As Electron does it when an address leads on and may not.
    redirect: () => Promise.reject(new TypeError('Redirect')),
    refused: () => json(about, { status: 401 }),
    'too large': () => json({ ...about, bio: 'x'.repeat(300_000) }),
    'no JSON': () => new Response('<html>'),
    'a list': () => json([about]),
  };
  for (const [name, answer] of Object.entries(answers))
    assert.deepEqual(await after(open(t, answer)), UNKNOWN, name);
});

test('an answer that takes too long is given up', async (t) => {
  let stopped = 0;
  const opened = open(t, ({ init }) => {
    init.signal?.addEventListener('abort', () => {
      stopped += 1;
    });
    return new Promise<Response>(() => {});
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  opened.profile.belongsTo(opened.is('anna'));
  t.mock.timers.tick(1);
  await settle();
  assert.equal(opened.asked.length, 2);
  assert.deepEqual(opened.rows.at(-1), NOBODY);
  t.mock.timers.tick(10_000);
  await settle();
  assert.equal(stopped, 2);
  assert.deepEqual(opened.rows.at(-1), UNKNOWN);
});

test('a number that is none is not shown, and none is guessed', async (t) => {
  for (const count of [-1, 1.5, '2', null, undefined, 1e30]) {
    const opened = open(t, (asked) =>
      asked.url === UNREAD ? json({ count }) : anna(asked)
    );
    assert.deepEqual(
      await after(opened),
      { ...ANNA, unread: null },
      String(count)
    );
  }
  assert.deepEqual([null, 0, 1, 99, 100].map(unreadText), [
    ...['', '', '1', '99', '99+'],
  ]);
});

test('a name is one line of text, whatever it holds', async (t) => {
  const html = '<img src=x onerror=alert(1)>';
  const names: [unknown, string][] = [
    [html, html],
    ['Anna\n\u202eLê\u2066', 'Anna Lê'],
    ['a'.repeat(5000), 'a'.repeat(120)],
    ['  ', 'anna@example.com'],
    [7, 'anna@example.com'],
  ];
  for (const [given, name] of names) {
    const opened = open(t, ({ url }) =>
      url === PROFILE
        ? json({ id: 'anna', display_name: given, email: 'anna@example.com' })
        : json({ count: 0 })
    );
    assert.equal((await after(opened))?.name, name);
    await opened.click();
    // It goes to the page as text, and stands in no address.
    assert.equal((opened.shown() as { name: string }).name, name);
    assert.equal(opened.contents().url, menuPageUrl('en', ALL));
  }
  const preload = readFileSync(
    new URL('../src/preload/profile.cts', import.meta.url),
    'utf8'
  );
  assert.match(preload, /textContent = text/);
  // A picture stands in the one image, and only as an address that holds it.
  const bar = readFileSync(
    new URL('../src/preload/bar.cts', import.meta.url),
    'utf8'
  );
  for (const script of [preload, bar]) {
    assert.equal(script.match(/setAttribute\('src'/g)?.length, 1);
    const [, only = ''] = /\nconst PICTURE = \/(.*)\/;\n/.exec(script) ?? [];
    const isPicture = (one: string) => new RegExp(only).test(one);
    for (const kind of ['png', 'jpeg', 'webp'])
      assert.ok(isPicture(`data:image/${kind};base64,AB+/=`), kind);
    for (const bad of [
      ...['', 'https://tuturuuu.com/a.png', 'data:text/html;base64,AAAA'],
      ...['data:image/svg+xml;base64,AAAA', 'data:image/png,AAAA'],
      ...['x data:image/png;base64,AAAA', 'data:image/png;base64,AA"A'],
    ])
      assert.equal(isPicture(bad), false, bad);
  }
  assert.doesNotMatch(preload, /innerHTML|outerHTML|insertAdjacent|\.write\(/);
});

test('the menu stands over the row and says who it is', async (t) => {
  const opened = open(t);
  await after(opened);
  await opened.click();
  assert.deepEqual(opened.shown(), {
    // The row lies at 700 in the bar, which begins at 20. The gap is 8.
    ...{ left: 12, bottom: 860 - 720 + 8 },
    ...{ name: 'Anna Lê', email: 'anna@example.com', initials: 'AL' },
    ...{ unread: '2', unreadLabel: '2 unread' },
    ...{ picture: '', library: 'Anna', isHere: false },
    checked: ['sidebar-open', 'theme-system'],
  });
  const { preferences } = opened.contents();
  assert.equal(preferences.partition, 'app-profile');
  assert.equal(preferences.sandbox, true);
  assert.equal(preferences.contextIsolation, true);
  assert.equal(preferences.nodeIntegration, false);
  // A second click closes it, and so does the keyboard going elsewhere.
  opened.profile.open(PLACE);
  assert.equal(opened.stage.children.length, 0);
  await opened.click();
  assert.equal(opened.stage.children.length, 1);
  opened.contents().emit('blur');
  await new Promise(setImmediate);
  assert.deepEqual([opened.stage.children.length, opened.focused()], [0, 0]);
});

test('another language shows on the row at once, and in the next menu', async (t) => {
  t.after(() => useLanguage(null));
  const opened = open(t, () => new Response('', { status: 500 }));
  assert.deepEqual(await after(opened), UNKNOWN);
  await opened.click();
  useLanguage('vi');
  assert.equal(opened.contents().destroyed, true);
  assert.equal(opened.rows.at(-1)?.name, 'Tài khoản của bạn');
  await opened.click();
  assert.match(decodeURIComponent(opened.contents().url), /vi">.*Đăng xuất/s);
});

test('the menu covers the window, wherever that stands on the screen', async (t) => {
  const opened = open(t);
  const size = { width: 900, height: 480 };
  opened.window.getContentBounds = () => ({ x: 340, y: 210, ...size });
  await after(opened);
  await opened.click();
  const [view] = opened.stage.children;
  assert.deepEqual(view?.getBounds(), { x: 0, y: 0, ...size });
});

test('each entry opens its own page, and nothing else', async (t) => {
  const opened = open(t);
  await after(opened);
  const { notifications, plan, publicProfile, accounts, signOut } =
    PROFILE_PAGES;
  const words = {
    ...{ notifications, plan, publicProfile, accounts, signOut },
    ...{ news: 'news', settings: 'settings' },
    ...{ 'sidebar-open': 'open', 'sidebar-folded': 'folded' },
  };
  for (const word of Object.keys(words)) {
    await opened.click();
    opened.say(word);
    assert.equal(opened.stage.children.length, 0, word);
  }
  assert.deepEqual(opened.opened, Object.values(words));
  for (const url of Object.values(PROFILE_PAGES))
    assert.equal(new URL(url).origin, 'https://tuturuuu.com');
  assert.equal(opened.focused(), Object.keys(words).length);

  // The app ends no sign-in itself; the website does that after its question.
  assert.equal(PROFILE_PAGES.signOut, 'https://tuturuuu.com/logout');
  assert.equal(
    PROFILE_PAGES.publicProfile,
    'https://tuturuuu.com/personal?settingsDialog=open&settingsTab=public_profile'
  );
  assert.equal(PROFILE_PAGES.plan, 'https://tuturuuu.com/personal/billing');
  assert.equal(
    opened.asked.every(({ init }) => init.method === 'GET'),
    true
  );
});

test('Notifications opens in the app where it has pages of its own', async (t) => {
  const opened = open(t, anna, { hasPages: true });
  await after(opened);
  await opened.click();
  opened.say('notifications');
  assert.deepEqual(opened.opened, ['notifications']);
  assert.equal(opened.stage.children.length, 0);
});

test('a theme shows at once, and the menu stays open for another', async (t) => {
  const opened = open(t);
  await after(opened);
  await opened.click();
  const checked = () => (opened.shown() as { checked: string[] }).checked;
  for (const mode of ['dark', 'light', 'system']) {
    opened.say(`theme-${mode}`);
    assert.equal(opened.opened.at(-1), mode);
    assert.deepEqual(checked(), ['sidebar-open', `theme-${mode}`]);
    assert.equal(opened.stage.children.length, 1);
  }
  // Nothing was asked and nothing opened besides.
  assert.deepEqual(opened.opened, ['dark', 'light', 'system']);
  assert.equal(opened.focused(), 0);
});

test('the list of the libraries opens where its entry was', async (t) => {
  const opened = open(t);
  Object.assign(opened.now, { library: 'Lumen', isHere: true, isFolded: true });
  await after(opened);
  for (const [top, y] of [
    [412.4, 412],
    [-9, 0],
    [1e9, 860],
    ...[Number.NaN, '412', null, undefined, {}].map((one) => [one, 0] as const),
  ] as const) {
    await opened.click();
    const { library, isHere, checked } = opened.shown() as Record<
      string,
      unknown
    >;
    assert.deepEqual([library, isHere], ['Lumen', true]);
    assert.deepEqual(checked, ['sidebar-folded', 'theme-system']);
    opened.say('workspace', undefined, top);
    // The menu is gone first: only one is open.
    assert.equal(opened.stage.children.length, 0);
    assert.equal(opened.opened.at(-1), JSON.stringify({ x: 12, y }));
  }
});

test('unknown words are refused', async (t) => {
  const opened = open(t);
  await after(opened);
  await opened.click();
  for (const word of [
    ...['', 'user', 'security', 'theme-', 'theme-matcha', 'sidebar-'],
    ...['https://evil.example', {}, null, 'toString'],
  ])
    opened.say(word);
  assert.deepEqual(opened.opened, []);
  assert.equal(opened.stage.children.length, 1);
});

test('words from another page or a closed menu are refused', async (t) => {
  const opened = open(t);
  await after(opened);
  await opened.click();
  opened.say('signOut', { url: 'https://evil.example' });
  opened.say('signOut', null as unknown as object);
  assert.deepEqual(opened.opened, []);
  const { ipc, mainFrame } = opened.contents();
  opened.contents().emit('blur');
  ipc.emit('profile:choose', { senderFrame: mainFrame }, 'signOut');
  assert.deepEqual(opened.opened, []);
});
