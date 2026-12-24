import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const RELEASES = 'https://github.com/tutur3u/platform/releases';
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

/** The fixed release that names the newest version, and its files in upload order. */
export const POINTER = 'lumen-latest';
export const POINTER_FILES = [
  DISK_IMAGE,
  'install.sh',
  'install.ps1',
  'releases.json',
  'VERSION',
];

/** The feed that the installed Mac app reads from the lumen-latest release. */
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
          url: `${RELEASES}/download/lumen-v${version}/${UPDATE}`,
        },
      },
    ],
  };
}

/** The same feed as the text of releases.json. */
export const feedText = (version, date) =>
  `${JSON.stringify(updateFeed(version, date.toISOString()), null, 2)}\n`;

/** The SHA-256 of one file. */
export async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Writes SHA256SUMS once every release file, and nothing else, is present. */
export async function writeChecksums(directory) {
  const found = (await readdir(directory)).sort();
  if (found.join() !== [...RELEASE_FILES].sort().join())
    throw new Error('Unexpected set of release files');
  const rows = [];
  for (const name of found)
    rows.push(`${await digest(join(directory, name))}  ${name}\n`);
  await writeFile(join(directory, 'SHA256SUMS'), rows.join(''), { flag: 'wx' });
}

/** Checks a downloaded set of release files and returns its version. */
export async function readRelease(directory) {
  const sums = await readFile(join(directory, 'SHA256SUMS'), 'utf8');
  const found = (await readdir(directory)).sort();
  if (found.join() !== ['SHA256SUMS', ...RELEASE_FILES].sort().join())
    throw new Error('Unexpected set of release files');
  const rows = [];
  for (const name of [...RELEASE_FILES].sort())
    rows.push(`${await digest(join(directory, name))}  ${name}\n`);
  if (rows.join('') !== sums)
    throw new Error('Release files differ from SHA256SUMS');
  const version = (await readFile(join(directory, 'VERSION'), 'utf8')).trim();
  const feed = await readFile(join(directory, 'releases.json'), 'utf8');
  // Only the date is free, so every other part has to be as updateFeed writes it.
  const date = new Date(JSON.parse(feed).releases?.[0]?.updateTo?.pub_date);
  if (Number.isNaN(date.getTime()) || feed !== feedText(version, date))
    throw new Error('The update feed does not name this version');
  return version;
}

/** Whether version a is newer than version b. */
export function newer(a, b) {
  const [x, y] = [a, b].map((value) => value.split('.').map(Number));
  const at = x.findIndex((part, index) => part !== y[index]);
  return at >= 0 && x[at] > y[at];
}
