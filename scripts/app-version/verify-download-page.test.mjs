import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  linkTargets,
  publishedPackages,
  verifyDownloadPage,
} from './verify-download-page.mjs';

const published = JSON.parse(
  readFileSync(
    new URL('./fixtures/desktop-release-1000041.json', import.meta.url),
    'utf8'
  )
);
const [{ browser_download_url: dmg, digest }] = published.assets;
const RELEASES = 'https://github.com/tutur3u/platform/releases';
const manifest = (tag, name, patch = {}) => ({
  tag_name: tag,
  draft: false,
  prerelease: true,
  html_url: `${RELEASES}/tag/${tag}`,
  body: '',
  assets: [
    {
      name,
      state: 'uploaded',
      browser_download_url: `${RELEASES}/download/${tag}/${name}`,
      size: 25,
      digest: `sha256:${'b'.repeat(64)}`,
    },
  ],
  ...patch,
});
const WINDOWS = 'Tuturuuu-windows-x64-setup.exe';
const windows = manifest('desktop-v0.27.58-1000039', WINDOWS);
const [windowsAsset] = windows.assets;
const release = { version: '0.27.59', build: 1000041 };
const status = {
  schema: 1,
  platform: 'desktop',
  channel: 'beta',
  store: 'github-release',
  ...release,
  desktopRelease: published,
  // The page sorts the list itself, so its order does not matter.
  desktopReleases: [manifest('desktop-v0.27.58-1000036', WINDOWS), windows],
};
const link = (url) => `<a class="x" href="${url}" download="">Download</a>`;
const offering = link(dmg) + link(windowsAsset.browser_download_url);
const paused = `<p>Paused</p>${link(windowsAsset.browser_download_url)}`;

function run(
  t,
  {
    document = status,
    en = offering,
    vi = offering,
    packages = { macos: digest.slice(7) },
  } = {}
) {
  t.mock.method(console, 'log', () => {});
  let checks = 0;
  const pick = (value) => (Array.isArray(value) ? value[checks - 1] : value);
  const fetchImpl = async (url) => {
    if (url.endsWith('/desktop.json')) {
      checks += 1;
      return Response.json(document);
    }
    return new Response(pick(url.includes('/vi/') ? vi : en));
  };
  return verifyDownloadPage({
    ...release,
    packages,
    fetchImpl,
    wait: async () => {},
    attempts: 2,
  });
}

test('passes once both language pages link every published package', async (t) => {
  assert.equal(await run(t), 'offered');
  assert.equal(await run(t, { vi: [paused, offering] }), 'offered');
});

test('fails when a proven build is not offered on either page', async (t) => {
  await assert.rejects(
    run(t, { en: paused }),
    /tuturuuu.com\/download does not/
  );
  await assert.rejects(run(t, { vi: paused }), /\/vi\/download does not offer/);
  await assert.rejects(run(t, { en: link(dmg) }), /windows-x64-setup\.exe/);
});

test('counts only real links', async (t) => {
  for (const fake of [
    `<div data-href="${dmg}"></div>`,
    `<div href="${dmg}"></div>`,
    `<a data-href="${dmg}">Download</a>`,
    `<a title='href="${dmg}"'>Download</a>`,
    `<a title="> href=${dmg}">Download</a>`,
    `<!-- ${link(dmg)} -->`,
    `<script>${link(dmg)}</script>`,
    `<template>${link(dmg)}</template>`,
    `<abbr href="${dmg}">Download</abbr>`,
    `<div title='${link(dmg)}'></div>`,
    `<textarea>${link(dmg)}</textarea>`,
    `<textarea></textarea-example>${link(dmg)}</textarea>`,
    `<textarea>${link(dmg)}`,
    `<textarea></textarea\u00a0>${link(dmg)}</textarea>`,
    `<a\u00a0href="${dmg}">Download</a>`,
    `<div inert=""><div></div>${link(dmg)}</div>`,
    `<a inert href="${dmg}">Download</a>`,
    `<noscript>${link(dmg)}</noscript>`,
    `<template><template></template>${link(dmg)}</template>`,
    `<a href="/x" href="${dmg}">Download</a>`,
  ])
    await assert.rejects(run(t, { en: paused + fake }), /does not offer/, fake);
  // Streamed content sits in a hidden element until it is moved into place.
  for (const real of [
    `<div hidden id="S:0">${link(dmg)}</div>`,
    `<template id="B:0"></template><div inert></div>${link(dmg)}`,
  ])
    assert.equal(await run(t, { en: paused + real }), 'offered', real);
  assert.deepEqual([...linkTargets(`<a\n  id="a>b" HREF="/x">x</a>`)], ['/x']);
});

test('fails when the status lost the disk image or its proof', async (t) => {
  const withRelease = (patch) => ({
    ...status,
    desktopRelease: { ...published, ...patch },
  });
  await assert.rejects(
    run(t, { document: withRelease({ body: '' }) }),
    /no installed-launch proof/
  );
  const tag = published.tag_name;
  for (const assets of [
    manifest(tag, WINDOWS).assets,
    [{ ...published.assets[0], digest: `sha256:${'c'.repeat(64)}` }],
  ])
    await assert.rejects(
      run(t, { document: withRelease({ assets }) }),
      /does not list the published macos package/
    );
});

test('fails when the status never moved or cannot be read', async (t) => {
  const at = (build, patch) => ({
    ...status,
    build,
    desktopRelease: manifest(`desktop-v0.27.59-${build}`, WINDOWS, patch),
  });
  await assert.rejects(
    run(t, { document: at(1000040) }),
    /reports build 1000040/
  );
  for (const document of [
    {},
    { build: 1000042 },
    { ...status, build: 1000042 },
    { ...at(1000042), schema: 2 },
    { ...at(1000042), channel: 'stable' },
    at(1000042, { assets: [] }),
    at(1000042, { assets: [null] }),
    at(1000042, { assets: [windowsAsset] }),
    at(1000042, {
      assets: Array(2).fill(
        manifest('desktop-v0.27.59-1000042', WINDOWS).assets[0]
      ),
    }),
    at(1000042, { body: undefined }),
    at(1000042, { html_url: windows.html_url }),
    { ...at(1000042), desktopReleases: 'none' },
    { ...at(1000042), desktopReleases: [{ ...windows, assets: [null] }] },
    { ...at(1000042), desktopReleases: at(1000043).desktopRelease },
    { ...at(1000042), desktopReleases: [at(1000043).desktopRelease] },
  ])
    await assert.rejects(run(t, { document }), /unreadable/);
  // A valid newer status owns the page; its own run checks it.
  assert.equal(await run(t, { document: at(1000043), en: '' }), 'superseded');
});

test('every package of one release must be listed with its tested digest', async (t) => {
  const tag = published.tag_name;
  const [asset] = manifest(tag, WINDOWS).assets;
  const document = {
    ...status,
    desktopRelease: { ...published, assets: [...published.assets, asset] },
  };
  const packages = { macos: digest.slice(7), windows: 'b'.repeat(64) };
  const en = link(dmg) + link(asset.browser_download_url);
  assert.equal(await run(t, { document, packages, en, vi: en }), 'offered');
  await assert.rejects(
    run(t, { document, packages, en: link(dmg), vi: en }),
    /windows-x64-setup\.exe/
  );
  await assert.rejects(
    run(t, { document, packages: { ...packages, windows: 'c'.repeat(64) } }),
    /does not list the published windows package/
  );
  // Without a Mac package the release carries no launch proof.
  assert.equal(
    await run(t, {
      document: {
        ...status,
        desktopRelease: { ...published, body: '', assets: [asset] },
      },
      packages: { windows: 'b'.repeat(64) },
      en,
      vi: en,
    }),
    'offered'
  );
});

test('published packages need one digest per platform', () => {
  const sha256 = 'a'.repeat(64);
  assert.deepEqual(publishedPackages(`macos:${sha256},linux:${sha256}`), {
    macos: sha256,
    linux: sha256,
  });
  for (const value of [
    undefined,
    '',
    'macos',
    'macos:',
    `macos:${sha256},`,
    `other:${sha256}`,
    `macos:${sha256},macos:${sha256}`,
  ])
    assert.throws(() => publishedPackages(value));
});
