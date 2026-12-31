import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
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
const followers = followersOf(account);

const ID_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const WS_A = '11111111-1111-4111-8111-111111111111';
const ENTITY_TASK = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

const settled = () => new Promise((resolve) => setTimeout(resolve, 250));

function freshAuthCookie(person: string) {
  const part = (obj: object) =>
    Buffer.from(JSON.stringify(obj)).toString('base64url');
  const claims = {
    sub: person,
    session_id: person,
    aal: 'aal1',
    exp: Math.floor(Date.now() / 1000) + 3_600,
  };
  return [
    {
      name: 'sb-test-auth-token',
      value: `base64-${part({ access_token: `${part({})}.${part(claims)}.x` })}`,
    },
  ];
}

function sampleResponse() {
  return Response.json({
    notifications: [
      {
        id: ID_1,
        ws_id: WS_A,
        type: 'task_assigned',
        title: 'Example task',
        description: 'Sample details',
        data: {},
        entity_type: 'task',
        entity_id: ENTITY_TASK,
        read_at: null,
        created_at: '2026-12-26T03:00:00.000Z',
        actor: { display_name: 'Example Person' },
      },
    ],
    count: 1,
  });
}

test('startNotifications counts on this Mac too, wipes on window close, fetches on return, and handles renewal and unreadable cookies', async (t) => {
  const { cookies } = website;
  const webSession = website as unknown as {
    fetch?: (
      url: string | URL | Request,
      init?: RequestInit
    ) => Promise<Response>;
  };
  const origFetch = webSession.fetch;
  const origGet = cookies.get;
  t.after(async () => {
    followers.quit();
    webSession.fetch = origFetch;
    cookies.get = origGet;
    await signIn(null);
  });

  let currentCookies = freshAuthCookie('anna');
  cookies.get = async () => currentCookies;

  let isHere = false;
  let toldPages = 0;
  let lastSignal: AbortSignal | null | undefined;
  let fetchCount = 0;
  let holdPending = true;

  webSession.fetch = async (_url, init = {}) => {
    fetchCount += 1;
    lastSignal = init.signal;
    if (holdPending) return new Promise<Response>(() => {});
    return sampleResponse();
  };

  let appWindow: AppWindow | null = {
    apps: {
      isOffline: () => false,
      isHere: () => isHere,
      workspace: () => null,
    },
    open() {},
  } as unknown as AppWindow;

  const started = startNotifications(() => ({
    appWindow,
    libraries: undefined,
    settings: null,
    pages: {
      item: 'notifications',
      changed() {
        toldPages += 1;
      },
    },
  }));

  await settled();
  assert.equal(fetchCount, 1);
  assert.equal(lastSignal?.aborted, false);

  // The place of the apps changes nothing: the page is told, and no more.
  const toldBefore = toldPages;
  isHere = true;
  started.changed();
  assert.equal(lastSignal?.aborted, false);
  assert.ok(toldPages > toldBefore);

  // Without a window the request is stopped, and the next window asks anew.
  const before = appWindow;
  appWindow = null;
  started.changed();
  assert.equal(lastSignal?.aborted, true);
  assert.equal(started.unread.unread(), null);
  assert.equal(started.unread.unreadByApp(), null);
  holdPending = false;
  appWindow = before;
  started.changed();
  await settled();
  assert.equal(fetchCount, 2);
  assert.equal(started.unread.unread(), 1);
  assert.deepEqual(started.unread.unreadByApp(), [{ app: 'tasks', count: 1 }]);

  // Cookie renewal for the same person brings the count back with one new request.
  cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
  assert.equal(started.unread.unread(), null);
  await settled();
  assert.equal(fetchCount, 3);
  assert.equal(started.unread.unread(), 1);

  // Closing the window immediately wipes memory, and nothing
  // is fetched while no window is open (even on refresh or cookie renewal).
  const seenOnClose: Array<number | null> = [];
  const off = started.unread.onUnread(() => {
    seenOnClose.push(started.unread.unread());
  });
  appWindow = null;
  started.changed();
  assert.deepEqual(seenOnClose, [null]);
  assert.equal(started.unread.unreadByApp(), null);
  off();
  await started.unread.refresh('click');
  cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
  await settled();
  assert.equal(fetchCount, 3);

  // Reopening the window: onHere may fire before appWindow is assigned,
  // followed by changed() once it is set -> count comes back in 1 fetch.
  started.changed();
  assert.equal(fetchCount, 3);
  appWindow = {
    apps: {
      isOffline: () => false,
      isHere: () => false,
      workspace: () => null,
    },
    open() {},
  } as unknown as AppWindow;
  started.changed();
  await settled();
  assert.equal(fetchCount, 4);
  assert.equal(started.unread.unread(), 1);

  // Damaged / unreadable cookie leaves memory empty and reason unsure (not signed-out).
  currentCookies = [{ name: 'sb-test-auth-token', value: 'damaged' }];
  cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
  await settled();
  assert.equal(started.store.reason(), 'unsure');
  assert.equal(started.unread.unread(), null);
});
