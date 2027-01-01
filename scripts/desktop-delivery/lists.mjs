// What the website offers of Tuturuuu for computers, read as anybody can. It has
// no credentials and changes nothing. The expected version and sums come from
// whoever allowed the release, never from the website.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const DOWNLOADS = 'https://tuturuuu.com/desktop/download/';
const NIGHTLY = 'https://tuturuuu.com/desktop/nightly/';

/**
 * `record` is what the download page reads, and `feed` what installed copies
 * read. `gone` has to stay missing: an app of version 1.0 that found a list
 * there would replace itself without asking about its data. `newest` says that
 * the files also have an address without a version.
 */
export const CHANNELS = {
  stable: {
    root: DOWNLOADS,
    record: 'latest.json',
    feed: 'native/releases.json',
    gone: ['latest/releases.json'],
    newest: true,
    app: { name: 'Tuturuuu', id: 'com.tuturuuu.desktop' },
    files: {
      image: 'Tuturuuu-macos-arm64.dmg',
      zip: 'Tuturuuu-macos-arm64.zip',
    },
  },
  nightly: {
    root: NIGHTLY,
    record: 'latest.json',
    feed: 'latest/releases.json',
    gone: [],
    newest: false,
    app: { name: 'Tuturuuu (Nightly)', id: 'com.tuturuuu.desktop.nightly' },
    files: {
      image: 'Tuturuuu-Nightly-macos-arm64.dmg',
      zip: 'Tuturuuu-Nightly-macos-arm64.zip',
    },
  },
};
export const PLATFORM = { os: 'macos', arch: 'arm64' };

const SUM = /^[a-f0-9]{64}$/u;
const COMMIT = /^[a-f0-9]{40}$/u;
const FORMS = {
  version: /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/u,
  build: /^[1-9]\d{0,9}$/u,
  sha: COMMIT,
  tools: COMMIT,
  signingRun: /^[1-9]\d{0,18}$/u,
  engineSha256: SUM,
  signedEngineSha256: SUM,
  imageSha256: SUM,
  zipSha256: SUM,
};

export const sha256 = (bytes) =>
  createHash('sha256').update(bytes).digest('hex');

/**
 * The release that is expected, from its reviewed file. All of it comes from one
 * signing run. `engineSha256` is the pinned engine before signing, which every
 * channel shares, and `signedEngineSha256` the one in these files. `tools` is
 * the commit of main with the steps that know this version.
 */
export function assertRelease(release) {
  const { channel } = release;
  assert.ok(Object.hasOwn(CHANNELS, channel ?? ''), 'Which channel?');
  const { os, arch } = release;
  assert.deepEqual({ os, arch }, PLATFORM, 'Another system');
  for (const [name, form] of Object.entries(FORMS))
    assert.match(release[name] ?? '', form, `${name} is missing or wrong`);
  assert.notEqual(
    release.engineSha256,
    release.signedEngineSha256,
    'Signing changes the engine'
  );
  assert.equal(
    Object.keys(release).length,
    Object.keys(FORMS).length + 3,
    'The release says more than it may'
  );
  return release;
}

export async function expectedFrom(env) {
  const { CHANNEL, VERSION } = env;
  assert.ok(Object.hasOwn(CHANNELS, CHANNEL ?? ''), 'Which channel?');
  assert.match(VERSION ?? '', FORMS.version, 'A version as X.Y.Z');
  const name = `${CHANNEL}-${PLATFORM.os}-${PLATFORM.arch}-${VERSION}.json`;
  const text = await readFile(new URL(`releases/${name}`, import.meta.url));
  const release = assertRelease(JSON.parse(text));
  assert.equal(release.channel, CHANNEL, 'The file is about another channel');
  assert.equal(release.version, VERSION, 'The file is about another version');
  return release;
}

/** A redirect counts as a failure, as it does for the installed app. */
export async function get(url, send = fetch) {
  const response = await send(url, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  return { status: response.status, bytes };
}

/** The record of the page names exactly this release. */
export function assertRecord(record, release) {
  const { channel, version, build } = release;
  const { app, files } = CHANNELS[channel];
  assert.equal(record.version, version, 'The page offers another version');
  assert.equal(String(record.build), build, 'The page names another build');
  assert.equal(record.name, app.name, 'The page names another app');
  assert.equal(record.app, app.id, 'The page names another app');
  assert.equal(record.processor, PLATFORM.arch, 'Another processor');
  for (const [kind, name] of Object.entries(files)) {
    const file = record.files?.[kind];
    assert.equal(file?.name, name, `The page names another ${kind}`);
    assert.equal(
      file.sha256,
      release[`${kind}Sha256`],
      `The page has another ${kind} sum`
    );
    assert.ok(Number.isSafeInteger(file.size) && file.size > 0, 'A size');
  }
  assert.ok(!Number.isNaN(Date.parse(record.published ?? '')), 'A time');
}

/** Installed copies are led to exactly this zip and to nothing else. */
export function assertFeed(list, record, { channel, version, zipSha256 }) {
  const { root, files } = CHANNELS[channel];
  assert.deepEqual(
    list,
    {
      currentRelease: version,
      releases: [
        {
          version,
          updateTo: {
            version,
            pub_date: record.published,
            name: version,
            notes: '',
            url: `${root}${version}/${files.zip}`,
            sha256: zipSha256,
            size: record.files.zip.size,
          },
        },
      ],
    },
    'Installed copies are led to something else'
  );
}

/** Reads every list of the channel and returns what a receipt keeps. */
export async function checkLists(expected, send = fetch) {
  const { root, record: page, feed, gone } = CHANNELS[expected.channel];
  const read = async (path) => {
    const { status, bytes } = await get(root + path, send);
    assert.equal(status, 200, `${path} answers ${status}`);
    return bytes;
  };
  const bytes = await read(page);
  const record = JSON.parse(bytes);
  assertRecord(record, expected);
  const list = await read(feed);
  assertFeed(JSON.parse(list), record, expected);
  const lists = { [page]: sha256(bytes), [feed]: sha256(list) };
  for (const path of gone) {
    const { status } = await get(root + path, send);
    assert.equal(status, 404, `${path} has to stay missing`);
  }
  // Only these three, so that nothing else the page may say gets into a receipt.
  const about = ({ name, size, sha256: sum }) => ({ name, size, sha256: sum });
  const { image, zip } = record.files;
  return { lists, files: { image: about(image), zip: about(zip) } };
}

/** For a channel that offers nobody anything, such as a withdrawn Nightly. */
export async function checkWithheld(channel, send = fetch) {
  assert.ok(Object.hasOwn(CHANNELS, channel ?? ''), 'Which channel?');
  const { root, record, feed, gone } = CHANNELS[channel];
  for (const path of [record, feed, ...gone]) {
    const { status } = await get(root + path, send);
    assert.equal(status, 404, `${path} answers ${status}`);
  }
}
