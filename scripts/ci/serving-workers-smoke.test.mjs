import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildOutput,
  CANDIDATE,
  fakeClock,
  LIVE,
  noSleep,
  REHEARSAL,
  SERVING,
  SHA,
  servingOnly,
  stamped,
  stampOf,
} from './serving-workers.fixture.mjs';
import {
  foreignAssets,
  sealedAssets,
  smokeCandidate,
} from './serving-workers-smoke.mjs';
import { publish } from './serving-workers.mjs';

const ORIGIN = 'https://tuturuuu.com/roadmap';
const EMPTY_SEAL = { names: new Set(), paths: new Set() };
const NEW_STAMP = stampOf('roadmap', CANDIDATE);
const OLD_STAMP = stampOf('roadmap', SERVING);
// Build-info reads answering for the candidate (SHA) or serving (LIVE).
const answer = (commit) => ({
  status: 200,
  build: commit === SHA ? NEW_STAMP : OLD_STAMP,
  body: JSON.stringify({ commitHash: commit }),
});
const unit = (get, extra = {}) =>
  smokeCandidate({
    origins: [ORIGIN],
    probes: [''],
    sha: SHA,
    version: CANDIDATE,
    stamp: NEW_STAMP,
    override: 'o',
    get,
    sleep: noSleep,
    sealed: EMPTY_SEAL,
    ...extra,
  });
const SHARED = '/roadmap/assets/jsx-runtime-SHARED.js';
// Each build's page references its own hashed stylesheet and entry chunk
// plus a chunk both builds share, like the Roadmap pages.
const BUILDS = {
  [SERVING]: {
    commit: LIVE,
    assets: ['/roadmap/assets/styles-OLD.css', '/roadmap/assets/index-OLD.js'],
  },
  [CANDIDATE]: {
    commit: SHA,
    assets: ['/roadmap/assets/styles-NEW.css', '/roadmap/assets/index-NEW.js'],
  },
};
const page = (version) =>
  [...BUILDS[version].assets, SHARED]
    .map((asset) =>
      asset.endsWith('.css')
        ? `<link rel="stylesheet" href="${asset}">`
        : `<script type="module" src="${asset}"></script>`
    )
    .join('');

/** A stamped build output sealing the candidate's static assets. */
const sealedOutput = ({ assets = true, extra = [] } = {}) =>
  buildOutput({
    worker: 'tuturuuu-roadmap',
    seal: assets,
    assets: [...BUILDS[CANDIDATE].assets, SHARED, ...extra].map((asset) =>
      asset.slice(1)
    ),
  });

/**
 * A fake Cloudflare account and an edge that has not finished propagating the
 * staged deployment: `routeOverride(url, n)` decides whether the nth override
 * request for a URL reaches the candidate or falls back to serving.
 */
function edge({ routeOverride = () => true } = {}) {
  const state = {
    deployment: {
      id: 'd0',
      versions: [{ version_id: SERVING, percentage: 100 }],
    },
    n: 0,
    seen: new Map(),
    writes: [],
  };
  const fetchImpl = async (url, init = {}) => {
    const json = (result) =>
      new Response(JSON.stringify({ success: true, result }));
    if (url.startsWith('https://api.cloudflare.com/')) {
      if (url.includes('/schedules')) return json({ schedules: [] });
      if (url.endsWith('/deployments') && init.method === 'POST') {
        state.n += 1;
        const { versions, annotations } = JSON.parse(init.body);
        state.deployment = { id: `d${state.n}`, versions, annotations };
        state.writes.push(versions);
        return json({ id: state.deployment.id });
      }
      if (url.endsWith('/deployments'))
        return json({ deployments: [state.deployment] });
      return json({ items: [], annotations: {} });
    }
    const override = init.headers?.['Cloudflare-Workers-Version-Overrides'];
    const count = (state.seen.get(url) ?? 0) + 1;
    state.seen.set(url, count);
    const staged = state.deployment.versions.some(
      (v) => v.version_id === CANDIDATE
    );
    const version =
      override && staged && routeOverride(url, count) ? CANDIDATE : SERVING;
    const { pathname } = new URL(url);
    const build = stampOf('roadmap', version);
    if (pathname.endsWith('/api/build-info'))
      return stamped(
        JSON.stringify({
          appName: 'roadmap',
          commitHash: BUILDS[version].commit,
        }),
        build
      );
    if (pathname.endsWith('/api/stack/probe-canary'))
      return stamped(
        JSON.stringify({ app: 'learn', platform: 'workers' }),
        build
      );
    if (/\.(?:js|css)$/.test(pathname)) {
      const served = [...BUILDS[version].assets, SHARED].includes(pathname);
      return stamped('', build, { status: served ? 200 : 404 });
    }
    return stamped(page(version), build, { status: 200 });
  };
  const exec = (command, args) => {
    assert.equal(args[1], 'publish');
    return `${JSON.stringify({ versionId: CANDIDATE, previousVersionId: SERVING })}\n`;
  };
  return {
    state,
    options: {
      env: REHEARSAL,
      mode: 'rehearse',
      fetchImpl,
      exec,
      isAncestor: () => true,
      sleep: noSleep,
    },
  };
}

test('a page the serving version answers during propagation is re-probed, not failed on its own assets', async () => {
  // The first override read of the root page lands on a machine that does not
  // know the staged deployment yet and answers with the serving build.
  const { state, options } = edge({
    routeOverride: (url, n) => !(url === ORIGIN && n === 1),
  });
  const receipt = await publish('roadmap', SHA, sealedOutput(), options);
  assert.equal(receipt.outcome, 'rehearsed');
  const smoke = receipt.steps.find((step) => step.step === 'smoke');
  assert.deepEqual(smoke.failures, []);
  assert.deepEqual(smoke.reprobes, [{ page: ORIGIN, attempts: 2 }]);
  assert.deepEqual(state.deployment.versions, servingOnly);
});

const OUTSIDE_VI = new RegExp(
  `https://tuturuuu\\.com/roadmap/vi: not served by the candidate after 6 reads \\(x-tuturuuu-worker-version: ${OLD_STAMP}\\)`
);

test('a page that never comes from the candidate fails with its provenance named', async () => {
  const { state, options } = edge({
    routeOverride: (url) => url !== `${ORIGIN}/vi`,
  });
  await assert.rejects(
    publish('roadmap', SHA, sealedOutput(), options),
    OUTSIDE_VI
  );
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('a page outside the seal fails even when the lagging machine serves its assets', async () => {
  // The page and its serving-only assets all land on a machine that does not
  // know the staged deployment, so every asset answers 200.
  const { state, options } = edge({
    routeOverride: (url) => url !== `${ORIGIN}/vi` && !url.includes('-OLD.'),
  });
  await assert.rejects(
    publish('roadmap', SHA, sealedOutput(), options),
    OUTSIDE_VI
  );
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('a stale page with stale-200 assets and no seal fails closed', async () => {
  // Every /vi read and its serving-only assets land on a lagging machine and
  // answer 200, and the build output carries no seal to compare against.
  const { state, options } = edge({
    routeOverride: (url) => url !== `${ORIGIN}/vi` && !url.includes('-OLD.'),
  });
  await assert.rejects(
    publish('roadmap', SHA, sealedOutput({ assets: false }), options),
    /no sealed assets/
  );
  assert.deepEqual(state.writes, []);
  await assert.rejects(
    smokeCandidate({
      origins: [ORIGIN],
      probes: [''],
      sha: SHA,
      version: CANDIDATE,
      override: 'o',
      get: async () => assert.fail('no read without a seal'),
      sleep: noSleep,
      sealed: null,
    }),
    /refusing: no sealed build output/
  );
});

test('a page whose assets are all sealed still fails without the candidate stamp', async () => {
  // A lagging machine answers /vi with a page that references only chunks
  // both builds share, so only its build stamp tells the versions apart.
  const { state, options } = edge({
    routeOverride: (url) => url !== `${ORIGIN}/vi`,
  });
  const fetchImpl = options.fetchImpl;
  await assert.rejects(
    publish('roadmap', SHA, sealedOutput(), {
      ...options,
      fetchImpl: async (url, init) => {
        const response = await fetchImpl(url, init);
        if (url !== `${ORIGIN}/vi`) return response;
        return stamped(`<script src="${SHARED}"></script>`, OLD_STAMP);
      },
    }),
    OUTSIDE_VI
  );
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('a sealed asset under /cdn-cgi/ is checked for the candidate stamp', async () => {
  const REAL = '/cdn-cgi/scripts/tuturuuu/real.js';
  const { state, options } = edge();
  const fetchImpl = options.fetchImpl;
  await assert.rejects(
    publish('roadmap', SHA, sealedOutput({ extra: [REAL] }), {
      ...options,
      fetchImpl: async (url, init) => {
        // The asset answers 200 from a machine that serves the old build.
        if (url.endsWith(REAL)) return stamped('', OLD_STAMP);
        const response = await fetchImpl(url, init);
        const body = await response.text();
        return stamped(
          body.includes('index-NEW.js')
            ? `${body}<script src="${REAL}"></script>`
            : body,
          response.headers.get('x-tuturuuu-worker-version'),
          { status: response.status }
        );
      },
    }),
    new RegExp(
      `${REAL}: 200 not from the candidate \\(x-tuturuuu-worker-version: ${OLD_STAMP}\\)`
    )
  );
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('an exceeded stage window stops the smoke and restores serving', async () => {
  const clock = fakeClock();
  const { state, options } = edge({
    routeOverride: (url) => url !== `${ORIGIN}/vi`,
  });
  let receipt;
  const receiptPath = path.join(sealedOutput(), 'receipt.json');
  await assert.rejects(
    publish('roadmap', SHA, sealedOutput(), {
      ...options,
      ...clock,
      receiptPath,
      stageWindowMs: 20_000,
    }),
    (error) => {
      receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
      return /stage deadline exceeded/.test(error.message);
    }
  );
  assert.deepEqual(state.deployment.versions, servingOnly);
  assert.ok(receipt.steps.some((step) => step.step === 'restored'));
});

test('a read whose retries would cross the deadline stops at the deadline', async () => {
  const clock = fakeClock();
  const { state, options } = edge();
  const fetchImpl = options.fetchImpl;
  await assert.rejects(
    publish('roadmap', SHA, sealedOutput(), {
      ...options,
      ...clock,
      stageWindowMs: 3_000,
      fetchImpl: async (url, init) => {
        const page = !url.startsWith('https://api.') && !url.includes('/api/');
        if (page && init.headers?.['Cloudflare-Workers-Version-Overrides'])
          throw new Error('edge unreachable');
        return fetchImpl(url, init);
      },
    }),
    /stage deadline exceeded waiting \d+ ms to read https:\/\/tuturuuu\.com\/roadmap/
  );
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('a sealed asset that lands on a lagging machine is re-checked before it fails', async () => {
  const lagging = `https://tuturuuu.com/roadmap/assets/index-NEW.js`;
  const { options } = edge({
    routeOverride: (url, n) => !(url === lagging && n === 1),
  });
  const receipt = await publish('roadmap', SHA, sealedOutput(), options);
  const smoke = receipt.steps.find((step) => step.step === 'smoke');
  assert.deepEqual(smoke.failures, []);
  assert.ok(
    smoke.reprobes.some(
      (row) => row.asset === '/roadmap/assets/index-NEW.js' && row.attempts > 1
    )
  );
});

// Reads of one asset by the answer it gives before the candidate's.
const assetReads = async (stale, staleReads, extra = {}) => {
  let reads = 0;
  const result = await unit(
    async (url) => {
      if (url.endsWith('/api/build-info')) return answer(SHA);
      if (url.endsWith('.js')) {
        reads += 1;
        return reads <= staleReads
          ? { body: '', ...stale }
          : { status: 200, build: NEW_STAMP, body: '' };
      }
      return {
        status: 200,
        build: NEW_STAMP,
        body: '<script src="/roadmap/assets/index-NEW.js"></script>',
      };
    },
    {
      sealed: { names: new Set(['index-NEW.js']), paths: new Set() },
      servingStamp: OLD_STAMP,
      ...extra,
    }
  );
  return { reads, failures: result.failures };
};

test('an asset the serving version still answers is re-read for longer', async () => {
  for (const status of [200, 404])
    assert.deepEqual(await assetReads({ status, build: OLD_STAMP }, 11), {
      reads: 12,
      failures: [],
    });
});

test('an asset that never leaves the serving version fails after 12 reads', async () => {
  assert.deepEqual(
    await assetReads({ status: 200, build: OLD_STAMP }, Infinity),
    {
      reads: 12,
      failures: [
        `/roadmap/assets/index-NEW.js: 200 not from the candidate (x-tuturuuu-worker-version: ${OLD_STAMP})`,
      ],
    }
  );
});

test('any other wrong asset answer still fails after 3 reads', async () => {
  for (const [stale, extra] of [
    [{ status: 404, build: NEW_STAMP }, {}],
    [{ status: 200, build: null }, {}],
    [{ status: 200, build: 'tuturuuu-roadmap@another-version' }, {}],
    [{ status: 200, build: OLD_STAMP }, { servingStamp: null }],
  ]) {
    const { reads, failures } = await assetReads(stale, Infinity, extra);
    assert.equal(reads, 3);
    assert.equal(failures.length, 1);
  }
});

test('a sealed asset the candidate really lacks still fails the smoke', async () => {
  const out = sealedOutput();
  const { state, options } = edge();
  const fetchImpl = options.fetchImpl;
  await assert.rejects(
    publish('roadmap', SHA, out, {
      ...options,
      fetchImpl: async (url, init) =>
        url.endsWith('/styles-NEW.css')
          ? new Response('', { status: 404 })
          : fetchImpl(url, init),
    }),
    (error) =>
      /styles-NEW\.css: 404/.test(error.message) &&
      !/not from the candidate/.test(error.message)
  );
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('the smoke needs consecutive override hits before it probes pages', async () => {
  const reads = [];
  const answers = [SHA, LIVE, SHA, SHA, SHA];
  const get = async (url, override) => {
    if (url.endsWith('/api/build-info')) {
      reads.push(override);
      return answer(answers.shift() ?? SHA);
    }
    return { status: 200, build: NEW_STAMP, body: '' };
  };
  const result = await unit(get);
  assert.deepEqual(result.failures, []);
  // Hit, miss, then three consecutive hits, then the per-origin read.
  assert.equal(reads.length, 6);
});

test('an override that never holds steady stops the smoke', async () => {
  let n = 0;
  await assert.rejects(
    unit(async () => answer(n++ % 2 ? LIVE : SHA)),
    /override does not reach .* yet \(best 1 of 3 consecutive reads\)/
  );
});

test('an override that reports the candidate build without its stamp never counts', async () => {
  for (const build of [null, SHA, stampOf('web', CANDIDATE)]) {
    let reads = 0;
    const get = async () => {
      reads += 1;
      return { status: 200, build, body: JSON.stringify({ commitHash: SHA }) };
    };
    await assert.rejects(unit(get), /override does not reach/);
    assert.equal(reads, 18);
  }
});

const BUILD_INFO = `${ORIGIN}/api/build-info`;
// Build-info reads after the three steady hits: `rest` answers the per-origin
// read in order, then repeats its last answer.
const buildInfoReads = (rest) => {
  const reads = [];
  const get = async (url, override) => {
    if (!url.endsWith('/api/build-info'))
      return { status: 200, build: NEW_STAMP, body: '' };
    reads.push(override);
    if (reads.length <= 3) return answer(SHA);
    return rest[Math.min(reads.length - 4, rest.length - 1)];
  };
  return { reads, get };
};

test('a build-info read a lagging machine answers as the serving version is re-read', async () => {
  const { reads, get } = buildInfoReads([answer(LIVE), answer(SHA)]);
  const result = await unit(get, { servingStamp: OLD_STAMP });
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.reprobes, [{ page: BUILD_INFO, attempts: 2 }]);
  assert.equal(reads.length, 5);
});

test('a build-info read that stays on the serving version fails after the page bound', async () => {
  const { reads, get } = buildInfoReads([answer(LIVE)]);
  const result = await unit(get, { servingStamp: OLD_STAMP });
  assert.deepEqual(result.failures, [
    `${ORIGIN} build-info is not ${SHA} (x-tuturuuu-worker-version: ${OLD_STAMP})`,
  ]);
  assert.deepEqual(result.reprobes, [{ page: BUILD_INFO, attempts: 6 }]);
  assert.equal(reads.length, 3 + 6);
});

test('a build-info answer that is not the serving version fails without a re-read', async () => {
  const wrongCommit = {
    status: 200,
    build: NEW_STAMP,
    body: JSON.stringify({ commitHash: LIVE }),
  };
  const otherWorker = { ...answer(SHA), build: stampOf('web', SERVING) };
  const unstamped = { ...answer(LIVE), build: null };
  for (const stale of [wrongCommit, otherWorker, unstamped]) {
    const { reads, get } = buildInfoReads([stale, answer(SHA)]);
    const result = await unit(get, { servingStamp: OLD_STAMP });
    assert.equal(result.failures.length, 1);
    assert.match(result.failures[0], /build-info is not/);
    assert.deepEqual(result.reprobes, []);
    assert.equal(reads.length, 4);
  }
  // A serving identity equal to the candidate's never makes a wrong commit
  // look like lag.
  {
    const { reads, get } = buildInfoReads([wrongCommit, answer(SHA)]);
    const result = await unit(get, { servingStamp: NEW_STAMP });
    assert.equal(result.failures.length, 1);
    assert.equal(reads.length, 4);
  }
  // Without the serving identity nothing counts as lagging.
  const { reads, get } = buildInfoReads([answer(LIVE), answer(SHA)]);
  const result = await unit(get);
  assert.equal(result.failures.length, 1);
  assert.equal(reads.length, 4);
});

test('the publisher re-reads a build-info the serving version answers during propagation', async () => {
  const seen = [];
  const { state, options } = edge({
    routeOverride: (url, n) => {
      if (url !== BUILD_INFO) return true;
      seen.push(n);
      // The three steady reads reach the candidate; the per-origin read
      // after them lands on a lagging machine once.
      return seen.length !== 4;
    },
  });
  const receipt = await publish('roadmap', SHA, sealedOutput(), options);
  assert.equal(receipt.outcome, 'rehearsed');
  const smoke = receipt.steps.find((step) => step.step === 'smoke');
  assert.deepEqual(smoke.failures, []);
  assert.deepEqual(smoke.reprobes, [{ page: BUILD_INFO, attempts: 2 }]);
  assert.equal(seen.length, 5);
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('a page or asset that falls through to Web at the same commit is not the candidate', async () => {
  // Web stamps x-tuturuuu-build with the same production SHA, never the
  // candidate Worker's version identity.
  const page = `<script src="/roadmap/assets/index-NEW.js"></script>`;
  const seal = { names: new Set(['index-NEW.js']), paths: new Set() };
  const web = { status: 200, build: null, webBuild: SHA };
  const result = await unit(
    async (url) => {
      if (url.endsWith('/api/build-info')) return answer(SHA);
      if (url.endsWith('.js')) return { ...web, body: '' };
      return { status: 200, build: NEW_STAMP, body: page };
    },
    { sealed: seal }
  );
  assert.deepEqual(result.failures, [
    '/roadmap/assets/index-NEW.js: 200 not from the candidate (x-tuturuuu-worker-version: missing)',
  ]);
});

test('every sealed asset a page references is fetched, not only the first four', async () => {
  const names = ['a', 'b', 'c', 'd', 'e'].map((n) => `${n}-NEW.js`);
  const page = names
    .map((name) => `<script src="/roadmap/assets/${name}"></script>`)
    .join('');
  const seal = { names: new Set(names), paths: new Set() };
  const get = async (url) => {
    if (url.endsWith('/api/build-info')) return answer(SHA);
    if (url.endsWith('/e-NEW.js'))
      return { status: 404, build: NEW_STAMP, body: '' };
    if (url.endsWith('.js')) return { status: 200, build: NEW_STAMP, body: '' };
    return { status: 200, build: NEW_STAMP, body: page };
  };
  const result = await unit(get, { sealed: seal });
  assert.deepEqual(result.failures, ['/roadmap/assets/e-NEW.js: 404']);
  // More distinct assets than the bound fails instead of passing unchecked.
  const capped = await unit(get, { sealed: seal, maxAssets: 3 });
  assert.match(capped.failures.join('; '), /more than 3 distinct assets/);
});

test('the asset bound applies to each origin, not to all origins together', async () => {
  const names = ['a', 'b', 'c'].map((n) => `${n}-NEW.js`);
  const page = names
    .map((name) => `<script src="/roadmap/assets/${name}"></script>`)
    .join('');
  const seal = { names: new Set(names), paths: new Set() };
  const fetched = [];
  const get = async (url) => {
    if (url.endsWith('/api/build-info')) return answer(SHA);
    if (url.endsWith('.js')) {
      fetched.push(url);
      return { status: 200, build: NEW_STAMP, body: '' };
    }
    return { status: 200, build: NEW_STAMP, body: page };
  };
  const origins = [ORIGIN, 'https://roadmap.example.test'];
  const result = await unit(get, { origins, sealed: seal, maxAssets: 3 });
  assert.deepEqual(result.failures, []);
  assert.equal(new Set(fetched).size, 6);
  const capped = await unit(get, { origins, sealed: seal, maxAssets: 2 });
  assert.match(capped.failures.join('; '), /more than 2 distinct assets/);
});

test('sealed assets match by name; only unsealed Cloudflare-injected paths are exempt', () => {
  const sealed = sealedAssets(
    sealedOutput({ extra: ['/cdn-cgi/scripts/tuturuuu/real.js'] })
  );
  assert.deepEqual(
    foreignAssets(
      [
        '/roadmap/assets/index-NEW.js',
        '/other/prefix/styles-NEW.css',
        '/roadmap/assets/index-OLD.js',
      ],
      sealed
    ),
    ['/roadmap/assets/index-OLD.js']
  );
  assert.deepEqual(
    foreignAssets(
      [
        '/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js',
        '/cdn-cgi/challenge-platform/h/b/scripts/jsd/main.js',
        '/cdn-cgi/scripts/tuturuuu/real.js',
        '/cdn-cgi/apps/injected.js',
      ],
      sealed
    ),
    ['/cdn-cgi/apps/injected.js']
  );
  assert.ok(sealed.paths.has('/cdn-cgi/scripts/tuturuuu/real.js'));
  assert.equal(sealedAssets(sealedOutput({ assets: false })), null);
});

test('candidateProbes verify same-zone Worker canary on 0% stage and fail on Vercel', async () => {
  const probes = [
    {
      path: '/api/stack/probe-canary',
      expectStatus: 200,
      expectJson: { platform: 'workers' },
    },
  ];
  const makeGet = (canaryStatus, platform) => async (url, override) => {
    if (url.endsWith('/api/build-info')) return answer(override ? SHA : LIVE);
    if (url.endsWith('/api/stack/probe-canary')) {
      return {
        status: canaryStatus,
        build: NEW_STAMP,
        body: JSON.stringify({ app: 'learn', platform }),
      };
    }
    return { status: 200, build: override ? NEW_STAMP : OLD_STAMP, body: '' };
  };
  const ok = await unit(makeGet(200, 'workers'), { candidateProbes: probes });
  assert.deepEqual(ok.failures, []);

  const bad = await unit(makeGet(502, 'vercel'), { candidateProbes: probes });
  assert.match(bad.failures.join('; '), /candidate status 502, expected 200/);

  const wrongJson = await unit(makeGet(200, 'vercel'), {
    candidateProbes: probes,
  });
  assert.match(
    wrongJson.failures.join('; '),
    /expected platform="workers", got "vercel"/
  );
});

test('expectedProbes verifies an intentional status/redirect transition instead of requiring serving parity', async () => {
  const get = async (url, override) => {
    if (url.endsWith('/api/build-info')) return answer(SHA);
    if (!override)
      return {
        status: 307,
        location: 'https://tuturuuu.com/login',
        build: OLD_STAMP,
        body: '',
      };
    return {
      status: 308,
      location: 'https://tuturuuu.com/mira',
      build: NEW_STAMP,
      body: '',
    };
  };
  const passed = await unit(get, {
    expectedProbes: {
      '': { status: 308, location: 'https://tuturuuu.com/mira' },
    },
  });
  assert.deepEqual(passed.failures, []);

  const wrong = await unit(get, {
    expectedProbes: {
      '': { status: 308, location: 'https://tuturuuu.com/other' },
    },
  });
  assert.match(wrong.failures.join('; '), /redirect/);
});
