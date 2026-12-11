import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  advanceLedger,
  type LedgerContext,
  type LedgerStore,
  pruneLedger,
  readLedger,
  readMeta,
  windowStart,
} from './activity-ledger.ts';
import { GitHubRateLimited, observeActivity } from './activity-refresh.ts';

const HOUR = 3_600_000;
const sha = (n: number) => n.toString(16).padStart(40, '0');

function memoryLedger(): LedgerContext & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  const store: LedgerStore = {
    get: <T>(key: string) =>
      data.has(key) ? (structuredClone(data.get(key)) as T) : undefined,
    put: (key, value) => void data.set(key, structuredClone(value)),
    delete: (key) => data.delete(key),
    list: <T>({ prefix }: { prefix: string }) =>
      [...data.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => [key, structuredClone(value) as T]),
  };
  return {
    data,
    store,
    commit: (write) => {
      write();
      return true;
    },
  };
}

/**
 * A linear main: commit n is dated n minutes after `origin` and its parent is
 * n - 1. Lists newest first in pages of `size`, like the commits endpoint.
 */
function fakeGitHub(origin: number, size = 3) {
  const calls: string[] = [];
  const redirects: [string, RequestRedirect | undefined][] = [];
  const state = { head: 0, quota: Infinity, failPage: 0 };
  const row = (n: number) => ({
    sha: sha(n),
    commit: {
      message: `feat(tasks): ship change ${n}\n\nbody`,
      committer: { date: new Date(origin + n * 60_000).toISOString() },
      author: { email: 'dev@example.com' },
    },
    author: { login: 'dev' },
    parents: n > 1 ? [{ sha: sha(n - 1) }] : [],
  });
  const fetcher = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    redirects.push([url.hostname, init?.redirect]);
    // The Workers runtime refuses this mode before sending anything.
    if (init?.redirect === 'error')
      throw new TypeError('Invalid redirect value');
    calls.push(url.pathname + url.search);
    if (state.quota-- <= 0)
      return new Response('{}', {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0' },
      });
    if (url.pathname.endsWith('/commits/main'))
      return Response.json(row(state.head));
    if (url.pathname.startsWith('/search/'))
      return Response.json({ total_count: 0, items: [] });
    const target = Number.parseInt(url.searchParams.get('sha') ?? '', 16);
    const since = Date.parse(url.searchParams.get('since') ?? '');
    const page = Number(url.searchParams.get('page'));
    if (page === state.failPage) throw new Error('network down');
    const all = Array.from({ length: target }, (_, i) => target - i).filter(
      (n) => origin + n * 60_000 >= since
    );
    const rows = all.slice((page - 1) * size, page * size).map(row);
    const link = page * size < all.length ? '<next>; rel="next"' : '';
    return Response.json(rows, { headers: { link } });
  };
  return { calls, redirects, state, fetcher: fetcher as typeof fetch };
}

const github = (fetcher: typeof fetch) => (url: string) => fetcher(url);

test('a walk larger than the budget resumes its pinned head across runs', async () => {
  const origin = Date.parse('2026-12-01T00:00:00Z');
  const ledger = memoryLedger();
  const hub = fakeGitHub(origin);
  const since = new Date(origin).toISOString();
  const first = await advanceLedger(
    ledger,
    github(hub.fetcher),
    sha(10),
    since,
    2
  );
  assert.deepEqual(first, { complete: false, pages: 2 });
  assert.deepEqual(readMeta(ledger.store).walk, {
    target: sha(10),
    since,
    page: 3,
    stop: null,
  });
  // Main moves on, but the unfinished walk keeps listing its pinned target.
  const second = await advanceLedger(
    ledger,
    github(hub.fetcher),
    sha(12),
    since,
    2
  );
  // The pinned walk is done, but the ledger does not reach the new head yet.
  assert.deepEqual(second, { complete: false, pages: 2 });
  assert.ok(
    hub.calls.slice(2).every((call) => call.includes(`sha=${sha(10)}`))
  );
  assert.deepEqual(readMeta(ledger.store), { head: sha(10), walk: null });
  const third = await advanceLedger(
    ledger,
    github(hub.fetcher),
    sha(12),
    since,
    2
  );
  assert.deepEqual(third, { complete: true, pages: 1 });
  const { facts, parentsBySha } = readLedger(ledger.store, '2026-12-01');
  assert.equal(facts.length, 12);
  assert.equal(new Set(facts.map((fact) => fact.sha)).size, 12);
  assert.deepEqual(parentsBySha.get(sha(12)), [sha(11)]);
  assert.equal(
    facts.find((f) => f.sha === sha(3))?.subject,
    'feat(tasks): ship change 3'
  );
  // Up to date: no commit page is read.
  const calls = hub.calls.length;
  assert.deepEqual(
    await advanceLedger(ledger, github(hub.fetcher), sha(12), since, 2),
    { complete: true, pages: 0 }
  );
  assert.equal(hub.calls.length, calls);
});

test('a resumed walk is complete only once it reaches the current head', async () => {
  const origin = Date.parse('2026-12-01T00:00:00Z');
  const ledger = memoryLedger();
  const hub = fakeGitHub(origin);
  const since = new Date(origin).toISOString();
  await advanceLedger(ledger, github(hub.fetcher), sha(10), since, 2);
  // Two pages finish the pinned walk and one more reads what landed since.
  assert.deepEqual(
    await advanceLedger(ledger, github(hub.fetcher), sha(12), since, 5),
    { complete: true, pages: 3 }
  );
  assert.deepEqual(readMeta(ledger.store), { head: sha(12), walk: null });
  assert.equal(readLedger(ledger.store, '2026-12-01').facts.length, 12);
});

test('an interrupted run keeps its stored pages and resumes after them', async () => {
  const origin = Date.parse('2026-12-01T00:00:00Z');
  const ledger = memoryLedger();
  const hub = fakeGitHub(origin);
  const since = new Date(origin).toISOString();
  hub.state.failPage = 2;
  await assert.rejects(
    advanceLedger(ledger, github(hub.fetcher), sha(9), since, 5),
    /network down/
  );
  assert.equal(readMeta(ledger.store).walk?.page, 2);
  assert.equal(readLedger(ledger.store, '2026-12-01').facts.length, 3);
  hub.state.failPage = 0;
  const pages = hub.calls.length;
  await advanceLedger(ledger, github(hub.fetcher), sha(9), since, 5);
  assert.match(hub.calls[pages] ?? '', /page=2/);
  assert.equal(readLedger(ledger.store, '2026-12-01').facts.length, 9);
});

test('a superseded slot writes nothing', async () => {
  const origin = Date.parse('2026-12-01T00:00:00Z');
  const ledger = memoryLedger();
  const hub = fakeGitHub(origin);
  await assert.rejects(
    advanceLedger(
      { store: ledger.store, commit: () => false },
      github(hub.fetcher),
      sha(4),
      new Date(origin).toISOString()
    ),
    /superseded/
  );
  assert.equal(ledger.data.size, 0);
});

test('the window starts at Vietnam midnight and old days are pruned', () => {
  const now = Date.parse('2026-12-06T04:00:00Z');
  assert.equal(windowStart(now, 30), '2026-11-06T17:00:00.000Z');
  const ledger = memoryLedger();
  ledger.store.put('ledger:day:2026-11-06', [
    [sha(1), '2026-11-06T01:00:00.000Z', 'old', '', '', []],
  ]);
  ledger.store.put('ledger:day:2026-11-07', [
    [sha(2), '2026-11-06T18:00:00.000Z', 'kept', '', '', []],
  ]);
  pruneLedger(ledger.store, '2026-11-07');
  assert.deepEqual([...ledger.data.keys()], ['ledger:day:2026-11-07']);
});

test('the scheduled observation fits the anonymous budget and defers on quota', async () => {
  const now = Date.parse('2026-12-06T04:00:00Z');
  const origin = Date.parse(windowStart(now, 30));
  const ledger = memoryLedger();
  // 120 commits in pages of 3 is 40 pages; with a budget of 20 the first run
  // stores half of the window and publishes nothing.
  const hub = fakeGitHub(origin);
  hub.state.head = 120;
  const first = await observeActivity(now, undefined, ledger, hub.fetcher, 20);
  assert.equal(first, null);
  assert.equal(hub.calls.length, 21);
  const second = await observeActivity(now, undefined, ledger, hub.fetcher, 20);
  assert.ok(second);
  assert.equal(second.roadmap.commits7d + second.roadmap.commits7dPrev, 0);
  assert.equal(
    second.roadmap.daily?.reduce((sum, count) => sum + count, 0),
    120
  );
  // An hour later two new commits land: one main read, one commit page.
  hub.state.head = 122;
  const before = hub.calls.length;
  const third = await observeActivity(
    now + HOUR,
    second.roadmap.deploys,
    ledger,
    hub.fetcher,
    20
  );
  assert.equal(
    third?.roadmap.daily?.reduce((sum, n) => sum + n, 0),
    122
  );
  const commitPages = hub.calls
    .slice(before)
    .filter((call) => call.includes('/commits?'));
  assert.equal(commitPages.length, 1);
  hub.state.quota = 0;
  await assert.rejects(
    observeActivity(now + 2 * HOUR, undefined, ledger, hub.fetcher, 20),
    GitHubRateLimited
  );
});

test('every request of a full refresh goes to GitHub, as Workers allow', async () => {
  const now = Date.parse('2026-12-06T04:00:00Z');
  const hub = fakeGitHub(Date.parse(windowStart(now, 30)));
  hub.state.head = 6;
  const observation = await observeActivity(
    now,
    undefined,
    memoryLedger(),
    hub.fetcher
  );
  assert.equal(observation?.roadmap.productionSha, null);
  // No request to this zone: from a Worker it would skip Web's route.
  assert.deepEqual(
    [...new Set(hub.redirects.map(([host]) => host))],
    ['api.github.com']
  );
  assert.deepEqual(
    [...new Set(hub.redirects.map(([, mode]) => mode))],
    ['manual']
  );
});
