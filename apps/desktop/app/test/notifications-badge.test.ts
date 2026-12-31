import assert from 'node:assert/strict';
import test from 'node:test';
import { accountWeb, LEFT_MS } from '../src/main/account-renewal.ts';
import { identityOf, signInLastsMs } from '../src/main/identity.ts';
import { NotificationsStore } from '../src/main/notifications/store.ts';
import { activeStore } from './account-store.ts';

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const NEXT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const WS = '11111111-1111-4111-8111-111111111111';
const WS_B = '22222222-2222-4222-8222-222222222222';
const HOUR = 3_600_000;
/** So near the end that the website answers with the next sign-in. */
const NEAR_END = 60_000;
const MINUTE = 60_000;
const WHOLE = {
  filter: 'unread',
  wsId: null,
  offset: 0,
  refresh: true,
} as const;

const row = (id: string) => ({
  ...{ id, ws_id: WS, type: 'task_assigned', title: 'Sample task' },
  ...{ description: null, data: null, entity_type: 'task', actor: null },
  entity_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  read_at: null,
  created_at: '2026-12-26T03:00:00.000Z',
});

function signInOf(person: string, lastsMs: number): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Math.floor((Date.now() + lastsMs) / 1000);
  const claims = { sub: person, session_id: person, exp };
  return `base64-${part({ access_token: `x.${part(claims)}.x` })}`;
}

/**
 * The website and the cookies of one account. Near the end of the sign-in its
 * answer brings the next one, as long as the request was not stopped by then.
 */
function siteOf(person: string, lastsMs: number) {
  const site = {
    signIn: signInOf(person, lastsMs),
    status: 200,
    rows: [row(ID)],
    asked: [] as { url: string; stop: AbortSignal | null }[],
    renewals: 0,
    holds: false,
    release: () => {},
    cookies: {
      get: async (): Promise<{ name: string; value: string }[]> =>
        site.signIn ? [{ name: 'sb-test-auth-token', value: site.signIn }] : [],
    },
    async fetch(url: string, init: RequestInit = {}): Promise<Response> {
      const { signal } = init;
      site.asked.push({ url, stop: signal ?? null });
      const isNear = signInLastsMs(await site.cookies.get()) <= LEFT_MS;
      if (site.holds)
        await new Promise<void>((resolve, reject) => {
          site.release = resolve;
          signal?.addEventListener('abort', () => reject(signal.reason));
        });
      if (site.status !== 200)
        return new Response('{}', { status: site.status });
      if (isNear) {
        site.renewals += 1;
        site.signIn = signInOf(person, HOUR);
      }
      if (init.method === 'PATCH') return Response.json({ ok: true });
      const { searchParams } = new URL(url);
      const from = Number(searchParams.get('offset'));
      const wsId = searchParams.get('wsId');
      const rows = site.rows.filter((one) => !wsId || one.ws_id === wsId);
      return Response.json({
        notifications: rows.slice(from, from + 30),
        count: rows.length,
      });
    },
  };
  return site;
}
type Site = ReturnType<typeof siteOf>;

async function settled() {
  for (let turn = 0; turn < 20; turn += 1)
    await new Promise((resolve) => setImmediate(resolve));
}

/** The real store and the real way to the account, on one Mac. */
function onMac(site: Site) {
  let active = activeStore(site);
  let cookies = site.cookies;
  const now = {
    ...{ isLocked: false, isOffline: false, hasWindow: true },
    ...{ isWatched: true, clock: Date.now() },
  };
  const looked: (number | null)[] = [];
  const store = new NotificationsStore({
    webFor: accountWeb({ store: () => active.store() }, () => now.isOffline),
    person: async () => identityOf(await cookies.get()),
    signIn() {
      const mine = active.store();
      return {
        endsSoon: async () => signInLastsMs(await mine.read()) <= LEFT_MS,
        isThere: async () => identityOf(await mine.read()) !== null,
      };
    },
    isLocked: () => now.isLocked,
    isOffline: () => now.isOffline,
    hasWindow: () => now.hasWindow,
    isWatched: () => now.isWatched,
    looked: () => void looked.push(store.unread()),
    workspaces: () => [
      { id: WS, name: 'Personal', personal: true },
      { id: WS_B, name: 'Studio', personal: false },
    ],
    clock: () => now.clock,
  });
  return {
    ...{ looked, now, store },
    async signsIn(person: string) {
      store.signInSettled({ person, session: person });
      await settled();
    },
    /** What the window hears when somebody turns to another account. */
    turnsTo(other: Site) {
      active.leave();
      active = activeStore(other);
      cookies = other.cookies;
      store.signInChanging();
    },
  };
}

type Mac = ReturnType<typeof onMac>;

const look = async (
  { store, now }: Mac,
  why: 'click' | 'focus' | 'timer',
  after = 5 * MINUTE
) => {
  now.clock += after;
  const done = store.refresh(why);
  await settled();
  return done;
};

test('a new number is there without a click, and the page hears of it', async () => {
  const site = siteOf('anna', HOUR);
  const mac = onMac(site);
  await mac.signsIn('anna');
  assert.equal(mac.store.unreadOf('anna'), 1);
  assert.equal(mac.store.unreadOf('ben'), null);

  for (const why of ['timer', 'focus'] as const) {
    site.rows = [row(ID), row(NEXT)];
    await look(mac, why);
    assert.equal(mac.store.unread(), 2, why);
    site.rows = [row(ID)];
    await look(mac, why);
    assert.equal(mac.store.unread(), 1, why);
  }
  // The same as before is no news.
  mac.looked.length = 0;
  await look(mac, 'timer');
  assert.deepEqual(mac.looked, []);
});

test('a window that comes and goes asks once a minute, and a click asks at once', async () => {
  const site = siteOf('anna', HOUR);
  const mac = onMac(site);
  await mac.signsIn('anna');
  assert.equal(site.asked.length, 1);
  for (let turn = 0; turn < 5; turn += 1) await look(mac, 'focus', 10_000);
  assert.equal(site.asked.length, 1);
  await look(mac, 'focus', 10_000);
  assert.equal(site.asked.length, 2);
  await look(mac, 'click', 0);
  assert.equal(site.asked.length, 3);

  // Several at once are one.
  site.holds = true;
  mac.now.clock += 5 * MINUTE;
  const whys = ['click', 'focus', 'timer', 'click'] as const;
  const all = whys.map((why) => mac.store.refresh(why));
  await settled();
  assert.equal(site.asked.length, 4);
  site.release();
  await Promise.all(all);
  assert.equal(site.asked.length, 4);
});

test('what is read on the page leaves the number at once', async () => {
  const site = siteOf('anna', HOUR);
  site.rows = [row(ID), row(NEXT)];
  const mac = onMac(site);
  await mac.signsIn('anna');
  assert.equal(mac.store.unread(), 2);
  await mac.store.setRead([ID], true, () => true);
  assert.equal(mac.store.unread(), 1);
  await mac.store.markAllRead(null, () => true);
  assert.equal(mac.store.unread(), 0);
  assert.equal(site.asked.length, 3);
});

const many = (count: number, wsId = WS, first = 1) =>
  Array.from({ length: count }, (_, at) => ({
    ...row(`cccccccc-cccc-4ccc-8ccc-${String(first + at).padStart(12, '0')}`),
    ws_id: wsId,
  }));

test('a look leaves a long list as it is, and "Load more" goes on from its end', async () => {
  const site = siteOf('anna', HOUR);
  site.rows = many(90);
  const mac = onMac(site);
  await mac.signsIn('anna');
  const more = async (offset: number) => {
    const page = await mac.store.load(
      { ...WHOLE, offset, byClick: true },
      () => true
    );
    assert.ok(page && page !== 'later');
    return page;
  };
  assert.equal((await more(30)).items.length, 60);
  await look(mac, 'timer');
  assert.equal((await more(60)).items.length, 90);

  // Something new counts at once, and is no gap in the list.
  site.rows = [row(ID), ...site.rows];
  await look(mac, 'focus');
  assert.equal(mac.store.unread(), 91);
  assert.equal(mac.store.initialPage()?.items.length, 90);
  // Once the beginning is everything, nothing old stays.
  site.rows = [row(ID)];
  await look(mac, 'focus');
  assert.equal(mac.store.unread(), 1);
  assert.equal(mac.store.initialPage()?.items.length, 1);
});

test('one that is read further down leaves the number at once', async () => {
  const site = siteOf('anna', HOUR);
  site.rows = many(40);
  const mac = onMac(site);
  await mac.signsIn('anna');
  assert.equal(mac.store.unread(), 40);
  await mac.store.load({ ...WHOLE, filter: 'all', offset: 30 }, () => true);
  const last = site.rows.at(-1)?.id ?? '';
  await mac.store.setRead([last], true, () => true);
  assert.equal(mac.store.unread(), 39);
  // Twice is once.
  await mac.store.setRead([last], true, () => true);
  assert.equal(mac.store.unread(), 39);
  await mac.store.setRead([last], false, () => true);
  assert.equal(mac.store.unread(), 40);
});

test('one that came after the number was counted does not lower it', async () => {
  const site = siteOf('anna', HOUR);
  site.rows = many(5);
  const mac = onMac(site);
  await mac.signsIn('anna');
  site.rows = [row(ID), ...site.rows];
  await mac.store.load({ ...WHOLE, filter: 'all' }, () => true);
  assert.equal(site.asked.length, 2);
  await mac.store.setRead([ID], true, () => true);
  assert.equal(mac.store.unread(), 5);
});

test('a whole workspace that is read is counted again if not all were loaded', async () => {
  const site = siteOf('anna', HOUR);
  site.rows = [...many(20), ...many(20, WS_B, 21)];
  const mac = onMac(site);
  await mac.signsIn('anna');
  assert.equal(mac.store.unread(), 40);
  site.rows = site.rows.slice(0, 20);
  await mac.store.markAllRead(WS_B, () => true);
  await settled();
  assert.equal(mac.store.unread(), 20);
  assert.equal(site.asked.length, 3);
});

test('a look that asks nothing does not hold back the next one', async () => {
  const site = siteOf('anna', HOUR);
  const mac = onMac(site);
  await mac.signsIn('anna');
  site.signIn = signInOf('anna', NEAR_END);
  mac.now.isWatched = false;
  await look(mac, 'timer');
  assert.equal(site.asked.length, 1);
  await look(mac, 'focus', 10_000);
  assert.equal(site.asked.length, 2);
});

test('locked, offline or without a window, nothing is asked and no number stays', async () => {
  for (const stop of [
    { isLocked: true },
    { isOffline: true },
    { hasWindow: false },
  ]) {
    const why = JSON.stringify(stop);
    const site = siteOf('anna', HOUR);
    const mac = onMac(site);
    await mac.signsIn('anna');
    Object.assign(mac.now, stop);
    mac.store.syncAvailability();
    assert.equal(mac.store.unread(), null, why);
    for (const reason of ['timer', 'focus', 'click'] as const)
      await look(mac, reason);
    assert.equal(site.asked.length, 1, why);
  }
});

test('near its end, the sign-in is renewed only while somebody is there', async () => {
  for (const [why, isWatched, isAsked] of [
    ['timer', false, false],
    ['timer', true, true],
    ['focus', false, true],
    ['click', false, true],
  ] as const) {
    const name = `${why}, ${isWatched ? 'in sight' : 'out of sight'}`;
    const site = siteOf('anna', HOUR);
    const mac = onMac(site);
    await mac.signsIn('anna');
    site.signIn = signInOf('anna', NEAR_END);
    mac.now.isWatched = isWatched;
    await look(mac, why);
    assert.equal(site.asked.length, isAsked ? 2 : 1, name);
    assert.equal(site.renewals, isAsked ? 1 : 0, name);
    assert.equal(mac.store.unread(), 1, name);
  }
});

test('near its end, the page and the number renew the sign-in once', async () => {
  const site = siteOf('anna', HOUR);
  const mac = onMac(site);
  await mac.signsIn('anna');
  site.signIn = signInOf('anna', NEAR_END);
  site.holds = true;
  mac.now.clock += 5 * MINUTE;
  const page = mac.store.load(WHOLE, () => true);
  const number = mac.store.refresh('focus');
  await settled();
  // The other one waits, and then leaves with the new sign-in.
  assert.equal(site.asked.length, 2);
  site.holds = false;
  site.release();
  const shown = await page;
  assert.ok(shown && shown !== 'later');
  assert.equal(shown.total, 1);
  await number;
  assert.equal(site.asked.length, 3);
  assert.equal(site.renewals, 1);
});

test('a sign-in that the website has ended does not come back, and its number goes', async () => {
  for (const status of [401, 403]) {
    const site = siteOf('anna', HOUR);
    const mac = onMac(site);
    await mac.signsIn('anna');
    const ended = signInOf('anna', NEAR_END);
    site.signIn = ended;
    site.status = status;
    await look(mac, 'focus');
    assert.equal(site.asked.length, 2, String(status));
    assert.equal(mac.store.unread(), null, String(status));
    // An open page hears nothing of it, so it doesn't ask again either.
    assert.deepEqual(mac.looked, [], String(status));

    // Nobody tries again by themselves, and the cookie is still the old one.
    for (const why of ['timer', 'focus', 'timer'] as const)
      await look(mac, why);
    assert.equal(site.asked.length, 2, String(status));
    assert.equal(site.signIn, ended, String(status));
    assert.equal(site.renewals, 0, String(status));
    await look(mac, 'click');
    assert.equal(site.asked.length, 3, String(status));
    assert.equal(mac.store.unread(), null, String(status));

    // The next sign-in begins anew.
    mac.store.signInChanging();
    Object.assign(site, { status: 200, signIn: signInOf('anna', NEAR_END) });
    await mac.signsIn('anna');
    assert.equal(mac.store.unread(), 1, String(status));
  }
});

test('an open page asks no more than the number does after a refusal', async () => {
  for (const status of [401, 403]) {
    const why = String(status);
    const site = siteOf('anna', HOUR);
    const mac = onMac(site);
    await mac.signsIn('anna');
    await mac.store.load(WHOLE, () => true);
    assert.equal(site.asked.length, 2, why);
    site.signIn = signInOf('anna', NEAR_END);
    site.status = status;
    await look(mac, 'timer');
    assert.equal(site.asked.length, 3, why);
    // The list is still in memory for the page.
    assert.equal(mac.store.initialPage()?.total, 1, why);
    await look(mac, 'focus');
    assert.equal(await mac.store.load(WHOLE, () => true), 'later', why);
    assert.equal(site.asked.length, 3, why);

    const byClick = { ...WHOLE, byClick: true };
    await assert.rejects(mac.store.load(byClick, () => true));
    assert.equal(site.asked.length, 4, why);
    assert.equal(await mac.store.load(WHOLE, () => true), 'later', why);
    assert.equal(site.asked.length, 4, why);

    // Once a click has worked, the number is there again, for any list.
    site.status = 200;
    await mac.store.load({ ...byClick, filter: 'all' }, () => true);
    await settled();
    assert.equal(mac.store.unread(), 1, why);
  }
});

test('whatever is refused on the page ends the looks as well', async () => {
  const click = { ...WHOLE, byClick: true };
  for (const status of [401, 403])
    for (const [name, ask] of [
      ['load', (mac: Mac) => mac.store.load(WHOLE, () => true)],
      ['refresh', (mac: Mac) => mac.store.load(click, () => true)],
      [
        'setRead',
        (mac: Mac) => mac.store.setRead([ID, NEXT], true, () => true),
      ],
      ['markAllRead', (mac: Mac) => mac.store.markAllRead(null, () => true)],
    ] as const) {
      const why = `${name}, ${status}`;
      const site = siteOf('anna', HOUR);
      site.rows = [row(ID), row(NEXT)];
      const mac = onMac(site);
      await mac.signsIn('anna');
      site.signIn = signInOf('anna', NEAR_END);
      site.status = status;
      if (name === 'setRead')
        assert.deepEqual(await ask(mac), { updated: [], failed: [ID, NEXT] });
      else await assert.rejects(Promise.resolve(ask(mac)), why);
      assert.equal(site.asked.length, 2, why);
      assert.equal(mac.store.unread(), null, why);
      for (const reason of ['timer', 'focus'] as const) await look(mac, reason);
      assert.equal(await mac.store.load(WHOLE, () => true), 'later', why);
      assert.equal(site.asked.length, 2, why);
    }
});

test('what waited for a request that was refused is not sent after it', async () => {
  const site = siteOf('anna', HOUR);
  const mac = onMac(site);
  await mac.signsIn('anna');
  site.signIn = signInOf('anna', NEAR_END);
  site.status = 401;
  site.holds = true;
  // Electron reads the cookies in another process.
  const { get } = site.cookies;
  site.cookies.get = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    return get();
  };
  mac.now.clock += 5 * MINUTE;
  const number = mac.store.refresh('focus');
  await settled();
  const page = mac.store.load(WHOLE, () => true);
  await settled();
  assert.equal(site.asked.length, 2);
  site.holds = false;
  site.release();
  await number;
  assert.equal(await page, 'later');
  assert.equal(site.asked.length, 2);
});

test('an open page that nobody sees does not renew the sign-in by itself', async () => {
  const site = siteOf('anna', HOUR);
  const mac = onMac(site);
  await mac.signsIn('anna');
  site.signIn = signInOf('anna', NEAR_END);
  mac.now.isWatched = false;
  assert.equal(await mac.store.load(WHOLE, () => true), 'later');
  assert.equal(site.asked.length, 1);
  assert.equal(mac.store.unread(), 1);
  await mac.store.load({ ...WHOLE, byClick: true }, () => true);
  assert.equal(site.asked.length, 2);
  assert.equal(site.renewals, 1);
});

test('a network that fails keeps the number, and the next look asks again', async () => {
  const site = siteOf('anna', HOUR);
  const mac = onMac(site);
  await mac.signsIn('anna');
  const { fetch } = site;
  site.fetch = () => Promise.reject(new TypeError('No network'));
  await look(mac, 'timer');
  assert.equal(mac.store.unread(), 1);
  site.fetch = fetch;
  site.rows = [];
  await look(mac, 'timer');
  assert.equal(mac.store.unread(), 0);
});

/** Anna's sign-in is being renewed for the number, and no answer is there. */
async function renewing() {
  const site = siteOf('anna', HOUR);
  const mac = onMac(site);
  await mac.signsIn('anna');
  site.signIn = signInOf('anna', NEAR_END);
  site.holds = true;
  void look(mac, 'timer');
  await settled();
  assert.equal(site.asked.length, 2);
  return { mac, site };
}

test('signing out meanwhile leaves no sign-in and no number behind', async () => {
  const { mac, site } = await renewing();
  site.signIn = '';
  mac.store.signInChanging();
  await settled();
  assert.equal(site.asked[1]?.stop?.aborted, true);
  site.release();
  await settled();
  mac.store.signInSettled(null);
  await settled();
  assert.equal(site.signIn, '');
  assert.equal(site.renewals, 0);
  assert.equal(mac.store.unread(), null);
  assert.equal(mac.store.reason(), 'signed-out');
});

test('for another account meanwhile, the answer stays with the first one', async () => {
  const { mac, site } = await renewing();
  const ben = siteOf('ben', HOUR);
  ben.rows = [row(ID), row(NEXT)];
  mac.turnsTo(ben);
  await settled();
  // Anna is still signed in there, so nothing takes her next sign-in away.
  assert.equal(site.asked[1]?.stop?.aborted, false);
  site.release();
  await settled();
  assert.equal(mac.store.unread(), null);
  assert.equal(site.renewals, 1);
  assert.equal(identityOf(await site.cookies.get())?.person, 'anna');
  assert.equal(identityOf(await ben.cookies.get())?.person, 'ben');
  await mac.signsIn('ben');
  assert.equal(mac.store.unread(), 2);
  assert.equal(mac.store.unreadOf('anna'), null);
});

test('a lock or Offline mode meanwhile keeps the next sign-in, but no number', async () => {
  for (const stop of [{ isLocked: true }, { isOffline: true }]) {
    const { mac, site } = await renewing();
    Object.assign(mac.now, stop);
    mac.store.syncAvailability();
    assert.equal(site.asked[1]?.stop?.aborted, false);
    site.release();
    await settled();
    assert.equal(site.renewals, 1);
    assert.equal(mac.store.unread(), null);
    assert.equal(mac.store.initialPage(), null);
  }
});
