// Declared status/redirect transitions (`expectedProbes`) in the serving
// smoke: each entry covers exactly one app, one probe path, one serving
// status and one candidate response.
import assert from 'node:assert/strict';
import test from 'node:test';
import { SERVING_WORKERS } from './serving-workers-apps.mjs';
import {
  CANDIDATE,
  noSleep,
  SERVING,
  SHA,
  stampOf,
} from './serving-workers.fixture.mjs';
import { compareTransition, smokeCandidate } from './serving-workers-smoke.mjs';

const PRODUCTS = 'https://tuturuuu.com/products/lms';
const EMPTY_SEAL = { names: new Set(), paths: new Set() };

const page = (status, build, location) => ({
  status,
  build,
  body: '',
  ...(location ? { location } : {}),
});

/**
 * Smoke `app` with its committed config. `live` and `candidate` map a probe
 * path to [status, location?]; unlisted paths answer 200. Candidate paths in
 * `unstamped` answer with the serving stamp, as a lagging machine would;
 * `reads` collects the serving (non-override) page reads.
 */
function smoke(
  app,
  {
    live = {},
    candidate = {},
    unstamped = [],
    reads = [],
    expectedProbes = SERVING_WORKERS[app].expectedProbes,
  }
) {
  const config = SERVING_WORKERS[app];
  const fresh = stampOf(app, CANDIDATE);
  const old = stampOf(app, SERVING);
  const origin = config.origins[0];
  const get = async (url, override) => {
    if (url === `${origin}/api/build-info`)
      return {
        status: 200,
        build: override ? fresh : old,
        body: JSON.stringify({ commitHash: SHA }),
      };
    const route = url.slice(origin.length);
    if (!override) reads.push(route);
    const [status, location] = (override ? candidate : live)[route] ?? [200];
    const build = override && !unstamped.includes(route) ? fresh : old;
    return page(status, build, location);
  };
  return smokeCandidate({
    origins: config.origins,
    probes: config.probes,
    expectedProbes,
    sha: SHA,
    version: CANDIDATE,
    stamp: fresh,
    override: 'o',
    get,
    sleep: noSleep,
    sealed: EMPTY_SEAL,
  });
}

test('only lms declares a serving transition, for /lms alone', () => {
  const declared = Object.entries(SERVING_WORKERS)
    .filter(([, config]) => config.expectedProbes)
    .map(([app, config]) => [app, config.expectedProbes]);
  assert.deepEqual(declared, [
    ['lms', { '': { fromStatus: 200, status: 302, location: PRODUCTS } }],
  ]);
  assert.deepEqual(SERVING_WORKERS.lms.probes, ['', '/login']);
});

test('lms passes when the candidate redirects /lms to the products page', async () => {
  const result = await smoke('lms', { candidate: { '': [302, PRODUCTS] } });
  assert.deepEqual(result.failures, []);
});

test('lms passes once the serving version redirects too', async () => {
  const result = await smoke('lms', {
    live: { '': [302, PRODUCTS] },
    candidate: { '': [302, PRODUCTS] },
  });
  assert.deepEqual(result.failures, []);
});

test('a different redirect destination fails', async () => {
  const result = await smoke('lms', {
    candidate: { '': [302, 'https://tuturuuu.com/products/other'] },
  });
  assert.match(result.failures.join('; '), /redirect .* differs/);
});

test('a different status fails', async () => {
  for (const status of [301, 307, 308, 200]) {
    const result = await smoke('lms', {
      candidate: { '': [status, status === 200 ? undefined : PRODUCTS] },
    });
    assert.match(
      result.failures.join('; '),
      new RegExp(`status ${status} differs from serving 302`)
    );
  }
});

test('a serving status other than the declared one fails', async () => {
  const result = await smoke('lms', {
    live: { '': [404] },
    candidate: { '': [302, PRODUCTS] },
  });
  assert.match(
    result.failures.join('; '),
    /serving 404 is neither the declared 200 nor 302/
  );
});

test('a serving redirect to another destination fails', async () => {
  const result = await smoke('lms', {
    live: { '': [302, 'https://tuturuuu.com/other'] },
    candidate: { '': [302, PRODUCTS] },
  });
  assert.match(
    result.failures.join('; '),
    /serving 302 to https:\/\/tuturuuu\.com\/other is neither the declared 200 nor 302/
  );
});

test('a declared redirect without the candidate stamp fails', async () => {
  const result = await smoke('lms', {
    candidate: { '': [302, PRODUCTS] },
    unstamped: [''],
  });
  assert.match(
    result.failures.join('; '),
    /\/lms: not served by the candidate after \d+ reads/
  );
});

test('another lms path stays compared with the serving version', async () => {
  const result = await smoke('lms', {
    candidate: { '': [302, PRODUCTS], '/login': [302, PRODUCTS] },
  });
  assert.match(
    result.failures.join('; '),
    /\/lms\/login: status 302 differs from serving 200/
  );
});

test('another app gets no transition', async () => {
  const result = await smoke('roadmap', {
    candidate: { '': [302, PRODUCTS] },
  });
  assert.match(
    result.failures.join('; '),
    /roadmap: status 302 differs from serving 200/
  );
});

test('a transition without fromStatus never reads the serving page', async () => {
  const reads = [];
  const result = await smoke('lms', {
    candidate: { '': [302, PRODUCTS] },
    expectedProbes: { '': { status: 302, location: PRODUCTS } },
    reads,
  });
  assert.deepEqual(result.failures, []);
  assert.deepEqual(reads, ['/login']);
});

test('compareTransition without fromStatus needs no serving response', () => {
  const expected = { status: 308, location: 'https://tuturuuu.com/mira' };
  assert.equal(
    compareTransition(page(308, 'x', expected.location), expected, null),
    undefined
  );
  assert.match(
    compareTransition(page(307, 'x', expected.location), expected, null),
    /status 307 differs/
  );
});

test('a declared transition without a location names only its status', () => {
  const expected = { fromStatus: 200, status: 410 };
  const problem = compareTransition(page(410, 'x'), expected, page(500, 'x'));
  assert.equal(problem, 'serving 500 is neither the declared 200 nor 410');
});
