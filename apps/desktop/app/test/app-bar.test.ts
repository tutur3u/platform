import assert from 'node:assert/strict';
import test from 'node:test';
import { appLogo, appSymbol, hasLogo } from '../src/main/app-logos.ts';
import {
  BAR_APPS,
  barAddress,
  barAppAt,
  barPageUrl,
  drawnBeside,
  inkOn,
  isBarApp,
  isPinned,
  PINNED_APPS,
} from '../src/main/app-bar.ts';
import { isLauncherLink, placeOf } from '../src/main/app-place.ts';
import { stringsFor } from '../src/main/strings.ts';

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
    assert.doesNotMatch(page, /<script|https?:|url\(/i);
    for (const app of PINNED_APPS)
      assert.ok(page.includes(`data-app="${app}"`) && page.includes(text[app]));
    // Only an app with Lumen inside has its button.
    assert.doesNotMatch(page, /data-app="lumen"/);
    const withLumen = decodeURIComponent(barPageUrl(text, locale, true));
    assert.match(withLumen, /data-app="lumen"/);
    assert.doesNotMatch(withLumen, /<script|https?:|url\(/i);
  }
});

test('the bar holds only a few apps, and each can be reached when it is low', () => {
  const page = decodeURIComponent(barPageUrl(stringsFor('en'), 'en', true));
  const items = [...page.matchAll(/ data-app="([^"]+)"/g)].map(
    ([, item]) => item
  );
  assert.deepEqual(items, [
    'mac',
    'platform',
    'tasks',
    'calendar',
    'lumen',
    'apps',
    'user',
  ]);
  assert.match(page, /nav \{[^}]*height: 100%;[^}]*overflow-y: auto;/);
  assert.match(page, /button \{[^}]*flex: none;/);
  // The others still open, and no button takes their mark.
  assert.ok(isBarApp('mail') && !isPinned('mail'));
  assert.equal(barAppAt('https://tuturuuu.com/mail/personal/inbox'), 'mail');
});

test('every app in the bar shows its own symbol', () => {
  const page = decodeURIComponent(barPageUrl(stringsFor('en'), 'en', true));
  const apps = ['lumen', ...PINNED_APPS.filter((app) => app !== 'apps')];
  const symbols = apps.map((app) => {
    assert.ok(hasLogo(app), app);
    const symbol = appSymbol(app);
    assert.ok(page.includes(`data-app="${app}" class="">${symbol}<span>`), app);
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

test('the bar hides on sign-in pages and stays readable on any colour', () => {
  assert.equal(barAppAt('https://tuturuuu.com/login'), null);
  assert.equal(inkOn('#1d1a22'), '246 239 244');
  assert.equal(inkOn('#fffbfa'), '38 33 43');
});
