import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type LedgerContext,
  type LedgerStore,
  readMeta,
  windowStart,
} from './activity-ledger.ts';
import { GitHubRateLimited, observeActivity } from './activity-refresh.ts';

const sha = (n: number) => n.toString(16).padStart(40, '0');
const NOW = Date.parse('2026-12-06T04:00:00Z');
const ORIGIN = Date.parse(windowStart(NOW, 30));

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
  return { data, store, commit: (write) => (write(), true) };
}

/** Linear main with ETags on the main and search reads; 304s cost no quota. */
function hub(size = 3) {
  const calls: { url: string; headers: Headers }[] = [];
  const state = {
    head: 0,
    quota: 1000,
    remaining: null as number | null,
    searchTotal: 0,
    version: 1,
  };
  let spent = 0;
  const row = (n: number) => ({
    sha: sha(n),
    commit: {
      message: `feat(tasks): ship change ${n}`,
      committer: { date: new Date(ORIGIN + n * 60_000).toISOString() },
      author: { email: 'dev@example.com' },
    },
    author: { login: 'dev' },
    parents: n > 1 ? [{ sha: sha(n - 1) }] : [],
  });
  const fetcher = (async (
    input: string | URL | Request,
    init?: RequestInit
  ) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push({ url: url.pathname + url.search, headers });
    if (url.hostname === 'tuturuuu.com')
      return Response.json({}, { status: 503 });
    const etag = `"v${state.version}-${state.head}-${url.pathname}"`;
    const revalidates =
      url.pathname.endsWith('/commits/main') ||
      url.pathname.startsWith('/search/');
    if (revalidates && headers.get('if-none-match') === etag)
      return new Response(null, { status: 304, headers: { etag } });
    if (spent >= state.quota)
      return new Response('{}', {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0' },
      });
    spent += 1;
    const out: Record<string, string> = { etag };
    if (state.remaining !== null)
      out['x-ratelimit-remaining'] = String(state.remaining);
    if (url.pathname.endsWith('/commits/main'))
      return Response.json(row(state.head), { headers: out });
    if (url.pathname.startsWith('/search/')) {
      const items = Array.from(
        { length: Math.min(100, state.searchTotal) },
        (_, i) => ({
          number: i + 1,
          title: 'feat(tasks): x',
          state: 'closed',
          pull_request: { merged_at: new Date(NOW - 3_600_000).toISOString() },
        })
      );
      return Response.json(
        { total_count: state.searchTotal, items },
        { headers: out }
      );
    }
    const target = Number.parseInt(url.searchParams.get('sha') ?? '', 16);
    const since = Date.parse(url.searchParams.get('since') ?? '');
    const page = Number(url.searchParams.get('page'));
    const all = Array.from({ length: target }, (_, i) => target - i).filter(
      (n) => ORIGIN + n * 60_000 >= since
    );
    out.link = page * size < all.length ? '<next>; rel="next"' : '';
    return Response.json(all.slice((page - 1) * size, page * size).map(row), {
      headers: out,
    });
  }) as typeof fetch;
  const pages = (from = 0) =>
    calls.slice(from).filter((c) => c.url.includes('/commits?'));
  return { calls, state, fetcher, pages, spent: () => spent };
}

test('an unchanged hour revalidates with 304s, spends no quota and keeps the data', async () => {
  const ledger = memoryLedger();
  const gh = hub();
  gh.state.head = 6;
  const first = await observeActivity(NOW, undefined, ledger, gh.fetcher, 20);
  assert.ok(first);
  const spent = gh.spent();
  const before = gh.calls.length;
  const second = await observeActivity(
    NOW + 3_600_000,
    first.roadmap.deploys,
    ledger,
    gh.fetcher,
    20
  );
  assert.ok(second);
  assert.equal(gh.spent(), spent, '304 replies are free');
  assert.deepEqual(second.live.main, first.live.main);
  assert.equal(gh.pages(before).length, 0, 'unchanged head skips the walk');
  const revalidated = gh.calls
    .slice(before)
    .filter((c) => c.headers.has('if-none-match'));
  assert.ok(revalidated.length >= 2);
});

test('no request carries a credential', async () => {
  const ledger = memoryLedger();
  const gh = hub();
  gh.state.head = 4;
  await observeActivity(NOW, undefined, ledger, gh.fetcher, 20);
  await observeActivity(NOW + 3_600_000, undefined, ledger, gh.fetcher, 20);
  for (const call of gh.calls) {
    assert.equal(call.headers.has('authorization'), false);
    assert.equal(call.headers.has('cookie'), false);
  }
});

test('a walk of several slots resumes at the stored page and a quota refusal keeps the store', async () => {
  const ledger = memoryLedger();
  const gh = hub();
  gh.state.head = 24; // 8 pages of 3
  assert.equal(
    await observeActivity(NOW, undefined, ledger, gh.fetcher, 3),
    null
  );
  assert.equal(readMeta(ledger.store).walk?.page, 4);
  const stored = structuredClone([...ledger.data.entries()]);
  gh.state.quota = gh.spent(); // the next fresh request is refused
  gh.state.head = 25;
  await assert.rejects(
    observeActivity(NOW + 3_600_000, undefined, ledger, gh.fetcher, 3),
    GitHubRateLimited
  );
  assert.deepEqual([...ledger.data.entries()], stored);
  gh.state.quota = 1000;
  const mark = gh.calls.length;
  await observeActivity(NOW + 7_200_000, undefined, ledger, gh.fetcher, 3);
  assert.match(gh.pages(mark)[0]?.url ?? '', /page=4/);
});

test('a slot stays within one main read, the page budget and the search reads', async () => {
  const ledger = memoryLedger();
  const gh = hub();
  gh.state.head = 300; // 100 pages
  await observeActivity(NOW, undefined, ledger, gh.fetcher, 20);
  assert.equal(gh.calls.length, 21);
  gh.state.head = 6;
  const complete = hub();
  complete.state.head = 6;
  await observeActivity(NOW, undefined, memoryLedger(), complete.fetcher, 20);
  // main + commit pages + 4 search pages + build-info
  assert.ok(complete.calls.length <= 1 + 20 + 6 + 1);
});

test('a low remaining quota ends the slot with the cursor stored', async () => {
  const ledger = memoryLedger();
  const gh = hub();
  gh.state.head = 30;
  gh.state.remaining = 2;
  assert.equal(
    await observeActivity(NOW, undefined, ledger, gh.fetcher, 20),
    null
  );
  assert.equal(gh.pages().length, 1);
  assert.equal(readMeta(ledger.store).walk?.page, 2);
});

test('a capped merged pull request list publishes instead of failing the slot', async () => {
  const ledger = memoryLedger();
  const gh = hub();
  gh.state.head = 3;
  gh.state.searchTotal = 900;
  const warnings: string[] = [];
  const warn = console.warn;
  console.warn = (line: string) => void warnings.push(line);
  try {
    assert.ok(await observeActivity(NOW, undefined, ledger, gh.fetcher, 20));
  } finally {
    console.warn = warn;
  }
  assert.ok(warnings.some((line) => line.includes('merged_capped')));
});
