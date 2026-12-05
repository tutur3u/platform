import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  SEALED_ASSETS_DIR,
  foreignAssets,
  sealedAssetNames,
  smokeCandidate,
} from './serving-workers-smoke.mjs';
import { publish, SERVING_WORKERS } from './serving-workers.mjs';

const SHA = 'a'.repeat(40);
const LIVE = 'b'.repeat(40);
const SERVING = '11111111-1111-4111-8111-111111111111';
const CANDIDATE = '22222222-2222-4222-8222-222222222222';
const REHEARSAL = {
  SERVING_WORKERS_PUBLICATION: 'rehearse',
  CLOUDFLARE_API_TOKEN: 'token',
  CLOUDFLARE_ACCOUNT_ID: 'account',
};
const noSleep = async () => {};
/** A clock that only moves when the code under test sleeps. */
function fakeClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
  };
}
const ORIGIN = 'https://tuturuuu.com/roadmap';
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

/** A sealed build output holding the candidate's static assets. */
function sealedOutput({ assets = true } = {}) {
  const out = mkdtempSync(path.join(tmpdir(), 'serving-smoke-test-'));
  writeFileSync(
    path.join(out, 'serving-schedules.json'),
    JSON.stringify({ crons: [] })
  );
  if (assets) {
    const dir = path.join(out, SEALED_ASSETS_DIR, 'roadmap/assets');
    mkdirSync(dir, { recursive: true });
    for (const asset of [...BUILDS[CANDIDATE].assets, SHARED])
      writeFileSync(path.join(dir, path.posix.basename(asset)), '');
  }
  return out;
}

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
        const { versions } = JSON.parse(init.body);
        state.deployment = { id: `d${state.n}`, versions };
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
    if (pathname.endsWith('/api/build-info'))
      return new Response(
        JSON.stringify({ commitHash: BUILDS[version].commit })
      );
    if (/\.(?:js|css)$/.test(pathname)) {
      const served = [...BUILDS[version].assets, SHARED].includes(pathname);
      return new Response('', { status: served ? 200 : 404 });
    }
    return new Response(page(version), { status: 200 });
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

const servingOnly = [{ version_id: SERVING, percentage: 100 }];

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
  assert.deepEqual(smoke.reprobes, [{ page: ORIGIN, attempts: 2, foreign: 2 }]);
  assert.deepEqual(state.deployment.versions, servingOnly);
});

const OUTSIDE_VI =
  /https:\/\/tuturuuu\.com\/roadmap\/vi: 2 assets outside the sealed build after 6 reads \(styles-OLD\.css, index-OLD\.js\)/;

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

test('without a seal to attribute against, a non-200 asset is read once', async () => {
  const { options } = edge();
  const fetchImpl = options.fetchImpl;
  let reads = 0;
  await assert.rejects(
    publish('roadmap', SHA, sealedOutput({ assets: false }), {
      ...options,
      fetchImpl: async (url, init) =>
        url.endsWith('/styles-NEW.css') && reads++ === 0
          ? new Response('', { status: 404 })
          : fetchImpl(url, init),
    }),
    /styles-NEW\.css: 404/
  );
  // One read per probed page: the 404 on the first page is never re-read.
  assert.equal(reads, SERVING_WORKERS.roadmap.probes.length);
});

test('an exceeded smoke deadline stops the smoke and restores serving', async () => {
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
      smokeDeadlineMs: 20_000,
    }),
    (error) => {
      receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
      return /smoke deadline exceeded/.test(error.message);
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
      smokeDeadlineMs: 3_000,
      fetchImpl: async (url, init) => {
        const page = !url.startsWith('https://api.') && !url.includes('/api/');
        if (page && init.headers?.['Cloudflare-Workers-Version-Overrides'])
          throw new Error('edge unreachable');
        return fetchImpl(url, init);
      },
    }),
    /smoke deadline exceeded while reading https:\/\/tuturuuu\.com\/roadmap/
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
      !/another version/.test(error.message)
  );
  assert.deepEqual(state.deployment.versions, servingOnly);
});

test('the smoke needs consecutive override hits before it probes pages', async () => {
  const reads = [];
  const answers = [SHA, LIVE, SHA, SHA, SHA];
  const get = async (url, override) => {
    if (url.endsWith('/api/build-info')) {
      reads.push(override);
      return {
        status: 200,
        body: JSON.stringify({ commitHash: answers.shift() ?? SHA }),
      };
    }
    return { status: 200, body: '' };
  };
  const result = await smokeCandidate({
    origins: [ORIGIN],
    probes: [''],
    sha: SHA,
    version: CANDIDATE,
    override: 'o',
    get,
    sleep: noSleep,
  });
  assert.deepEqual(result.failures, []);
  // Hit, miss, then three consecutive hits, then the per-origin read.
  assert.equal(reads.length, 6);
});

test('an override that never holds steady stops the smoke', async () => {
  let n = 0;
  const get = async () => ({
    status: 200,
    body: JSON.stringify({ commitHash: n++ % 2 ? LIVE : SHA }),
  });
  await assert.rejects(
    smokeCandidate({
      origins: [ORIGIN],
      probes: [''],
      sha: SHA,
      version: CANDIDATE,
      override: 'o',
      get,
      sleep: noSleep,
    }),
    /override does not reach .* yet \(best 1 of 3 consecutive reads\)/
  );
});

test('sealed asset names come from the build output and ignore prefixes', () => {
  const sealed = sealedAssetNames(sealedOutput());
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
      ['/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js'],
      sealed
    ),
    []
  );
  assert.equal(sealedAssetNames(sealedOutput({ assets: false })), null);
  assert.deepEqual(foreignAssets(['/x.js'], null), []);
});
