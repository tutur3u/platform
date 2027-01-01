import assert from 'node:assert/strict';
import test from 'node:test';
import { accountWeb, LEFT_MS } from '../src/main/account-renewal.ts';
import { identityOf, signInLastsMs } from '../src/main/identity.ts';
import { NotificationsStore } from '../src/main/notifications/store.ts';
import { activeStore } from './account-store.ts';

const WS = '11111111-1111-4111-8111-111111111111';
const FIRST = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const LATE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const HOUR = 3_600_000;
/** So near the end that the website answers with the next sign-in. */
const NEAR_END = 60_000;
const QUERY = {
  filter: 'unread',
  wsId: null,
  offset: 0,
  refresh: true,
} as const;

const row = (id: string, entity: string) => ({
  id,
  ws_id: WS,
  type: 'task_assigned',
  title: 'Sample task',
  description: null,
  data: null,
  entity_type: 'task',
  entity_id: `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb${entity}`,
  read_at: null,
  created_at: '2026-12-26T03:00:00.000Z',
  actor: null,
});

function signInOf(person: string, lastsMs: number): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Math.floor((Date.now() + lastsMs) / 1000);
  const claims = { sub: person, session_id: person, exp };
  return `base64-${part({ access_token: `x.${part(claims)}.x` })}`;
}

/** The store with the real `accountWeb`, which decides who may renew. */
function harness(lastsMs: number) {
  const now = {
    signIn: signInOf('anna', lastsMs),
    isLocked: false,
    isOffline: false,
    hasNoWindow: false,
    isWatched: true,
    rows: [row(FIRST, '1')],
    /** Holds the answers until somebody calls this. */
    release: null as (() => void) | null,
    holds: false,
  };
  const asked: { url: string; stop: AbortSignal | null }[] = [];
  const cookies = {
    get: async () => [{ name: 'sb-test-auth-token', value: now.signIn }],
  };
  const site = {
    cookies,
    async fetch(url: string, init: RequestInit = {}) {
      asked.push({ url, stop: init.signal ?? null });
      if (now.holds)
        await new Promise<void>((resolve) => {
          now.release = resolve;
        });
      return init.method === 'PATCH'
        ? Response.json({ ok: true })
        : Response.json({ notifications: now.rows, count: now.rows.length });
    },
  };
  const store = new NotificationsStore({
    webFor: accountWeb(activeStore(site), () => now.isOffline),
    person: async () => identityOf(await cookies.get()),
    isLocked: () => now.isLocked,
    isOffline: () => now.isOffline,
    hasWindow: () => !now.hasNoWindow,
    isWatched: () => now.isWatched,
    signIn: () => ({
      endsSoon: async () => signInLastsMs(await cookies.get()) <= LEFT_MS,
      isThere: async () => identityOf(await cookies.get()) !== null,
    }),
    workspaces: () => [{ id: WS, name: 'Personal', personal: true }],
  });
  return { store, now, asked };
}
type Harness = ReturnType<typeof harness>;

async function settled() {
  for (let turn = 0; turn < 10; turn += 1)
    await new Promise((resolve) => setImmediate(resolve));
}

const signedIn = async (h: Harness) => {
  h.store.signInSettled({ person: 'anna', session: 'anna' });
  await settled();
};

test('a look that nobody is there for never renews the sign-in, but the page can', async () => {
  const early = harness(HOUR);
  await signedIn(early);
  assert.equal(early.asked.length, 1);
  assert.equal(early.store.unread(), 1);

  const h = harness(HOUR);
  h.now.isLocked = true;
  await signedIn(h);
  h.now.isLocked = false;
  h.now.isWatched = false;
  h.now.signIn = signInOf('anna', NEAR_END);
  await h.store.refresh();
  assert.equal(h.asked.length, 0);
  assert.equal(h.store.unread(), null);

  assert.equal(await h.store.load(QUERY, () => true), 'later');
  assert.equal(h.asked.length, 0);
  const page = await h.store.load({ ...QUERY, byClick: true }, () => true);
  assert.ok(page && page !== 'later');
  assert.equal(page.items[0]?.id, FIRST);
  await h.store.setRead([FIRST], true, () => true);
  await h.store.markAllRead(null, () => true);
  assert.equal(h.asked.length, 3);
});

const ASKS = {
  load: (h: Harness) => h.store.load(QUERY, () => true),
  setRead: (h: Harness) => h.store.setRead([FIRST], true, () => true),
  markAllRead: (h: Harness) => h.store.markAllRead(null, () => true),
};
const DROPPED = {
  load: null,
  setRead: { updated: [], failed: [FIRST] },
  markAllRead: null,
};
const STOPS: Record<string, (h: Harness) => void> = {
  lock: (h) => {
    h.now.isLocked = true;
    h.store.syncAvailability();
  },
  offline: (h) => {
    h.now.isOffline = true;
    h.store.syncAvailability();
  },
  'a closed window': (h) => {
    h.now.hasNoWindow = true;
    h.store.syncAvailability();
  },
  'a changing sign-in': (h) => h.store.signInChanging(),
  'another person': (h) => {
    h.now.signIn = signInOf('berta', NEAR_END);
    h.store.signInSettled({ person: 'berta', session: 'berta' });
  },
};

for (const name of ['load', 'setRead', 'markAllRead'] as const)
  test(`${name} is not stopped on its way, and its late answer is dropped`, async () => {
    for (const [why, stop] of Object.entries(STOPS)) {
      const h = harness(HOUR);
      await signedIn(h);
      assert.equal(h.store.unread(), 1, why);

      h.now.signIn = signInOf('anna', NEAR_END);
      h.now.rows = [row(LATE, '2')];
      h.now.holds = true;
      const answer = ASKS[name](h);
      await settled();
      assert.equal(h.asked.length, 2, why);
      stop(h);
      await settled();
      assert.equal(h.asked[1]?.stop?.aborted, false, why);

      h.now.release?.();
      assert.deepEqual(await answer, DROPPED[name], why);
      await settled();
      assert.equal(h.asked[1]?.stop?.aborted, false, why);
      // Only for whoever is there now, and that answer is still on its way.
      assert.equal(h.asked.length, why === 'another person' ? 3 : 2, why);
      assert.equal(h.store.unread(), null, why);
      assert.equal(h.store.unreadByApp(), null, why);
      assert.equal(h.store.initialPage(), null, why);
      assert.equal(h.store.targetFor(LATE), null, why);
      h.now.release?.();
      await settled();
    }
  });

test('a late list leaves no group behind after a lock', async () => {
  const h = harness(HOUR);
  await signedIn(h);
  h.now.rows = [row(LATE, '2')];
  h.now.holds = true;
  const answer = h.store.load(QUERY, () => true);
  await settled();
  h.now.isLocked = true;
  h.store.syncAvailability();
  h.now.release?.();
  assert.equal(await answer, null);

  h.now.holds = false;
  h.now.isLocked = false;
  h.now.rows = [row(FIRST, '1')];
  const page = await h.store.load(QUERY, () => true);
  assert.ok(page && page !== 'later');
  assert.equal(page.items[0]?.groupKey, 's1');
});
