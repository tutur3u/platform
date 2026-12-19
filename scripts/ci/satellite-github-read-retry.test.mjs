// CMS, 17 Dec 2026 (run 49986787755): the asset fence passed, then the
// version-POST fence failed within 292 ms with no coordinator output, so the
// gate refused the upload and the coordinator recorded an unknown outcome and
// stopped CMS. The likely cause is a non-OK or dropped GitHub read in
// checkCurrentProduction, which refused on any status or request error
// without retry or detail (not proven: that build logged no reason). A
// throttled, 5xx or dropped read is now retried inside one shared deadline,
// and a refusal names only the HTTP status or error code.
import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import { githubRead, githubRetryDelay } from './satellite-github-read.mjs';
import { checkCurrentProduction } from './satellite-workers-production.mjs';

const S1 = '1'.repeat(40);
const S2 = '2'.repeat(40);
const NOW = 1_797_000_000_000;
const env = {
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_SHA: S1,
  INDEPENDENT_RELEASE: 'true',
  SOURCE_SHA: S1,
  GITHUB_TOKEN: 'synthetic-token',
};
const refUrl =
  'https://api.github.com/repos/tutur3u/platform/git/ref/heads/main';
const compareUrl = `https://api.github.com/repos/tutur3u/platform/compare/${S1}...${S2}?per_page=1&page=2`;
const refOk = () =>
  Response.json({ ref: 'refs/heads/main', object: { sha: S2 } });
const compareOk = () =>
  Response.json({
    ...comparisonFor(compareUrl, 'ahead'),
    ahead_by: 1,
    total_commits: 1,
    commits: [],
  });
const status = (code, headers = {}) =>
  new Response('{"message":"x"}', { status: code, headers });
const retryAfter = (code, seconds) =>
  status(code, { 'retry-after': String(seconds) });
const dropped = () => {
  throw new TypeError('fetch failed', {
    cause: { code: 'ECONNRESET', message: 'socket hang up at api.github.com' },
  });
};

// A clock that advances only with the injected sleep.
function clock() {
  let t = NOW;
  const sleeps = [];
  return {
    sleeps,
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
  };
}

function fakeGitHub({ ref = [], compare = [] } = {}) {
  const c = clock();
  const calls = [];
  const signals = [];
  const fetcher = async (url, init) => {
    calls.push(url);
    signals.push(init.signal);
    if (url === refUrl) return (ref.shift() ?? refOk)();
    if (url === compareUrl) return (compare.shift() ?? compareOk)();
    return status(404);
  };
  return {
    ...c,
    calls,
    signals,
    fetcher,
    options: { head: S1, sleep: c.sleep, now: c.now },
  };
}

test('a rate-limited ref read is retried after the reset and the fence passes', async () => {
  const gh = fakeGitHub({
    ref: [
      () =>
        status(403, {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(NOW / 1_000 + 2),
        }),
    ],
  });
  const result = await checkCurrentProduction(env, gh.fetcher, gh.options);
  assert.deepEqual(result, { sha: S1, mainHead: S2 });
  assert.deepEqual(gh.sleeps, [2_000]);
  assert.equal(gh.calls.filter((url) => url === refUrl).length, 2);
});

test('a 502 then 503 ref read is retried with backoff and the fence passes', async () => {
  const gh = fakeGitHub({ ref: [() => status(502), () => status(503)] });
  await checkCurrentProduction(env, gh.fetcher, gh.options);
  assert.deepEqual(gh.sleeps, [1_000, 3_000]);
});

test('a dropped request is retried and the fence passes', async () => {
  const gh = fakeGitHub({ ref: [dropped] });
  await checkCurrentProduction(env, gh.fetcher, gh.options);
  assert.deepEqual(gh.sleeps, [1_000]);
});

test('every attempt gets its own timeout signal', async () => {
  const gh = fakeGitHub({ ref: [() => status(502), dropped] });
  await checkCurrentProduction(env, gh.fetcher, gh.options);
  const refSignals = gh.signals.slice(0, 3);
  assert.equal(new Set(refSignals).size, 3);
  for (const signal of refSignals) assert.ok(signal instanceof AbortSignal);
});

test('persistent failures refuse after three attempts and name only the status or code', async () => {
  const gh = fakeGitHub({ ref: [1, 2, 3].map(() => () => status(500)) });
  await assert.rejects(
    checkCurrentProduction(env, gh.fetcher, gh.options),
    /^AssertionError \[ERR_ASSERTION\]: Cannot read the current production ref: GitHub answered HTTP 500 after 3 attempts$/u
  );
  assert.equal(gh.calls.length, 3);

  const net = fakeGitHub({ ref: [dropped, dropped, dropped] });
  await assert.rejects(
    checkCurrentProduction(env, net.fetcher, net.options),
    (error) => {
      assert.equal(
        error.message,
        'Cannot read the current production ref: request failed (ECONNRESET) after 3 attempts'
      );
      assert.doesNotMatch(error.message, /api\.github|socket|token/u);
      return true;
    }
  );
});

test('a plain 403, 401 or 404 refuses at once without waiting', async () => {
  for (const code of [403, 404, 401]) {
    const gh = fakeGitHub({ ref: [() => status(code)] });
    await assert.rejects(
      checkCurrentProduction(env, gh.fetcher, gh.options),
      new RegExp(`HTTP ${code} after 1 attempt$`, 'u')
    );
    assert.deepEqual(gh.sleeps, []);
  }
});

test('an unparseable Retry-After is neither retried nor called a rate limit', async () => {
  const gh = fakeGitHub({
    ref: [() => status(403, { 'retry-after': 'soon' })],
  });
  await assert.rejects(
    checkCurrentProduction(env, gh.fetcher, gh.options),
    /: GitHub answered HTTP 403 after 1 attempt$/u
  );
  assert.deepEqual(gh.sleeps, []);
});

test('a rate limit that resets beyond the deadline refuses without waiting', async () => {
  const gh = fakeGitHub({
    ref: [
      () =>
        status(403, {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(NOW / 1_000 + 600),
        }),
    ],
  });
  await assert.rejects(
    checkCurrentProduction(env, gh.fetcher, gh.options),
    /HTTP 403 \(rate limited\) after 1 attempt$/u
  );
  assert.deepEqual(gh.sleeps, []);
});

test('a compare read is retried the same way', async () => {
  const gh = fakeGitHub({ compare: [() => retryAfter(429, 1)] });
  await checkCurrentProduction(env, gh.fetcher, gh.options);
  assert.equal(gh.calls.filter((url) => url === compareUrl).length, 2);
  assert.deepEqual(gh.sleeps, [1_000]);
});

test('all reads of one fence share one deadline', async () => {
  // Each wait alone fits a per-read budget; together they pass the shared one.
  const gh = fakeGitHub({
    ref: [() => retryAfter(429, 5)],
    compare: [() => retryAfter(429, 5)],
  });
  await assert.rejects(
    checkCurrentProduction(env, gh.fetcher, gh.options),
    /^AssertionError \[ERR_ASSERTION\]: Cannot compare against refs\/heads\/main: GitHub answered HTTP 429 \(rate limited\) after 1 attempt$/u
  );
  assert.deepEqual(gh.sleeps, [5_000]);
  // Never more waiting than the 10 s shared budget.
  assert.ok(gh.now() - NOW <= 10_000);
});

test('githubRetryDelay retries only 5xx and marked 403/429 answers', () => {
  assert.equal(githubRetryDelay(status(500), 0, NOW), 1_000);
  assert.equal(githubRetryDelay(status(504), 1, NOW), 3_000);
  assert.equal(githubRetryDelay(status(504), 2, NOW), null);
  assert.equal(githubRetryDelay(status(403), 0, NOW), null);
  assert.equal(githubRetryDelay(status(429), 0, NOW), null);
  assert.equal(githubRetryDelay(retryAfter(429, 7), 0, NOW), 7_000);
  assert.equal(
    githubRetryDelay(status(403, { 'retry-after': 'soon' }), 0, NOW),
    null
  );
  assert.equal(
    githubRetryDelay(status(403, { 'x-ratelimit-remaining': '0' }), 0, NOW),
    1_000
  );
  assert.equal(githubRetryDelay(status(404), 0, NOW), null);
});

test('githubRead stops at its deadline', async () => {
  const c = clock();
  await assert.rejects(
    githubRead(async () => retryAfter(429, 8), refUrl, {}, 'label', {
      sleep: c.sleep,
      now: c.now,
    }),
    /^AssertionError \[ERR_ASSERTION\]: label: GitHub answered HTTP 429 \(rate limited\) after 2 attempts$/u
  );
  assert.deepEqual(c.sleeps, [8_000]);
});

test('an attempt that hits its own timeout is not retried', async () => {
  let calls = 0;
  const hang = (url, init) => {
    calls++;
    return new Promise((_, reject) =>
      init.signal.addEventListener('abort', () => reject(init.signal.reason))
    );
  };
  await assert.rejects(
    githubRead(hang, refUrl, {}, 'label', {
      sleep: async () => assert.fail('a timeout must not be retried'),
      deadlineAt: Date.now() + 30,
    }),
    { name: 'TimeoutError' }
  );
  assert.equal(calls, 1);
});

test('an unreadable OK body refuses with fixed text that quotes nothing', async () => {
  const c = clock();
  await assert.rejects(
    githubRead(
      async () =>
        new Response('<!DOCTYPE html><p>secret-ish</p>', { status: 200 }),
      refUrl,
      {},
      'label',
      { sleep: c.sleep, now: c.now }
    ),
    (error) => {
      assert.equal(
        error.message,
        'label: GitHub answered an unreadable body after 1 attempt'
      );
      return true;
    }
  );
  assert.deepEqual(c.sleeps, []);
});
