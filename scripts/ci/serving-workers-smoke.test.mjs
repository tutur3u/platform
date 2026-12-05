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
} from './serving-workers.fixture.mjs';
import {
  foreignAssets,
  sealedAssets,
  smokeCandidate,
} from './serving-workers-smoke.mjs';
import { publish } from './serving-workers.mjs';

const ORIGIN = 'https://tuturuuu.com/roadmap';
const EMPTY_SEAL = { names: new Set(), paths: new Set() };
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
    const build = BUILDS[version].commit;
    if (pathname.endsWith('/api/build-info'))
      return stamped(JSON.stringify({ commitHash: build }), build);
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
  `https://tuturuuu\\.com/roadmap/vi: not served by the candidate after 6 reads \\(x-tuturuuu-build: ${LIVE}\\)`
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
        return stamped(`<script src="${SHARED}"></script>`, LIVE);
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
        if (url.endsWith(REAL)) return stamped('', LIVE);
        const response = await fetchImpl(url, init);
        const body = await response.text();
        return stamped(
          body.includes('index-NEW.js')
            ? `${body}<script src="${REAL}"></script>`
            : body,
          response.headers.get('x-tuturuuu-build'),
          { status: response.status }
        );
      },
    }),
    new RegExp(
      `${REAL}: 200 not from the candidate \\(x-tuturuuu-build: ${LIVE}\\)`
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
      const build = answers.shift() ?? SHA;
      return {
        status: 200,
        build,
        body: JSON.stringify({ commitHash: build }),
      };
    }
    return { status: 200, build: SHA, body: '' };
  };
  const result = await smokeCandidate({
    origins: [ORIGIN],
    probes: [''],
    sha: SHA,
    version: CANDIDATE,
    override: 'o',
    get,
    sleep: noSleep,
    sealed: EMPTY_SEAL,
  });
  assert.deepEqual(result.failures, []);
  // Hit, miss, then three consecutive hits, then the per-origin read.
  assert.equal(reads.length, 6);
});

test('an override that never holds steady stops the smoke', async () => {
  let n = 0;
  const get = async () => {
    const build = n++ % 2 ? LIVE : SHA;
    return { status: 200, build, body: JSON.stringify({ commitHash: build }) };
  };
  await assert.rejects(
    smokeCandidate({
      origins: [ORIGIN],
      probes: [''],
      sha: SHA,
      version: CANDIDATE,
      override: 'o',
      get,
      sleep: noSleep,
      sealed: EMPTY_SEAL,
    }),
    /override does not reach .* yet \(best 1 of 3 consecutive reads\)/
  );
});

test('an override that reports the candidate build without its stamp never counts', async () => {
  let reads = 0;
  const get = async () => {
    reads += 1;
    return {
      status: 200,
      build: null,
      body: JSON.stringify({ commitHash: SHA }),
    };
  };
  await assert.rejects(
    smokeCandidate({
      origins: [ORIGIN],
      probes: [''],
      sha: SHA,
      version: CANDIDATE,
      override: 'o',
      get,
      sleep: noSleep,
      sealed: EMPTY_SEAL,
    }),
    /override does not reach/
  );
  assert.equal(reads, 18);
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
