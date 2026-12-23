import { verify } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { newer, RELEASE_FILES } from '../lumen-release/release-files.mjs';
import {
  describeDownload,
  isVersion,
  LATEST,
  latestVersion,
  TYPES,
} from './downloads.mjs';
import { bucket, read, sha256, store, storeFixed } from './upload.mjs';

export const DOWNLOADS_BUCKET = 'tuturuuu-lumen-downloads';
export const LIMIT = 300_000_000;
const PINNED = new URL(
  '../../apps/lumen/app/desktop/release-key.json',
  import.meta.url
);

/**
 * Reads one signed release from a folder that holds its 12 files and nothing
 * else. The signature covers the version and SHA256SUMS, which covers the rest.
 */
export async function planRelease(directory, version, trusted) {
  if (!isVersion(version)) throw new Error('Pass the version as X.Y.Z');
  const names = Object.keys(TYPES).sort();
  if ((await readdir(directory)).sort().join() !== names.join())
    throw new Error('Unexpected set of release files');
  const files = new Map();
  for (const name of names) {
    const info = await lstat(join(directory, name));
    if (!info.isFile() || info.size === 0 || info.size > LIMIT)
      throw new Error(`${name} is not a file of up to 300 MB`);
    files.set(name, await readFile(join(directory, name)));
  }
  const sums = files.get('SHA256SUMS').toString('utf8');
  const signature = files.get('SHA256SUMS.sig').toString('utf8');
  const key = trusted ?? JSON.parse(await readFile(PINNED, 'utf8')).ed25519;
  if (
    !/^[A-Za-z0-9+/]{86}==\n$/u.test(signature) ||
    !verify(
      null,
      Buffer.from(`lumen ${version}\n${sums}`),
      { key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' },
      Buffer.from(signature, 'base64')
    )
  )
    throw new Error('SHA256SUMS is not signed for this version');
  const rows = [...RELEASE_FILES]
    .sort()
    .map((name) => `${sha256(files.get(name))}  ${name}\n`);
  if (rows.join('') !== sums)
    throw new Error('Release files differ from SHA256SUMS');
  return names.map((name) => {
    const path = `${version}/${name}`;
    return { ...describeDownload(path), path, bytes: files.get(name) };
  });
}

/** Uploads one release, reads it back, and then names it in latest.json. */
export async function publishRelease(items, version, call) {
  const live = await read(call, LATEST.key);
  const current = live && latestVersion(live.bytes.toString('utf8'));
  if (live && !current) throw new Error('latest.json is not as expected');
  if (current && newer(current, version))
    throw new Error(`latest.json already names ${current}`);
  const done = [];
  for (const item of items)
    done.push(
      `${(await storeFixed(call, item)) ? 'uploaded' : 'unchanged'} ${item.path}`
    );
  if (current !== version)
    await store(
      call,
      {
        ...LATEST,
        path: 'latest.json',
        bytes: Buffer.from(JSON.stringify({ version })),
      },
      live ? { 'if-match': live.etag } : { 'if-none-match': '*' }
    );
  done.push(`${current === version ? 'unchanged' : 'uploaded'} latest.json`);
  return done;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [directory, version, write] = process.argv.slice(2);
  if (!directory || !version || (write && write !== '--write'))
    throw new Error('Usage: downloads.upload.mjs <folder> <version> [--write]');
  const items = await planRelease(directory, version);
  if (write) {
    const call = bucket({
      account: process.env.CLOUDFLARE_ACCOUNT_ID ?? '',
      name: DOWNLOADS_BUCKET,
      token: JSON.parse(await text(process.stdin)),
    });
    for (const line of await publishRelease(items, version, call))
      console.log(line);
  } else
    for (const { path, bytes } of items)
      console.log(`would upload ${path} (${bytes.length} bytes)`);
}
