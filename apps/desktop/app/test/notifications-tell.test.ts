import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import type { AppWindow } from '../src/main/app-window.ts';
import { followersOf } from './account-store.ts';
import { signIn, website } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});

const { account } = await import('../src/main/active-account.ts');
const { startNotifications } =
  await import('../src/main/notifications/start.ts');
const { setLocked } = await import('../src/main/lock/state.ts');
const followers = followersOf(account);

/** Longer than the app waits for the last event of a sign-in. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 250));

function cookiesOf(person: string) {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = {
    sub: person,
    session_id: person,
    aal: 'aal1',
    exp: Math.floor(Date.now() / 1000) + 3_600,
  };
  const token = `${part({})}.${part(claims)}.x`;
  return [
    {
      name: 'sb-test-auth-token',
      value: `base64-${part({ access_token: token })}`,
    },
  ];
}

const answer = () =>
  Response.json({
    notifications: [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        ws_id: '11111111-1111-4111-8111-111111111111',
        type: 'task_assigned',
        title: 'Example task',
        description: 'Sample details',
        data: {},
        entity_type: 'task',
        entity_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
        read_at: null,
        created_at: '2026-12-26T03:00:00.000Z',
        actor: { display_name: 'Example Person' },
      },
    ],
    count: 1,
  });

/** Signed in, one unread, and a page that writes down when it is told. */
async function running(t: TestContext) {
  const { cookies } = website;
  const web = website as unknown as { fetch?: () => Promise<Response> };
  const before = { fetch: web.fetch, get: cookies.get };
  t.after(async () => {
    setLocked(false);
    followers.quit();
    web.fetch = before.fetch;
    cookies.get = before.get;
    await signIn(null);
  });

  const now = { isHere: false, item: 'notifications', hasPages: true };
  let person = 'anna';
  let log: string[] = [];
  cookies.get = async () => cookiesOf(person);
  web.fetch = async () => answer();
  const appWindow = {
    apps: {
      isOffline: () => false,
      isHere: () => now.isHere,
      workspace: () => null,
    },
    open() {},
  } as unknown as AppWindow;
  const started = startNotifications(() => ({
    appWindow,
    libraries: undefined,
    settings: null,
    pages: now.hasPages
      ? { item: now.item, changed: () => void log.push('told') }
      : null,
  }));
  started.unread.onUnread(() => void log.push('count'));
  await settled();
  assert.equal(started.unread.unread(), 1);

  return {
    now,
    started,
    /** What `run` causes at once. */
    during(run: () => void): string[] {
      log = [];
      run();
      return log;
    },
    /** What still comes until everything is quiet again. */
    async later(): Promise<string[]> {
      log = [];
      await settled();
      return log;
    },
    becomes(next: string) {
      person = next;
      cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
    },
    here(isHere: boolean) {
      now.isHere = isHere;
      started.changed();
    },
  };
}

test('the page of Notifications is told, and only after the store is empty', async (t) => {
  const app = await running(t);

  assert.deepEqual(
    app.during(() => setLocked(true)),
    ['count', 'told'],
    'a lock'
  );
  assert.deepEqual(
    app.during(() => setLocked(false)),
    ['told'],
    'an unlock'
  );
  assert.deepEqual(await app.later(), ['count']);

  assert.deepEqual(
    app.during(() => app.here(true)),
    ['told'],
    'only on this Mac'
  );
  assert.deepEqual(
    app.during(() => app.here(false)),
    ['told'],
    'online again'
  );
  // The number is that of the account, wherever the apps open.
  assert.deepEqual(await app.later(), []);
  assert.equal(app.started.unread.unread(), 1);

  assert.deepEqual(
    app.during(() => app.becomes('ben')),
    ['count', 'told'],
    'another person'
  );
  assert.deepEqual(await app.later(), ['told', 'count'], 'known by now');
  assert.equal(app.started.unread.unread(), 1);
});

test('no other page is told, so none of them asks its server again', async (t) => {
  const app = await running(t);
  for (const item of ['apps', 'home', 'tasks', '']) {
    app.now.item = item;
    const seen = [
      ...app.during(() => app.here(true)),
      ...app.during(() => app.here(false)),
      ...(await app.later()),
      ...app.during(() => setLocked(true)),
      ...app.during(() => setLocked(false)),
      ...(await app.later()),
      ...app.during(() => app.becomes(`person-${item}`)),
      ...(await app.later()),
    ];
    // The count itself went away and came back each time, as before.
    assert.deepEqual(seen, Array(4).fill('count'), `the page "${item}"`);
  }
});

test('an app without pages follows a lock as well', async (t) => {
  const app = await running(t);
  app.now.hasPages = false;
  assert.deepEqual(
    app.during(() => setLocked(true)),
    ['count']
  );
  assert.equal(app.started.unread.unread(), null);
  assert.deepEqual(
    app.during(() => app.here(true)),
    []
  );
});
