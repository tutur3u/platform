import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

const RELEASES =
  'https://github.com/tutur3u/platform/releases/download/desktop-nightly-';
export const FEED_URL = `${RELEASES}latest/releases.json`;
export const DISK_IMAGE = 'Tuturuuu-Desktop-Nightly-macos-arm64.dmg';
export const UPDATE = 'Tuturuuu-Desktop-Nightly-macos-arm64.zip';
export const FEED = 'releases.json';
export const CHECKSUMS = 'SHA256SUMS';
export const RELEASE_FILES = [DISK_IMAGE, UPDATE, FEED];

/** Squirrel compares versions as numbers, so nothing but X.Y.Z is released. */
function assertVersion(version) {
  if (!/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/u.test(version))
    throw new Error('Release versions must be numeric X.Y.Z');
}

export async function describeFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { sha256: hash.digest('hex'), size: (await stat(path)).size };
}

/** The feed that the installed app reads from the latest release. */
export function updateFeed(version, published, { sha256, size }) {
  assertVersion(version);
  if (
    !/^[a-f0-9]{64}$/u.test(sha256) ||
    !Number.isSafeInteger(size) ||
    size < 1
  )
    throw new Error('The update needs a digest and a size');
  return {
    currentRelease: version,
    releases: [
      {
        version,
        updateTo: {
          version,
          pub_date: published,
          name: version,
          notes: '',
          url: `${RELEASES}v${version}/${UPDATE}`,
          sha256,
          size,
        },
      },
    ],
  };
}

/** Checksums of the release files, once those and nothing else are present. */
export async function checksums(directory) {
  const found = (await readdir(directory)).filter((name) => name !== CHECKSUMS);
  if (found.sort().join() !== [...RELEASE_FILES].sort().join())
    throw new Error('Unexpected set of release files');
  const rows = [];
  for (const name of found)
    rows.push(
      `${(await describeFile(join(directory, name))).sha256}  ${name}\n`
    );
  return rows.join('');
}
