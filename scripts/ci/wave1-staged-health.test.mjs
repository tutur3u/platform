import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { stagedSmoke } from './wave1-staged-publish.mjs';

const sha = 'a'.repeat(40);
const older = 'b'.repeat(40);
const profiles = JSON.parse(
  readFileSync(new URL('./wave1-native-profiles.json', import.meta.url))
);
const noSleep = async () => {};

function financeEdge({ buildInfo = {}, mount = {} } = {}) {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    const { pathname } = new URL(url);
    if (pathname.endsWith('/api/build-info')) {
      if (buildInfo.status && buildInfo.status !== 200)
        return new Response('secret-body-token', {
          status: buildInfo.status,
          headers: { 'cf-ray': 'ray-1', 'set-cookie': 'session=secret' },
        });
      return new Response(
        JSON.stringify({
          commitHash: buildInfo.commit ?? sha,
          appName: buildInfo.appName ?? 'finance',
          secret: 'x',
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
            ...(buildInfo.runtime === null
              ? {}
              : { 'x-tuturuuu-runtime': buildInfo.runtime ?? 'native' }),
          },
        }
      );
    }
    if (pathname === '/finance')
      return new Response(null, {
        status: mount.status ?? 307,
        headers: {
          location:
            mount.location ??
            'https://tuturuuu.com/login?returnUrl=https%3A%2F%2Ftuturuuu.com%2Ffinance',
        },
      });
    return new Response(null, {
      status: 307,
      headers: { location: 'https://tuturuuu.com/login' },
    });
  };
  return { fetcher, calls };
}

const smokeFinance = (edgeFetch) =>
  stagedSmoke({
    app: 'finance',
    sha,
    worker: 'tuturuuu-finance',
    versionId: 'staged',
    cases: profiles.apps.finance.releaseRecipe.smokeSpec.cases,
    fetcher: edgeFetch.fetcher,
    sleep: noSleep,
    reachAttempts: 2,
  });

test('smoke contract: a healthy staged version passes on host and mount', async () => {
  const edgeFetch = financeEdge();
  const smoke = await smokeFinance(edgeFetch);
  assert.equal(smoke.passed, true, smoke.failure);
  const originsAndPaths = edgeFetch.calls.map(({ url }) => {
    const { origin, pathname, search, hash, username, password } = new URL(url);
    return search || hash || username || password ? [] : [origin, pathname];
  });
  for (const expected of [
    ['https://finance.tuturuuu.com', '/api/build-info'],
    ['https://tuturuuu.com', '/finance/api/build-info'],
    ['https://tuturuuu.com', '/finance'],
  ]) {
    assert.ok(
      originsAndPaths.some(
        ([origin, pathname]) =>
          origin === expected[0] && pathname === expected[1]
      ),
      `Missing smoke request for ${expected.join('')}`
    );
  }
  for (const { options } of edgeFetch.calls)
    assert.equal(
      options.headers['Cloudflare-Workers-Version-Overrides'],
      'tuturuuu-finance="staged"'
    );
});

test('smoke contract: a 5xx on build-info fails and keeps status and headers, never the body', async () => {
  const smoke = await smokeFinance(financeEdge({ buildInfo: { status: 503 } }));
  assert.equal(smoke.passed, false);
  assert.match(smoke.failure, /answered 503/);
  const record = JSON.stringify(smoke.observations);
  assert.match(record, /"status":503/);
  assert.match(record, /"cf-ray":"ray-1"/);
  assert.doesNotMatch(record, /secret-body-token|session=secret|set-cookie/);
});

test('smoke contract: a wrong commit never reaches the staged version', async () => {
  const smoke = await smokeFinance(
    financeEdge({ buildInfo: { commit: older } })
  );
  assert.equal(smoke.passed, false);
  assert.match(smoke.failure, /never reached staged version staged/);
});

test('smoke contract: a missing runtime header fails where the app emits it', async () => {
  const smoke = await smokeFinance(
    financeEdge({ buildInfo: { runtime: null } })
  );
  assert.equal(smoke.passed, false);
  assert.match(smoke.failure, /x-tuturuuu-runtime missing, expected native/);
});

test('smoke contract: the signed-out mount must redirect into login', async () => {
  const smoke = await smokeFinance(
    financeEdge({ mount: { location: 'https://tuturuuu.com/finance/home' } })
  );
  assert.equal(smoke.passed, false);
  assert.match(smoke.failure, /expected https:\/\/tuturuuu\.com\/login/);
});
