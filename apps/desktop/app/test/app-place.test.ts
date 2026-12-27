import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  APEX_APPS,
  isLauncherLink,
  mayLoadAhead,
  placeOf,
} from '../src/main/app-place.ts';
import { identityOf } from '../src/main/identity.ts';
import { at, launch } from './fake-pages.ts';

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
  for (const path of ['/lms', '/en/lms', '/vi/lms'])
    assert.deepEqual(place(at(path)), ['lms', null, false], path);
  assert.deepEqual(
    place(at('/personal?settingsDialog=open&settingsTab=profile')),
    ['platform', 'personal', true]
  );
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
    '/git/example/platform',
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

test('only apps that change nothing by loading may load ahead', () => {
  const may = (path: string, visited: boolean) => {
    const place = placeOf(at(path));
    assert.ok(place);
    return mayLoadAhead(place, visited);
  };
  for (const path of ['/drive/w1', '/docs/w1', '/finance/w1', '/apps'])
    assert.equal(may(path, false), true, path);
  // The first visit sets something up: a mailbox, a board, a subscription.
  for (const path of [
    '/personal',
    '/contacts/w1',
    '/mail/w1',
    '/calendar/w1',
    '/chat/w1',
    '/tasks/personal/tasks',
  ]) {
    assert.equal(may(path, false), false, path);
    assert.equal(may(path, true), true, path);
  }
  // Colleagues would see the person there, or the microphone would open.
  for (const path of ['/tasks/w1/tasks', '/meet/personal', '/sheets/w1'])
    assert.equal(may(path, true), false, path);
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
