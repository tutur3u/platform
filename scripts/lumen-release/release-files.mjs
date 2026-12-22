import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const RELEASES = 'https://github.com/tutur3u/lumen-releases/releases';
export const DISK_IMAGE = 'Lumen-macos-arm64.dmg';
export const UPDATE = 'Lumen-macos-arm64.zip';
export const RELEASE_FILES = [
  DISK_IMAGE,
  UPDATE,
  'VERSION',
  'install.ps1',
  'install.sh',
  'lumen-darwin-arm64',
  'lumen-linux-arm64',
  'lumen-linux-x64',
  'lumen-windows-x64.exe',
  'releases.json',
];

/** The feed that the installed Mac app reads from the latest release. */
export function updateFeed(version, published) {
  if (!/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/u.test(version))
    throw new Error('Release versions must be numeric X.Y.Z');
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
          url: `${RELEASES}/download/v${version}/${UPDATE}`,
        },
      },
    ],
  };
}

/** Writes SHA256SUMS once every release file, and nothing else, is present. */
export async function writeChecksums(directory) {
  const found = (await readdir(directory)).sort();
  if (found.join() !== [...RELEASE_FILES].sort().join())
    throw new Error('Unexpected set of release files');
  const rows = [];
  for (const name of found) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(join(directory, name)))
      hash.update(chunk);
    rows.push(`${hash.digest('hex')}  ${name}\n`);
  }
  await writeFile(join(directory, 'SHA256SUMS'), rows.join(''), { flag: 'wx' });
}
