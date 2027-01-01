import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { APP_WORKFLOWS } from './main-follow-affected.mjs';
import { ENROLLED } from './main-follow-hourly.mjs';
import {
  assetBases,
  assetSample,
  verifyAssets,
} from './serving-worker-assets.mjs';
import { publish } from './serving-workers.mjs';
import {
  CANDIDATE,
  SERVING,
  SHA,
  fakeClock,
  harness,
  servingOnly,
  stamped,
  stampOf,
} from './serving-workers.fixture.mjs';

const base = 'https://tuturuuu.com/contacts';
const stamp = stampOf('contacts', CANDIDATE);
const main = '/assets/index-AB.js';
const lazy = '/assets/dialog-CD.js';
const css = '/assets/theme-EF.css';
const urls = [main, lazy, css].map((file) => base + file);
function asset(url, version = stamp) {
  return stamped('content', version, {
    headers: {
      'content-type': url.endsWith('.css')
        ? 'text/css; charset=utf-8'
        : 'application/javascript',
    },
  });
}

test('every enrolled app has a public asset route', () => {
  // The wave-1 publisher has its own checks and never reads this list.
  const wave1 = 'wave1-native-production.yaml';
  for (const app of ENROLLED)
    assert.equal(assetBases.has(app), APP_WORKFLOWS[app] !== wave1, app);
  assert.equal(assetBases.get('admin'), 'https://tuturuuu.com/admin');
  assert.equal(assetBases.get('rewise'), 'https://rewise.tuturuuu.com');
  assert.equal(assetBases.get('track'), 'https://track.tuturuuu.com');
  assert.equal(assetBases.get('docs-app'), 'https://tuturuuu.com/docs');
  assert.equal(assetBases.get('marketing'), 'https://tuturuuu.com');
  assert.equal(assetBases.get('contacts'), base);
  assert.equal(assetBases.get('ai'), 'https://ai.tuturuuu.com');
  for (const app of ['git', 'wiki', 'external'])
    assert.equal(assetBases.get(app), 'https://tuturuuu.com/' + app);
});

test('keep page dependencies and named entries alongside forty spread chunks', () => {
  const files = Array.from(
    { length: 300 },
    (_, i) => '/assets/chunk-' + String(i).padStart(3, '0') + '.js'
  );
  const entries = [
    '/assets/entry-client-Q.js',
    '/assets/main-Z.js',
    '/assets/styles-X.css',
    main,
  ];
  const linked = base + '/assets/other-X.js';
  const old = '/assets/index-OLD.js';
  const paths = [...files, ...entries, css, old, '/contacts' + main, '/x.png'];
  const chosen = assetSample(base, paths, [linked], { [old]: 'digest' });
  assert.ok(chosen.includes(linked));
  for (const file of [...entries, css, files[0], files.at(-1)])
    assert.ok(chosen.includes(base + file), file);
  assert.equal(chosen.length, entries.length + 1 + 40);
  assert.ok(!chosen.includes(base + old));
  assert.deepEqual(
    assetSample(base, [main, css], []).sort(),
    [base + main, base + css].sort()
  );
  assert.throws(() => assetSample(base, [], []), /No JavaScript/);
});

test('only missing files are retried, even when CSS and JavaScript share a batch', async () => {
  const calls = [];
  const keys = new Set();
  let report;
  await verifyAssets({
    urls,
    stamp,
    ...fakeClock(),
    record: (_, detail) => {
      report = detail;
    },
    fetchImpl: async (request) => {
      keys.add(request);
      const url = request.split('?')[0];
      calls.push(url);
      if (url === urls[1] && calls.length === 2)
        return new Response(null, { status: 404 });
      return asset(url);
    },
  });
  assert.deepEqual(calls, [...urls, urls[1]]);
  assert.equal(keys.size, 4);
  assert.deepEqual(report.retried, [urls[1]]);
});

for (const [reason, response] of [
  ['wrong version', () => asset(urls[0], stampOf('contacts', SERVING))],
  ['wrong type', () => stamped('<html>', stamp)],
  [
    'empty body',
    () =>
      stamped('', stamp, { headers: { 'content-type': 'text/javascript' } }),
  ],
]) {
  test('a 200 with ' + reason + ' cannot pass', async () => {
    const clock = fakeClock();
    await assert.rejects(
      verifyAssets({
        urls: [urls[0]],
        stamp,
        ...clock,
        fetchImpl: response,
        record: () => {},
      }),
      new RegExp(reason)
    );
    assert.ok(clock.now() <= 120000);
  });
}

test('a response that consumes the remaining stage window cannot pass', async () => {
  const clock = fakeClock();
  await assert.rejects(
    verifyAssets({
      urls: [urls[0]],
      stamp,
      override: 'staged',
      ...clock,
      stageWindow: { deadlineAt: 50 },
      record: () => {},
      fetchImpl: async (url) => {
        await clock.sleep(51);
        return asset(url);
      },
    }),
    /staged assets 0\/1/
  );
  assert.equal(clock.now(), 51);
});

// A signed-out redirect provides no page assets. The sealed build still
// contains a script that only signed-in visitors would request.
function release(miss, guardPublisherWrites) {
  const { out, state, options } = harness({
    appName: 'contacts',
    output: { worker: 'tuturuuu-contacts', assets: [main, lazy, css] },
  });
  const clock = fakeClock();
  const summary = join(out, 'summary');
  const receiptPath = join(out, 'receipt.json');
  const reads = { staged: [], public: [] };
  const run = () =>
    publish('contacts', SHA, out, {
      ...options,
      ...clock,
      guardPublisherWrites,
      receiptPath,
      env: { ...options.env, GITHUB_STEP_SUMMARY: summary },
      fetchImpl: async (url, init) => {
        if (!url.startsWith(base)) return options.fetchImpl(url, init);
        const override = init.headers['Cloudflare-Workers-Version-Overrides'];
        const phase = override ? 'staged' : 'public';
        const version = override
          ? CANDIDATE
          : state.deployment.versions.find((v) => v.percentage === 100)
              .version_id;
        const build = stampOf('contacts', version);
        if (url.endsWith('/api/build-info'))
          return stamped(
            JSON.stringify({
              appName: 'contacts',
              commitHash: version === CANDIDATE ? SHA : 'b'.repeat(40),
            }),
            build
          );
        if (url === base)
          return stamped('', build, {
            status: 307,
            headers: { location: '/login' },
          });
        const clean = url.split('?')[0];
        reads[phase].push(clean);
        if (miss === phase && clean === base + lazy)
          return new Response(null, { status: 404 });
        return asset(clean, build);
      },
    });
  return { run, reads, state, summary, receiptPath };
}

for (const guarded of [true, false]) {
  test('a staged miss prevents assignment, guarded=' + guarded, async () => {
    const { run, reads, state } = release('staged', guarded);
    await assert.rejects(run(), /staged assets 2\/3/);
    assert.deepEqual(state.deployment.versions, servingOnly);
    assert.ok(
      !state.writes.some((versions) =>
        versions.some((v) => v.version_id === CANDIDATE && v.percentage === 100)
      )
    );
    assert.deepEqual(reads.public, []);
  });
  test(
    'a public miss fails the run and reports the serving candidate, guarded=' +
      guarded,
    async () => {
      const { run, reads, state, summary, receiptPath } = release(
        'public',
        guarded
      );
      await assert.rejects(run(), /public assets 2\/3/);
      assert.deepEqual(state.deployment.versions, [
        { version_id: CANDIDATE, percentage: 100 },
      ]);
      assert.deepEqual(new Set(reads.public), new Set(reads.staged));
      assert.match(readFileSync(summary, 'utf8'), /public assets 2\/3.*failed/);
      const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
      assert.equal(receipt.outcome, 'failed');
      assert.equal(receipt.latestIsNotServing, false);
    }
  );
}
test('all sealed sample URLs are read again without override after assignment', async () => {
  const { run, reads } = release(null, true);
  assert.equal((await run()).outcome, 'published');
  assert.deepEqual(reads.staged.sort(), [...urls].sort());
  assert.deepEqual(reads.public.sort(), [...urls].sort());
});

for (const warm of [true, false]) {
  test(
    'a ' +
      (warm ? 'warm' : 'cold') +
      ' gateway cache cannot answer for another phase',
    async () => {
      const url = 'https://tuturuuu.com/assets/index-xyz.js';
      const cache = new Map();
      if (warm) cache.set(url, stampOf('marketing', SERVING));
      const originReads = [];
      const options = {
        urls: [url],
        stamp: stampOf('marketing', CANDIDATE),
        ...fakeClock(),
        record: () => {},
        fetchImpl: async (key, init) => {
          const staged = !!init.headers['Cloudflare-Workers-Version-Overrides'];
          if (!cache.has(key)) {
            originReads.push(staged ? 'staged' : 'public');
            if (!staged) return new Response(null, { status: 404 });
            cache.set(key, stampOf('marketing', CANDIDATE));
          }
          return asset(url, cache.get(key));
        },
      };
      await verifyAssets({ ...options, override: 'staged' });
      assert.equal(
        cache.get(url),
        warm ? stampOf('marketing', SERVING) : undefined
      );
      await assert.rejects(verifyAssets(options), /public assets 0\/1/);
      assert.deepEqual(originReads.slice(0, 2), ['staged', 'public']);
    }
  );
}
