import assert from 'node:assert/strict';
import test from 'node:test';
import { appLogo, appSymbol, hasLogo } from '../src/shared/apps/logos.ts';
import {
  BAR_APPS,
  barAddress,
  barAppAt,
  barPageUrl,
  drawnBeside,
  isBarApp,
  savesOf,
} from '../src/main/app-bar.ts';
import { isLauncherLink, placeOf } from '../src/main/app-place.ts';
import { stringsFor } from '../src/main/strings.ts';
import { TOP_ROOM } from '../src/main/window-top.ts';
import type { AppId } from '../src/shared/apps/list.ts';
import { type Pins, readPins } from '../src/shared/apps/pins.ts';
import type { AppRows } from '../src/shared/apps/rows.ts';

test('each button opens its own app, in the workspace now open', () => {
  for (const app of BAR_APPS) {
    const url = barAddress(app, 'team-1');
    assert.ok(isLauncherLink(url), url);
    assert.equal(barAppAt(url), app);
    if (app !== 'meet' && app !== 'apps')
      assert.equal(placeOf(url)?.workspace, 'team-1');
  }
  assert.equal(
    barAddress('calendar', null),
    'https://tuturuuu.com/calendar/personal?source=sidebar-apps'
  );
});

test('the bar names apps from the list and nothing else', () => {
  assert.ok(isBarApp('mail'));
  for (const bad of ['admin', 'toString', '__proto__', '', null, 3, {}])
    assert.equal(isBarApp(bad), false);
});

test('the bar page runs no script and asks for nothing', () => {
  for (const locale of ['en', 'vi']) {
    const text = stringsFor(locale);
    const page = decodeURIComponent(barPageUrl(text, locale, false));
    assert.match(page, /default-src 'none'/);
    assert.doesNotMatch(page, /<script|https?:|url\((?!#)/i);
    for (const app of BAR_APPS)
      assert.ok(page.includes(`data-app="${app}"`) && page.includes(text[app]));
    // Only an app with Lumen inside has its button.
    assert.doesNotMatch(page, /data-app="lumen"/);
    const withLumen = decodeURIComponent(barPageUrl(text, locale, true));
    assert.match(withLumen, /data-app="lumen"/);
    assert.doesNotMatch(withLumen, /<script|https?:|url\((?!#)/i);
    // Settings needs the app's own pages.
    assert.doesNotMatch(withLumen, /data-app="settings"/);
    const withPages = decodeURIComponent(barPageUrl(text, locale, true, true));
    assert.ok(withPages.includes(`<span>${text.settings}</span>`));
    assert.doesNotMatch(withPages, /<script|https?:|url\((?!#)/i);
  }
});

test('the search stands above the apps, and only where the app has one', () => {
  for (const [locale, word] of [
    ['en', 'Search'],
    ['vi', 'Tìm kiếm'],
  ] as const) {
    const pageOf = (hasSearch: boolean) =>
      decodeURIComponent(
        barPageUrl(
          ...([stringsFor(locale), locale, true, true] as const),
          ...([undefined, 2, hasSearch] as const)
        )
      );
    assert.doesNotMatch(pageOf(false), /data-press="search"/);
    const page = pageOf(true);
    const [button = ''] =
      /<button[^>]* data-press="search".*?<\/button>/s.exec(page) ?? [];
    assert.ok(button.includes(`aria-label="${word}"`));
    assert.doesNotMatch(button, /<span|<kbd/);
    assert.doesNotMatch(page, /data-press="auto"/);
    assert.equal(page.match(/data-press="fold"/g)?.length, 1);
    // The key is said once, by the button itself.
    assert.match(button, / aria-keyshortcuts="Meta\+K"/);
    const places = ['class="workspace"', button, 'class="apps"'].map((part) =>
      page.indexOf(part)
    );
    assert.ok(places.every((at) => at >= 0));
    assert.deepEqual(
      places,
      places.toSorted((one, other) => one - other)
    );
    assert.doesNotMatch(page, /<script|https?:|url\((?!#)/i);
  }
});

test('only the pinned apps scroll in a folded sidebar', () => {
  const url = barPageUrl(stringsFor('en'), 'en', true, true);
  const [, before = '', scrolled = '', after = ''] =
    /<div class="apps">(.*)<div class="pins">(.*?)<\/div>(.*?)<\/div>/s.exec(
      decodeURIComponent(url)
    ) ?? [];
  const [first, all, last] = [before, scrolled, after].map((part) =>
    [...part.matchAll(/data-app="([^"]+)"/g)].map(([, app]) => app)
  );
  assert.deepEqual([first, last], [['platform'], ['apps']]);
  assert.equal(all?.length, BAR_APPS.length - 1);
});

test('an app that Tab reaches stops clear of where the list fades', () => {
  const page = decodeURIComponent(barPageUrl(stringsFor('en'), 'en', true));
  const [, room] = /scroll-padding-block: ([\d.]+)rem/.exec(page) ?? [];
  const fades = [...page.matchAll(/--(above|more): ([\d.]+)rem; \}/g)];
  assert.deepEqual(
    fades.map(([, end]) => end),
    ['more', 'above']
  );
  for (const [, end, height] of fades)
    assert.ok(Number(room) >= Number(height), end);
});

test('every app in the bar shows its own logo and symbol', () => {
  const page = decodeURIComponent(barPageUrl(stringsFor('en'), 'en', true));
  const apps = ['lumen', ...BAR_APPS.filter((app) => app !== 'apps')];
  const symbols = apps.map((app) => {
    const name = app;
    assert.ok(hasLogo(name), app);
    const symbol = appSymbol(name);
    const logo = `<i class="logo">${appLogo(name)}</i>`;
    const button = `data-app="${app}" class="">${logo}${symbol}<span>`;
    assert.ok(page.includes(button), app);
    return symbol;
  });
  assert.equal(new Set(symbols).size, apps.length);
});

test('the colours of a logo are its own, and all inside the drawing', () => {
  const logos = appLogo('platform') + appLogo('tasks') + appLogo('lumen');
  const names = [...logos.matchAll(/ id="([^"]+)"/g)].map(([, name]) => name);
  assert.equal(new Set(names).size, 12);
  for (const [, place] of logos.matchAll(/url\(([^)]*)\)/g))
    assert.ok(names.includes(place?.slice(1)), place);
  assert.doesNotMatch(logos, /https?:|data:|href|<image/i);
});

test('a page is told about the bar only while the bar is beside it', () => {
  for (const url of [
    'https://tuturuuu.com/personal',
    'https://meet.tuturuuu.com/',
    'https://tuturuuu.com/calendar/personal',
  ])
    assert.equal(drawnBeside(url, false), 'apps', url);
  for (const url of [
    'https://tuturuuu.com/login',
    'https://tuturuuu.com/finance/verify-token',
    'https://tuturuuu.com/',
    'https://evil.example/personal',
    'data:text/html,offline',
    '',
  ])
    assert.equal(drawnBeside(url, false), '', url);
  // Our own pages may offer Lumen, also where the bar has nothing to mark.
  assert.equal(drawnBeside('https://tuturuuu.com/personal', true), 'apps lab');
  assert.equal(drawnBeside('https://tuturuuu.com/login', true), 'lab');
  assert.equal(drawnBeside('https://evil.example/personal', true), '');
});

test('only Tasks and Calendar hear that the sidebar names their library', () => {
  const isNamed = (word: string) => word === 'team-1';
  const says = (path: string) =>
    drawnBeside(`https://tuturuuu.com${path}`, false, isNamed);
  assert.equal(says('/tasks/team-1'), 'apps library');
  assert.equal(says('/vi/calendar/team-1/settings'), 'apps library');
  for (const path of [
    '/tasks/team-2',
    '/tasks',
    '/team-1',
    '/drive/team-1',
    '/finance/team-1',
  ])
    assert.equal(says(path), 'apps', path);
  assert.equal(says('/login'), '');
  assert.equal(
    drawnBeside('https://evil.example/tasks/team-1', false, isNamed),
    ''
  );
});

test('the bar marks nothing on sign-in pages', () => {
  assert.equal(barAppAt('https://tuturuuu.com/login'), null);
});

test('only an app with something to save says where', () => {
  assert.equal(savesOf('lumen', true), 'mac');
  for (const app of ['platform', 'notes', 'contacts']) {
    assert.equal(savesOf(app, true), 'mac');
    assert.equal(savesOf(app, false), null);
  }
  // A page here only shows what is published online, or leads to the website.
  for (const item of ['worlds', 'storefront'])
    for (const isOwnPage of [true, false])
      assert.equal(savesOf(item, isOwnPage), null, item);
  // The page of Tasks says itself where it saves.
  for (const item of [
    ...['tasks', 'tools', 'lms', 'apps', 'settings', 'user', null],
  ])
    for (const isOwnPage of [true, false])
      assert.equal(savesOf(item, isOwnPage), null, `${item}`);
});

test('the location switcher stands alone without a duplicate footer', () => {
  for (const [locale, words] of [
    ['en', 'Saved on this Mac'],
    ['vi', 'Lưu trên máy này'],
  ] as const) {
    const text = stringsFor(locale);
    const page = decodeURIComponent(barPageUrl(text, locale, true));
    assert.ok(!page.includes(words));
    assert.doesNotMatch(page, /class="saves"/);
    // The choice at the top keeps its own words.
    assert.ok(page.includes(`<span class="here">${text.mac}</span>`));
    assert.notEqual(text.mac, words);
    // What can't open without internet says so on its own page.
    assert.doesNotMatch(page, /internet|có mạng/i);
  }
});

test('nothing in the sidebar moves when an app opens', () => {
  const page = decodeURIComponent(barPageUrl(stringsFor('en'), 'en', true));
  const [, style = ''] = /<style>(.*?)<\/style>/s.exec(page) ?? [];
  // The mark of the open app changes its colours only.
  const [, mark = ''] = /button\[aria-current\] \{([^}]*)\}/.exec(style) ?? [];
  assert.deepEqual(
    [...mark.matchAll(/([\w-]+):/g)].map(([, name]) => name),
    ['background', 'color']
  );
  assert.doesNotMatch(style, /\.saves\b/);
  assert.match(style, /\.foot \{ margin-top: auto;/);
  // The number of the person's row has its room before there is one.
  assert.match(style, /\n\.member b:empty \{ visibility: hidden; \}/);
});

test('folded, the place is its icon, and its words stay for a screen reader', () => {
  const page = decodeURIComponent(barPageUrl(stringsFor('en'), 'en', true));
  const [button = ''] =
    /<button[^>]* class="library".*?<\/button>/s.exec(page) ?? [];
  assert.match(button, /<span class="here">Only on this Mac<\/span>/);
  // Out of sight like every other name, and not taken away.
  assert.match(
    page,
    /\n:root\[data-folded=yes\] button span \{ position: absolute; width: 1px; height: 1px; clip-path: inset\(50%\); \}/
  );
  assert.doesNotMatch(page, /data-folded=yes\] \.library span/);
  // A workspace has its picture there, as large as in the open sidebar. Its
  // name is read out, and the picture adds no word to it.
  assert.match(button, /<img class="online" alt="" draggable="false">/);
  assert.match(
    page,
    /\n\.library img \{ flex: none; width: 1\.25rem; height: 1\.25rem; \}/
  );
  assert.doesNotMatch(page, /data-folded=yes\][^{]*\.library img/);
});

test('folded, the edge of the sidebar meets the title bar in a square corner', () => {
  const page = decodeURIComponent(barPageUrl(stringsFor('en'), 'en', true));
  const [, edge = ''] =
    /data-folded=yes\] nav::after \{([^}]*)\}/.exec(page) ?? [];
  // The title bar ends with its own line, right above.
  assert.match(
    edge,
    new RegExp(
      `inset: var\\(--top-room, ${TOP_ROOM}px\\) 0 0 auto; border-right:`
    )
  );
  assert.doesNotMatch(edge, /radius|border-top/);
});

test('home, the first pinned apps and Apps fill the rows that were chosen', () => {
  const pins = {
    in: [
      ...['tasks', 'calendar', 'chat', 'meet', 'drive'],
      ...['docs', 'forms', 'finance'],
    ] as AppId[],
    out: ['tasks', 'lumen'] as AppId[],
  };
  const shown = (side: keyof Pins, hasLumen = true, rows?: AppRows) => {
    const url = barPageUrl(
      ...([stringsFor('en'), 'en', hasLumen, true, pins, rows] as const)
    );
    const [, grid = ''] =
      /<div class="apps">(.*?)<div class="foot">/s.exec(
        decodeURIComponent(url)
      ) ?? [];
    return [...grid.matchAll(/data-app="([^"]+)" class="(\w*)"/g)]
      .filter(([, , place]) => place === '' || place === side)
      .map(([, app]) => app);
  };
  for (const [rows, count] of [
    [undefined, 4],
    [1, 1],
    [2, 4],
    [3, 7],
    ['all', 8],
  ] as const) {
    const first = pins.in.slice(0, count);
    assert.deepEqual(shown('in', true, rows), ['platform', ...first, 'apps']);
  }
  assert.deepEqual(shown('out'), ['platform', 'tasks', 'lumen', 'apps']);
  // An app without Lumen inside leaves it out.
  assert.deepEqual(shown('out', false), ['platform', 'tasks', 'apps']);
});

test('an old pin of Lumen or Research is Mira in the sidebar', () => {
  for (const locale of ['en', 'vi'])
    for (const saved of [
      { since: 3, out: ['lumen'], in: ['lumen'] },
      { since: 2, out: ['research'], in: ['research'] },
    ]) {
      const page = decodeURIComponent(
        barPageUrl(stringsFor(locale), locale, true, true, readPins(saved))
      );
      for (const side of ['out', 'in']) {
        const [, button = ''] =
          new RegExp(
            `<button type="button" data-app="lumen" class="${side}">(.*?)</button>`,
            's'
          ).exec(page) ?? [];
        assert.match(button, /<span>Mira<\/span>$/, side);
        assert.ok(button.includes(appSymbol('lumen')), side);
      }
    }
});
