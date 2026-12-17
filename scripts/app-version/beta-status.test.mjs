import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  recordShardOf,
  shouldReplace,
  statusDocument,
} from './beta-status.mjs';

const base = {
  platform: 'ios',
  store: 'testflight',
  version: '0.27.27',
  build: '1000000',
  label: '0.27.27 (build 1000000)',
  sha: 'a'.repeat(40),
  now: new Date('2026-11-21T00:00:00Z'),
};

test('status documents carry only validated public release facts', () => {
  assert.deepEqual(statusDocument(base), {
    schema: 1,
    platform: 'ios',
    channel: 'beta',
    store: 'testflight',
    version: '0.27.27',
    build: 1000000,
    label: '0.27.27 (build 1000000)',
    sha: 'a'.repeat(40),
    publishedAt: '2026-11-21T00:00:00.000Z',
  });
  for (const change of [
    { platform: 'web' },
    { store: 'google-play-internal' },
    { version: '0.27' },
    { build: '0' },
    { sha: 'main' },
  ])
    assert.throws(() => statusDocument({ ...base, ...change }));
});

test('a late older run never moves a channel backwards', () => {
  const next = statusDocument(base);
  assert.equal(shouldReplace(null, next), true);
  assert.equal(shouldReplace({ build: 999999 }, next), true);
  assert.equal(shouldReplace({ build: 1000000 }, next), true);
  assert.equal(shouldReplace({ build: 1000001 }, next), false);
});

function fakeReleases(
  t,
  { pointer, pointerOk = true, records = [], shard = 2000, padding = 0 } = {}
) {
  const releases = new Map();
  const add = (tag, assets) =>
    releases.set(tag, { id: releases.size + 1, tag, assets });
  if (pointer !== undefined)
    add('app-release-status', [
      {
        id: 90,
        name: 'ios.json',
        state: 'uploaded',
        browser_download_url: `https://dl/ptr`,
      },
    ]);
  if (records.length)
    add(
      `app-release-status-ios-${shard}`,
      records.map((build) => ({
        id: build,
        name: `ios-${build}.json`,
        state: 'uploaded',
        browser_download_url: `https://dl/${build}`,
      }))
    );
  const calls = [];
  const byId = (id) =>
    [...releases.values()].find((release) => release.id === id);
  const request = async (path, { method = 'GET', body } = {}) => {
    calls.push(`${method} ${path}`);
    if (/\/releases\?per_page=/u.test(path)) {
      // Pad with unrelated releases so the shard lands on a later page.
      const page = Number(/[?&]page=(\d+)/u.exec(path)[1]);
      const all = [
        ...Array.from({ length: padding }, (_, i) => ({
          id: 9000 + i,
          tag_name: `v${i}`,
          assets: [],
        })),
        ...[...releases.values()].map((release) => ({
          ...release,
          tag_name: release.tag,
        })),
      ];
      return all.slice((page - 1) * 100, page * 100);
    }
    const tag = /\/releases\/tags\/(.+)$/u.exec(path)?.[1];
    if (tag) {
      if (!releases.has(tag)) {
        const error = new Error('missing');
        error.status = 404;
        throw error;
      }
      return releases.get(tag);
    }
    if (path.endsWith('/releases') && method === 'POST') {
      add(body.tag_name, []);
      return releases.get(body.tag_name);
    }
    const id = Number(/\/releases\/(\d+)$/u.exec(path)?.[1]);
    if (id) return byId(id);
    return null;
  };
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    calls.push(`${options.method ?? 'GET'} ${url}`);
    if (new URL(url).hostname === 'uploads.github.com') {
      const release = byId(Number(/releases\/(\d+)\/assets/u.exec(url)[1]));
      const name = new URL(url).searchParams.get('name');
      release.assets.push({
        id: 500 + release.assets.length,
        name,
        state: 'uploaded',
        browser_download_url: `https://dl/${name}`,
        body: JSON.parse(options.body),
      });
      return new Response('{}', { status: 201 });
    }
    if (url === 'https://dl/ptr')
      return pointerOk
        ? new Response(JSON.stringify({ build: pointer }))
        : new Response('x', { status: 503 });
    const build = Number(/(\d+)(?:\.json)?$/u.exec(String(url))?.[1]);
    return new Response(JSON.stringify({ ...base, build }));
  });
  return { calls, releases, request };
}

test('records are immutable and the pointer only moves forward', async (t) => {
  const { publishStatus } = await import('./beta-status.mjs');
  const document = statusDocument(base);

  const fresh = fakeReleases(t);
  assert.equal(
    await publishStatus({ request: fresh.request, token: 't', document }),
    'published'
  );
  assert.ok(
    fresh.releases
      .get('app-release-status-ios-2000')
      .assets.some((a) => a.name === 'ios-1000000.json')
  );
  assert.ok(
    fresh.releases
      .get('app-release-status')
      .assets.some((a) => a.name === 'ios.json')
  );

  const newer = fakeReleases(t, { pointer: 1000004 });
  assert.equal(
    await publishStatus({ request: newer.request, token: 't', document }),
    'kept'
  );
  assert.ok(!newer.calls.some((call) => call.startsWith('DELETE')));

  const unreadable = fakeReleases(t, { pointer: 1, pointerOk: false });
  await assert.rejects(
    publishStatus({ request: unreadable.request, token: 't', document }),
    /unreadable/
  );
  assert.ok(!unreadable.calls.some((call) => call.startsWith('DELETE')));

  const older = fakeReleases(t, { pointer: 999999 });
  assert.equal(
    await publishStatus({ request: older.request, token: 't', document }),
    'published'
  );
  assert.ok(older.calls.some((call) => call.startsWith('DELETE')));
});

test('a missing pointer is repaired from the highest record, never lowered', async (t) => {
  const { publishStatus } = await import('./beta-status.mjs');
  // Build 1000002 recorded itself, then failed before replacing the pointer.
  const state = fakeReleases(t, { records: [1000002] });
  await publishStatus({
    request: state.request,
    token: 't',
    document: statusDocument(base),
  });
  const pointer = state.releases
    .get('app-release-status')
    .assets.find((asset) => asset.name === 'ios.json');
  assert.equal(pointer.body.build, 1000002);
});

test('record shards stay under the GitHub asset limit', async () => {
  const { recordShardTag, RECORDS_PER_SHARD } =
    await import('./beta-status.mjs');
  assert.ok(RECORDS_PER_SHARD * 1 <= 1000);
  assert.equal(recordShardTag('ios', 1000000), 'app-release-status-ios-2000');
  assert.equal(recordShardTag('ios', 1000499), 'app-release-status-ios-2000');
  assert.equal(recordShardTag('ios', 1000500), 'app-release-status-ios-2001');
});

test('pointer repair finds the highest record in any shard', async (t) => {
  const { publishStatus } = await import('./beta-status.mjs');
  // Build 1001000 (shard 2002) recorded itself, then lost its pointer.
  const state = fakeReleases(t, { records: [1001000], shard: 2002 });
  await publishStatus({
    request: state.request,
    token: 't',
    document: statusDocument(base),
  });
  const pointer = state.releases
    .get('app-release-status')
    .assets.find((asset) => asset.name === 'ios.json');
  assert.equal(pointer.body.build, 1001000);
});

test('pointer repair follows release pagination to the end', async (t) => {
  const { publishStatus } = await import('./beta-status.mjs');
  // 5,100 unrelated releases push the newer shard past page 51.
  const state = fakeReleases(t, {
    records: [1001000],
    shard: 2002,
    padding: 5100,
  });
  await publishStatus({
    request: state.request,
    token: 't',
    document: statusDocument(base),
  });
  const pointer = state.releases
    .get('app-release-status')
    .assets.find((asset) => asset.name === 'ios.json');
  assert.equal(pointer.body.build, 1001000);
});

test('reads record shard numbers without building a pattern from the platform', () => {
  assert.equal(recordShardOf('app-release-status-ios-2000', 'ios'), 2000);
  assert.equal(recordShardOf('app-release-status-android-2', 'android'), 2);
  assert.equal(recordShardOf('app-release-status-ios-2000', 'android'), null);
  assert.equal(recordShardOf('app-release-status-ios-2000-x', 'ios'), null);
  assert.equal(recordShardOf('app-release-status-ios-', 'ios'), null);
  assert.equal(recordShardOf('app-release-status', 'ios'), null);
  assert.equal(recordShardOf(undefined, 'ios'), null);
  assert.throws(() => recordShardOf('app-release-status-.*-1', '.*'));
  assert.throws(() => recordShardOf('x', 'windows'));
});

test('a corrected desktop pointer replaces a wrong one, and a stale record never does', async (t) => {
  const { publishStatus } = await import('./beta-status.mjs');
  const published = JSON.parse(
    readFileSync(
      new URL('./fixtures/desktop-release-1000041.json', import.meta.url),
      'utf8'
    )
  );
  const document = {
    ...base,
    platform: 'desktop',
    store: 'github-release',
    version: '0.27.59',
    build: 1000041,
    sha: published.target_commitish,
  };
  const bare = { ...published, body: '' };
  delete bare.target_commitish;
  const marker = (value) =>
    value.desktopRelease.body.includes('macos-installed');

  // Runs one status report against a record whose snapshot lacks the marker.
  const report = async (pointer, next) => {
    const record = { ...document, desktopRelease: bare };
    const files = { ptr: pointer, record };
    const uploads = [];
    const shard = {
      id: 1,
      tag_name: 'app-release-status-desktop-2000',
      assets: [
        {
          id: 2,
          name: 'desktop-1000041.json',
          state: 'uploaded',
          browser_download_url: 'https://dl/record',
        },
        {
          id: 3,
          name: `desktop-${next.build}.json`,
          state: 'uploaded',
          browser_download_url: 'https://dl/record',
        },
      ],
    };
    const request = async (path) => {
      if (path.endsWith(`/tags/${published.tag_name}`)) return published;
      if (path.endsWith('/tags/app-release-status'))
        return {
          id: 4,
          assets: pointer
            ? [
                {
                  id: 5,
                  name: 'desktop.json',
                  state: 'uploaded',
                  browser_download_url: 'https://dl/ptr',
                },
              ]
            : [],
        };
      if (path.includes('/tags/')) return shard;
      if (path.includes('/releases?')) return [shard];
      return null;
    };
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      if (options.method === 'POST') {
        uploads.push(JSON.parse(options.body));
        return new Response('{}', { status: 201 });
      }
      return Response.json(files[String(url).split('/').at(-1)]);
    });
    const result = await publishStatus({ request, token: 't', document: next });
    return { result, uploads };
  };

  const fresh = {
    ...document,
    ...(await (
      await import('./desktop-manifest.mjs')
    ).readDesktopDownloads(
      async (path) => (path.includes('/tags/') ? published : []),
      document
    )),
  };
  const wrong = { ...document, desktopRelease: bare };
  const corrected = await report(wrong, fresh);
  assert.equal(corrected.result, 'published');
  assert.equal(marker(corrected.uploads[0]), true);

  // Reporting the same facts again changes nothing.
  assert.equal((await report(fresh, fresh)).result, 'kept');

  // An older run finishing late finds the record of build 1000041.
  const late = { ...wrong, version: '0.27.58', build: 1000040 };
  assert.equal((await report(fresh, late)).result, 'kept');
  const restored = await report(null, late);
  assert.equal(restored.uploads[0].build, 1000041);
  assert.equal(marker(restored.uploads[0]), true);
});
