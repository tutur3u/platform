import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  provenMacosMarker,
  readDesktopDownloads,
  readDesktopManifest,
  updatesDesktopManifest,
} from './desktop-manifest.mjs';

const status = {
  platform: 'desktop',
  version: '0.27.29',
  build: 1000002,
  sha: 'a'.repeat(40),
};
const tag = 'desktop-v0.27.29-1000002';
const base = 'https://github.com/tutur3u/platform/releases';
const asset = (name) => ({
  name,
  state: 'uploaded',
  browser_download_url: `${base}/download/${tag}/${name}`,
  digest: `sha256:${'b'.repeat(64)}`,
  size: 25,
});
const linux = asset('Tuturuuu-linux-x64.deb');
const windows = asset('Tuturuuu-windows-x64-setup.exe');
const release = {
  tag_name: tag,
  target_commitish: status.sha,
  html_url: `${base}/tag/${tag}`,
  draft: false,
  prerelease: true,
  assets: [linux],
};

test('derives the public manifest from the exact published ledger release', async () => {
  const manifest = await readDesktopManifest(async (path) => {
    assert.equal(path, `/repos/tutur3u/platform/releases/tags/${tag}`);
    return {
      ...release,
      assets: [linux, windows],
      body: '## Known issues\n- Windows packages are UNSIGNED for now. SmartScreen may warn.',
    };
  }, status);
  assert.deepEqual(manifest, {
    tag_name: tag,
    html_url: release.html_url,
    draft: false,
    prerelease: true,
    body: '- Windows packages are UNSIGNED for now.',
    assets: [linux, windows],
  });
});

test('rejects drafts, source mismatch, unknown files, and releases without a verified package', async () => {
  for (const patch of [
    { draft: true },
    { target_commitish: 'f'.repeat(40) },
    { assets: [linux, linux] },
    { assets: [{ ...linux, state: 'starter' }] },
    {
      assets: [
        { ...linux, browser_download_url: 'https://example.com/app.deb' },
      ],
    },
    { assets: [{ ...linux, digest: null }] },
    { assets: [linux, { ...linux, name: 'notes.txt' }] },
    { assets: [linux, null] },
  ]) {
    await assert.rejects(() =>
      readDesktopManifest(async () => ({ ...release, ...patch }), status)
    );
  }
});

const published = JSON.parse(
  readFileSync(
    new URL('./fixtures/desktop-release-1000041.json', import.meta.url),
    'utf8'
  )
);
const current = {
  platform: 'desktop',
  version: '0.27.59',
  build: 1000041,
  sha: published.target_commitish,
};
const markerLine = published.body
  .split('\n')
  .find((line) => line.includes('macos-installed'));

test('keeps the installed-launch marker of the exact published disk image', async () => {
  const manifest = await readDesktopManifest(async () => published, current);
  assert.equal(manifest.body, markerLine);

  const [{ digest }] = published.assets;
  const tag = published.tag_name;
  assert.equal(provenMacosMarker(published.body, tag, digest), markerLine);
  assert.equal(
    provenMacosMarker(`Notes\r\n${markerLine}\r\nMore`, tag, digest),
    markerLine
  );
  for (const [body, forTag, forDigest] of [
    [undefined, tag, digest],
    ['', tag, digest],
    [`${markerLine}\n${markerLine}`, tag, digest],
    [`${markerLine}\n<!-- tuturuuu-desktop-macos-installed -->`, tag, digest],
    [` ${markerLine}`, tag, digest],
    [markerLine.replace('"}', '","x":"'), tag, digest],
    [markerLine, 'desktop-v0.27.59-1000042', digest],
    [markerLine, tag, `sha256:${'b'.repeat(64)}`],
    [markerLine, tag, undefined],
    // A lone carriage return still separates lines.
    [`${markerLine}\r${markerLine} trailing`, tag, digest],
    [markerLine.replace(/"([a-f0-9]{64})"/u, '["$1"]'), tag, digest],
    [markerLine.replace(/"[a-f0-9]{64}"/u, '{"toString":null}'), tag, digest],
    [markerLine.replace('{"tag":', `{"tag":"${tag}","tag":`), tag, digest],
    [markerLine.replace(',', `,"sha256":"${'b'.repeat(64)}",`), tag, digest],
    [markerLine.replace(',', ', '), tag, digest],
  ])
    assert.equal(provenMacosMarker(body, forTag, forDigest), null);
});

const releaseOf = (build, names, patch = {}) => {
  const name = `desktop-v0.27.58-${build}`;
  return {
    ...release,
    tag_name: name,
    html_url: `${base}/tag/${name}`,
    assets: names.map((file) => ({
      ...asset(file),
      browser_download_url: `${base}/download/${name}/${file}`,
      ...patch,
    })),
  };
};
const LINUX = 'Tuturuuu-linux-x64.deb';
const WINDOWS = 'Tuturuuu-windows-x64-setup.exe';
const requestFor =
  (pages, paths = []) =>
  async (path) => {
    paths.push(path);
    if (path.includes('/tags/')) return published;
    return pages[Number(/[?&]page=(\d+)/u.exec(path)[1]) - 1] ?? [];
  };

test('lists the newest earlier package of every other platform', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const filler = Array.from({ length: 98 }, (_, i) => ({ tag_name: `v${i}` }));
  const paths = [];
  const { desktopReleases } = await readDesktopDownloads(
    requestFor(
      [
        // A newer build and a draft never count as earlier releases.
        [
          releaseOf(1000043, [LINUX, WINDOWS]),
          { ...releaseOf(1000038, [WINDOWS]), draft: true },
          ...filler,
        ],
        [
          releaseOf(1000035, [LINUX]),
          releaseOf(1000040, [LINUX]),
          releaseOf(1000039, [WINDOWS], { digest: null }),
          releaseOf(1000036, [LINUX, WINDOWS]),
        ],
      ],
      paths
    ),
    current
  );
  assert.deepEqual(
    desktopReleases.map((item) => item.tag_name),
    ['desktop-v0.27.58-1000040', 'desktop-v0.27.58-1000036']
  );
  assert.equal(paths.filter((path) => path.includes('per_page')).length, 2);
});

test('reads every page, since releases are not listed by build', async () => {
  const filler = (count) =>
    Array.from({ length: count }, (_, i) => ({ tag_name: `v${i}` }));
  const { desktopReleases } = await readDesktopDownloads(
    requestFor([
      [releaseOf(1000030, [LINUX, WINDOWS]), ...filler(99)],
      [releaseOf(1000040, [WINDOWS])],
    ]),
    current
  );
  assert.deepEqual(
    desktopReleases.map((item) => item.tag_name),
    ['desktop-v0.27.58-1000040', 'desktop-v0.27.58-1000030']
  );
  // A list that never ends is an error, never a partial answer.
  let pages = 0;
  await assert.rejects(
    readDesktopDownloads(async (path) => {
      if (path.includes('/tags/')) return published;
      pages += 1;
      return filler(100);
    }, current),
    /too long/
  );
  assert.equal(pages, 100);
});

test('lists only older releases, and macOS only with its proof', async () => {
  const MACOS = 'Tuturuuu-macos-universal.dmg';
  const unproven = { ...published, body: '' };
  const proven = releaseOf(1000037, [MACOS]);
  proven.body = `<!-- tuturuuu-desktop-macos-installed ${JSON.stringify({
    tag: proven.tag_name,
    sha256: proven.assets[0].digest.slice(7),
  })} -->`;
  const own = releaseOf(1000041, [WINDOWS]);
  const { desktopReleases } = await readDesktopDownloads(
    async (path) =>
      path.includes('/tags/')
        ? unproven
        : [own, releaseOf(1000040, [MACOS, LINUX]), proven],
    current
  );
  assert.deepEqual(
    desktopReleases.map((item) => item.tag_name),
    ['desktop-v0.27.58-1000040', proven.tag_name]
  );
});

test('ignores builds that older tags took from CI runs', async () => {
  const legacy = releaseOf(1000040, [WINDOWS]);
  const rename = (value) => value.replace('0.27.58', '0.27.26');
  const { desktopReleases } = await readDesktopDownloads(
    requestFor([
      [
        {
          ...legacy,
          tag_name: rename(legacy.tag_name),
          html_url: rename(legacy.html_url),
          assets: legacy.assets.map((item) => ({
            ...item,
            browser_download_url: rename(item.browser_download_url),
          })),
        },
        releaseOf(1000038, [WINDOWS]),
      ],
    ]),
    current
  );
  assert.deepEqual(
    desktopReleases.map((item) => item.tag_name),
    ['desktop-v0.27.58-1000038']
  );
});

test('a package that does not verify never hides its siblings', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const mixed = releaseOf(1000040, [LINUX, WINDOWS]);
  mixed.assets[0].digest = null;
  const { desktopReleases } = await readDesktopDownloads(
    requestFor([[mixed, releaseOf(1000038, [LINUX])]]),
    current
  );
  assert.deepEqual(
    desktopReleases.map(({ tag_name, assets }) => [
      tag_name,
      assets.map(({ name }) => name),
    ]),
    [
      ['desktop-v0.27.58-1000040', [WINDOWS]],
      ['desktop-v0.27.58-1000038', [LINUX]],
    ]
  );
  assert.equal(warn.mock.callCount(), 1);

  // The same holds for the release being reported.
  const manifest = await readDesktopManifest(
    async () => ({
      ...release,
      assets: [linux, windows, windows],
    }),
    status
  );
  assert.deepEqual(manifest.assets, [linux]);
});

test('a platform without any valid package never hides the others', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const downloads = await readDesktopDownloads(
    requestFor([[releaseOf(1000040, [LINUX])]]),
    current
  );
  assert.deepEqual(
    downloads.desktopReleases.map((item) => item.tag_name),
    ['desktop-v0.27.58-1000040']
  );
  assert.equal(downloads.desktopRelease.tag_name, published.tag_name);
  // An unreadable listing is an outage, not an empty catalog.
  await assert.rejects(
    readDesktopDownloads(
      async (path) => (path.includes('/tags/') ? published : { message: 'x' }),
      current
    ),
    /unreadable/
  );
});

test('same-build status updates never drop or change a published package', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const notes = new Map();
  const updates = (current, target) =>
    updatesDesktopManifest(
      async (path) => {
        const release = notes.get(path.split('/tags/')[1]);
        if (!release) throw new Error('Not Found');
        return release;
      },
      current,
      target
    );
  const withAssets = (assets, extra = {}) => ({
    ...status,
    desktopRelease: { tag_name: tag, body: '', assets },
    ...extra,
  });
  const before = withAssets([linux]);
  assert.equal(await updates(status, before), true);
  assert.equal(await updates(before, withAssets([linux, windows])), true);
  assert.equal(await updates(before, withAssets([linux])), false);
  assert.equal(await updates(before, withAssets([windows])), false);
  assert.equal(
    await updates(
      before,
      withAssets([{ ...linux, digest: `${windows.digest}0` }, windows])
    ),
    false
  );
  // A published disk image stays listed even without its proof.
  const image = asset('Tuturuuu-macos-universal.dmg');
  assert.equal(
    await updates(withAssets([linux, image]), withAssets([linux])),
    false
  );
  // The same rules protect the packages listed from earlier releases.
  const listing = (...desktopReleases) =>
    withAssets([linux], { desktopReleases });
  const older = listing(releaseOf(1000001, [WINDOWS]));
  assert.equal(await updates(older, listing()), false);
  assert.equal(
    await updates(
      older,
      listing(releaseOf(1000001, [WINDOWS], { digest: linux.digest + 'f' }))
    ),
    false
  );
  assert.equal(
    await updates(older, listing(releaseOf(1000000, [WINDOWS]))),
    false
  );
  assert.equal(
    await updates(listing(releaseOf(1000000, [WINDOWS])), older),
    true
  );
  // An earlier macOS package leaves the list only when its published notes no
  // longer prove that same disk image.
  const macos = releaseOf(1000001, ['Tuturuuu-macos-universal.dmg']);
  const [{ digest }] = macos.assets;
  macos.body = `<!-- tuturuuu-desktop-macos-installed ${JSON.stringify({
    tag: macos.tag_name,
    sha256: digest.slice(7),
  })} -->`;
  const patched = (patch) => [{ ...macos.assets[0], ...patch }];
  for (const [published, removed] of [
    [undefined, false],
    [macos, false],
    [{ ...macos, assets: patched({ state: 'starter' }) }, false],
    [{ ...macos, body: '', assets: patched({ state: 'starter' }) }, false],
    [
      {
        ...macos,
        body: '',
        assets: patched({ digest: `${digest.slice(0, -1)}c` }),
      },
      false,
    ],
    [{ ...macos, body: '' }, true],
    [{ ...macos, body: `${macos.body}\n${macos.body} trailing` }, true],
  ]) {
    notes.set(macos.tag_name, published);
    assert.equal(await updates(listing(macos), listing()), removed);
  }
  // Ambiguous notes on the reported release do not make it the offered build.
  notes.set(macos.tag_name, {
    ...macos,
    assets: patched({ state: 'starter' }),
  });
  const ambiguous = withAssets([linux, image], { desktopReleases: [macos] });
  const line = macos.body.replace(macos.tag_name, tag);
  ambiguous.desktopRelease.body = `${line}\n${line}`;
  assert.equal(
    await updates(
      ambiguous,
      withAssets([linux, image], { desktopReleases: [] })
    ),
    false
  );
  // A published status that cannot be read in part is still corrected.
  const unnamed = withAssets([linux, { ...image, digest: null }]);
  assert.equal(await updates(unnamed, withAssets([linux, image])), true);
  const full = withAssets([linux, image]);
  for (const body of [{}, null, 7])
    assert.equal(
      await updates(
        { ...full, desktopRelease: { ...full.desktopRelease, body } },
        full
      ),
      true
    );
  // Corrected notes and a first list of earlier releases replace the pointer.
  const proven = withAssets([linux]);
  proven.desktopRelease.body = markerLine;
  assert.equal(await updates(before, proven), true);
  assert.equal(
    await updates(before, withAssets([linux], { desktopReleases: [] })),
    true
  );
  for (const change of [
    { sha: 'f'.repeat(40) },
    { version: '0.27.30' },
    { build: 1000003 },
    { platform: 'ios' },
  ])
    assert.equal(await updates(before, { ...proven, ...change }), false);
});
