import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { appAddress } from '../src/main/apps/address.ts';
import { comesHome, isMiraLink } from '../src/main/own-links.ts';
import { APP_IDS, PART_IDS } from '../src/shared/apps/list.ts';
import { isAvailable } from '../src/shared/apps/native-availability.ts';
import { withBoth } from './covers-help.ts';
import type { FakeContents } from './fake-electron.ts';
import { at, launch, sidebar, tick } from './window-help.ts';

const TEAM = '11111111-1111-4111-8111-111111111111';
/** Every address of the website's page of Mira. */
const MIRA = [
  ...['/mira', '/en/mira', '/vi/mira', '/mira/', '/mira?source=sidebar-apps'],
  ...['/rewise', '/en/rewise', '/vi/rewise', '/rewise?utm_source=mail'],
].map(at);
/** These may mean one older chat, which only the website has. */
const OLDER = [
  ...['/rewise/personal/c/1', '/vi/rewise/c/1', '/mira/c/1'],
  ...['/mira?chat=1', '/rewise?id=1', '/mira#1'],
].map(at);

test('only the exact page of Mira on our website is meant', () => {
  for (const url of MIRA) assert.ok(isMiraLink(url), url);
  for (const url of [
    ...OLDER,
    ...['/miracle', '/chat/mira', '/tasks/personal/mira', '/'].map(at),
    'https://evil.example/mira',
    'http://tuturuuu.com/mira',
    'https://tuturuuu.com:8443/mira',
    'https://name@tuturuuu.com/mira',
    'https://tuturuuu.com.evil.example/mira',
    'https://meet.tuturuuu.com/mira',
    'mira',
    '',
  ])
    assert.equal(isMiraLink(url), false, url);
});

test('only a link that comes to another Home is meant', () => {
  const drive = at('/drive/personal');
  for (const to of ['/personal', '/vi/personal', `/${TEAM}`])
    assert.ok(comesHome(drive, at(to)), to);
  assert.ok(comesHome(at(`/${TEAM}`), at('/personal')));
  for (const [from, to] of [
    // There already, on the way of a sign-in, or not a Home.
    ['/personal', '/personal?source=sidebar-apps'],
    ['/login', '/personal'],
    ['/onboarding', '/personal'],
    ['/drive/personal', '/personal/settings'],
    ['/drive/personal', '/personal?settingsDialog=profile'],
    ['/drive/personal', '/about'],
    ['/drive/personal', '/mira'],
  ] as const)
    assert.equal(comesHome(at(from), at(to)), false, `${from} ${to}`);
});

test('no app that can be opened has the page of Mira as its address', () => {
  for (const app of [...APP_IDS, ...PART_IDS])
    if (app !== 'lumen' && isAvailable(app))
      assert.equal(isMiraLink(appAddress(app, 'w1')), false, app);
});

/** The website changed its address without a load. */
const goInPage = (page: FakeContents, url: string) => {
  page.url = url;
  page.history.push(url);
  page.emit('did-navigate-in-page', {}, url, true);
};

type Window = Awaited<ReturnType<typeof withBoth>>;
const from = (url: string) => ({ url, referrer: { url: at('/personal') } });
/** Every way on which somebody can come to an address in the app. */
const WAYS: Record<string, (out: Window, url: string) => void> = {
  'an app, chosen in the list, the sidebar or the search': ({ app }, url) =>
    app.apps.openWeb(url),
  'a row or a button on Home': ({ app }, url) => app.openAt(url, false),
  'a row that means exactly this page': ({ app }, url) => app.openAt(url, true),
  'a link from outside': ({ app }, url) => app.open(url),
  'a link in a page': ({ page }, url) => page(0).click(url),
  'a link in a page, without a load': ({ page }, url) => {
    goInPage(page(0), at('/personal/members'));
    goInPage(page(0), url);
  },
  'a link in a page that opens a new window': ({ page }, url) => {
    const open = page(0).newWindow as unknown as (asked: object) => object;
    open(from(url));
  },
};

for (const [way, go] of Object.entries(WAYS)) {
  test(`${way}: Mira opens in the app`, async (t) => {
    for (const url of MIRA)
      await t.test(url, async (t) => {
        const out = await withBoth(t);
        go(out, url);
        await tick();
        await tick();
        assert.equal(out.marked().active, 'lumen');
        assert.equal(out.top(), out.lumen.view);
        // Nor is the website's page of Mira left behind it.
        for (const { url: open } of out.web())
          assert.equal(isMiraLink(open), false, open);
      });
  });

  // Such a row stands for an app, which stays as the person has left it.
  if (way === 'a row or a button on Home') continue;
  test(`${way}: an older chat opens on the website`, async (t) => {
    const url = at('/rewise/personal/c/1');
    const out = await withBoth(t);
    go(out, url);
    await tick();
    await tick();
    assert.notEqual(out.marked().active, 'lumen');
    assert.ok(out.web().some((page) => page.url === url));
  });
}

test('the sidebar, by every name of Mira, leads to the app', async (t) => {
  const out = await withBoth(t);
  out.press('lumen');
  await tick();
  assert.equal(out.top(), out.lumen.view);
});

/** With the app's own Home, and Drive of the website in front. */
async function inDrive(t: TestContext) {
  sidebar.home = { isOn: () => true, at() {} };
  t.after(() => {
    sidebar.home = undefined;
  });
  const out = await withBoth(t);
  out.press('drive');
  await tick();
  const drive = out.web().at(-1);
  assert.ok(drive);
  await drive.draw();
  await tick();
  assert.equal(out.front(), drive);
  const isAtOwnHome = () =>
    out.top() === out.pages.view && out.pages.places.at(-1) === '/home';
  assert.equal(isAtOwnHome(), false);
  return { ...out, drive, isAtOwnHome };
}

test('a link to a Home in a page of the website opens the own Home', async (t) => {
  for (const path of ['/personal', `/${TEAM}`]) {
    const loaded = await inDrive(t);
    loaded.drive.click(at(path));
    await tick();
    assert.ok(loaded.isAtOwnHome(), path);
    const quiet = await inDrive(t);
    goInPage(quiet.drive, at('/drive/personal/folder'));
    goInPage(quiet.drive, at(path));
    await tick();
    assert.ok(quiet.isAtOwnHome(), path);
  }
});

test('the button on Home still leads to the Home of the website', async (t) => {
  const { app, front, page, press, isAtOwnHome } = await inDrive(t);
  press('platform');
  await tick();
  assert.ok(isAtOwnHome());
  app.openAt(launch('/personal'), false);
  await tick();
  page(0).ipc.emit('page:shown');
  await tick();
  assert.equal(front(), page(0));
  // What the page does there by itself takes nobody away.
  goInPage(page(0), at('/personal'));
  await tick();
  assert.equal(front(), page(0));
});
