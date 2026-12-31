import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import type { AppWindow } from '../src/main/app-window.ts';
import type { Member } from '../src/main/bar-view.ts';
import { followersOf } from './account-store.ts';
import { BaseWindow, seen, signIn, View, website } from './fake-electron.ts';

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
const { createProfile } = await import('../src/main/profile/profile.ts');
const followers = followersOf(account);

const FIVE_MINUTES = 5 * 60_000;
/** Longer than the app waits for the last event of a sign-in. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 250));

const cookieOf = (person: string, lastsMs: number) => {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Math.floor((Date.now() + lastsMs) / 1000);
  const claims = { sub: person, session_id: person, aal: 'aal1', exp };
  const token = `${part({})}.${part(claims)}.x`;
  return `base64-${part({ access_token: token })}`;
};
const unreadRow = (index: number) => ({
  id: `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${index}`,
  ws_id: '11111111-1111-4111-8111-111111111111',
  ...{ type: 'task_assigned', title: 'Example task', description: null },
  ...{ data: null, entity_type: 'task', read_at: null, actor: null },
  entity_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  created_at: '2026-12-26T03:00:00.000Z',
});

test('with only this Mac chosen, the row has the right number before the menu ever opens', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let later = 0;
  const clock = Date.now.bind(Date);
  t.mock.method(Date, 'now', () => clock() + later);
  const { cookies } = website;
  const before = cookies.get;
  let cookie = cookieOf('anna', 3_600_000);
  cookies.get = async () => [{ name: 'sb-test-auth-token', value: cookie }];
  const asked: string[] = [];
  let unread = [unreadRow(1), unreadRow(2)];
  Object.assign(website, {
    fetch: async (url: string) => {
      asked.push(url);
      return Response.json({ notifications: unread, count: unread.length });
    },
  });

  const window = new BaseWindow();
  Object.assign(window, { isVisible: () => !window.hidden });
  const appWindow = {
    window,
    apps: {
      isOffline: () => false,
      isHere: () => true,
      workspace: () => null,
    },
  } as unknown as AppWindow;
  const { unread: source } = startNotifications(() => ({
    ...{ appWindow, libraries: undefined, settings: null, pages: null },
  }));
  const rows: (Member | null)[] = [];
  const profile = createProfile({
    ...{ window, stage: new View(), bar: new View(), unread: source },
    show: (row: Member | null) => rows.push(row),
    ...{ openNews: null, openNotifications: null },
    ...{ openSettings: null, openAccount: null },
    now: () => ({ hasNews: false }),
    isOffline: () => false,
  } as unknown as Parameters<typeof createProfile>[0]);
  t.after(async () => {
    seen.idleState = 'active';
    window.destroy();
    followers.quit();
    cookies.get = before;
    Reflect.deleteProperty(website, 'fetch');
    await signIn(null);
  });

  seen.contents.length = 0;
  profile.chosen(true);
  profile.belongsTo({ person: 'anna', session: 'anna' });
  await settled();
  assert.equal(rows.at(-1)?.unread, 2);
  // Only the list of this account, and nothing else, was asked for.
  assert.equal(asked.length, 1);
  assert.match(asked[0] ?? '', /\/api\/v1\/notifications\?.*unreadOnly=true/);

  const passes = async () => {
    later += FIVE_MINUTES;
    t.mock.timers.tick(FIVE_MINUTES);
    await settled();
  };
  unread = [unreadRow(1)];
  await passes();
  assert.equal(rows.at(-1)?.unread, 1);
  unread = [];
  later += FIVE_MINUTES;
  window.emit('focus');
  await settled();
  assert.equal(rows.at(-1)?.unread, 0);
  assert.equal(asked.length, 3);
  // So far nobody has opened the menu, which would be a page of its own.
  assert.equal(seen.contents.length, 0);

  // Near the end of the sign-in, the timer leaves a Mac alone that nobody uses.
  const away = {
    hidden: () => Object.assign(window, { hidden: true }),
    minimized: () => Object.assign(window, { hidden: false, minimized: true }),
    locked: () => {
      window.minimized = false;
      seen.idleState = 'locked';
    },
  };
  for (const [name, leave] of Object.entries(away)) {
    leave();
    cookie = cookieOf('anna', FIVE_MINUTES + 60_000);
    await passes();
    assert.equal(asked.length, 3, name);
  }
  seen.idleState = 'active';
  cookie = cookieOf('anna', FIVE_MINUTES + 60_000);
  await passes();
  assert.equal(asked.length, 4);
});
