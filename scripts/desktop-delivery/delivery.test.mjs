import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fetchRelease } from './download.mjs';
import {
  assertRelease,
  CHANNELS,
  checkLists,
  checkWithheld,
  expectedFrom,
} from './lists.mjs';
import { receipt } from './receipt.mjs';

const sum = (text) => createHash('sha256').update(text).digest('hex');
const BYTES = { image: 'a disk image', zip: 'a zip' };
const PUBLISHED = '2026-12-30T12:51:45.958Z';
const release = (channel = 'stable') => ({
  channel,
  os: 'macos',
  arch: 'arm64',
  version: '1.1.1',
  build: '10101',
  sha: 'a'.repeat(40),
  signingRun: '1',
  engineSha256: 'c'.repeat(64),
  signedEngineSha256: 'd'.repeat(64),
  imageSha256: sum(BYTES.image),
  zipSha256: sum(BYTES.zip),
  tools: 'b'.repeat(40),
});

/** A website that offers exactly this release. */
function website(channel = 'stable') {
  const { root, record, feed, app, files, newest } = CHANNELS[channel];
  const version = '1.1.1';
  const about = Object.fromEntries(
    Object.entries(files).map(([kind, name]) => [
      kind,
      { name, size: BYTES[kind].length, sha256: sum(BYTES[kind]) },
    ])
  );
  const page = {
    version,
    build: 10101,
    published: PUBLISHED,
    name: app.name,
    app: app.id,
    processor: 'arm64',
    macos: '13.0',
    files: about,
  };
  const list = {
    currentRelease: version,
    releases: [
      {
        version,
        updateTo: {
          version,
          pub_date: PUBLISHED,
          name: version,
          notes: '',
          url: `${root}${version}/${files.zip}`,
          sha256: about.zip.sha256,
          size: about.zip.size,
        },
      },
    ],
  };
  const pages = {
    [root + record]: JSON.stringify(page),
    [root + feed]: JSON.stringify(list),
  };
  for (const [kind, name] of Object.entries(files))
    for (const at of newest ? [version, 'latest'] : [version])
      pages[`${root}${at}/${name}`] = BYTES[kind];
  const send = async (url, options) => {
    assert.equal(options.redirect, 'error');
    const body = pages[url];
    return new Response(body ?? '', { status: body === undefined ? 404 : 200 });
  };
  const change = (path, edit) => {
    const value = JSON.parse(pages[root + path]);
    edit(value);
    pages[root + path] = JSON.stringify(value);
  };
  return { root, record, feed, files, pages, send, change };
}

for (const channel of ['stable', 'nightly'])
  test(`the lists of ${channel} name the allowed release`, async () => {
    const { send, record, feed, files, change } = website(channel);
    change(record, (page) => (page.files.zip.more = 'unexpected'));
    const found = await checkLists(release(channel), send);
    assert.deepEqual(found.files.zip, {
      name: files.zip,
      size: BYTES.zip.length,
      sha256: sum(BYTES.zip),
    });
    assert.deepEqual(Object.keys(found.lists), [record, feed]);
  });

test('the page has to name this version, build, app and both files', async () => {
  const other = 'f'.repeat(64);
  for (const edit of [
    (page) => (page.version = '1.1.0'),
    (page) => (page.build = 10100),
    (page) => (page.app = 'com.example'),
    (page) => (page.processor = 'x64'),
    (page) => (page.files.image.sha256 = other),
    (page) => (page.files.zip.sha256 = other),
    (page) => (page.files.zip.size = 0),
    (page) => delete page.files.image,
  ]) {
    const { send, record, change } = website();
    change(record, edit);
    await assert.rejects(checkLists(release(), send));
  }
});

test('installed copies may be led to nothing else', async () => {
  for (const edit of [
    (list) => (list.currentRelease = '1.1.0'),
    (list) => list.releases.push(list.releases[0]),
    (list) => (list.releases[0].updateTo.url = 'https://example.com/app.zip'),
    (list) => (list.releases[0].updateTo.sha256 = 'f'.repeat(64)),
    (list) => (list.releases[0].updateTo.size += 1),
    (list) => (list.releases[0].updateTo.more = true),
  ]) {
    const { send, feed, change } = website();
    change(feed, edit);
    await assert.rejects(checkLists(release(), send), /led to something else/u);
  }
});

test('a missing list and a list for version 1.0 both stop it', async () => {
  const without = website();
  delete without.pages[without.root + without.feed];
  await assert.rejects(checkLists(release(), without.send), /404/u);
  const old = website();
  old.pages[`${old.root}latest/releases.json`] = '{}';
  await assert.rejects(checkLists(release(), old.send), /has to stay missing/u);
});

test('a withheld channel offers nothing at all', async () => {
  const { send, pages, root, record } = website('nightly');
  for (const url of Object.keys(pages)) delete pages[url];
  await checkWithheld('nightly', send);
  pages[root + record] = '{}';
  await assert.rejects(checkWithheld('nightly', send), /answers 200/u);
});

test('both addresses of every file are read, and another file stops it', async () => {
  const folder = async () =>
    join(await mkdtemp(join(tmpdir(), 'delivery-')), 'x');
  const good = website();
  const at = await folder();
  await fetchRelease(release(), at, good.send);
  assert.deepEqual((await readdir(at)).sort(), [
    'SHA256SUMS',
    good.files.image,
    good.files.zip,
    'releases.json',
  ]);
  const rows = (await readFile(join(at, 'SHA256SUMS'), 'utf8')).trim();
  for (const row of rows.split('\n')) {
    const [hash, name] = row.split('  ');
    assert.equal(sum(await readFile(join(at, name))), hash);
  }
  for (const place of ['1.1.1', 'latest'])
    for (const name of Object.values(good.files))
      for (const body of ['a dusk image', 'a zap', 'much longer than it', '']) {
        const bad = website();
        bad.pages[`${bad.root}${place}/${name}`] = body;
        await assert.rejects(fetchRelease(release(), await folder(), bad.send));
      }
});

test('a release without one full value is refused', () => {
  assertRelease(release());
  for (const name of Object.keys(release())) {
    const without = release();
    delete without[name];
    assert.throws(() => assertRelease(without), undefined, name);
    for (const value of ['', 'x', null, 1])
      assert.throws(
        () => assertRelease({ ...release(), [name]: value }),
        undefined,
        `${name} ${value}`
      );
  }
  assert.throws(() => assertRelease({ ...release(), arch: 'x64' }));
  assert.throws(() => assertRelease({ ...release(), more: 'text' }));
});

test('the sum before signing never stands for the signed engine', () => {
  const { engineSha256 } = release();
  assert.throws(
    () => assertRelease({ ...release(), signedEngineSha256: engineSha256 }),
    /Signing changes the engine/u
  );
});

test('every reviewed file is complete and has the name of its release', async () => {
  const names = await readdir(new URL('releases/', import.meta.url));
  assert.ok(names.length > 0);
  for (const name of names) {
    const [, CHANNEL, VERSION] =
      /^(stable|nightly)-macos-arm64-([\d.]+)\.json$/u.exec(name) ?? [];
    const expected = await expectedFrom({ CHANNEL, VERSION });
    assert.equal(expected.version, VERSION);
  }
  for (const VERSION of ['9.9.9', '../1.1.1', '', undefined])
    await assert.rejects(expectedFrom({ CHANNEL: 'stable', VERSION }));
});

test('a receipt binds both engines, the files and the run', () => {
  const env = { GITHUB_RUN_ID: '1', GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: 'b' };
  const value = receipt(
    'download',
    release(),
    { feed: true },
    env,
    new Date(0)
  );
  const { zipSha256, ...rest } = release();
  assert.deepEqual(value, {
    schema: 1,
    check: 'download',
    ...rest,
    artifactSha256: zipSha256,
    feed: true,
    run: { id: '1', attempt: '1', sha: 'b' },
    checkedAt: '1970-01-01T00:00:00.000Z',
  });
});
