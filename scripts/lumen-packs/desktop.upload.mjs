import { execFileSync } from 'node:child_process';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { parsePlist } from '../desktop-nightly/app-info.mjs';
import {
  CHECKSUMS,
  DISK_IMAGE,
  FEED,
  RELEASE_FILES,
  UPDATE,
  updateFeed,
} from '../desktop-nightly/release-files.mjs';
import { newer } from '../lumen-release/release-files.mjs';
import { APP, describeDesktop, FILES, newestVersion } from './desktop.mjs';
import { LATEST } from './downloads.mjs';
import { LIMIT } from './downloads.upload.mjs';
import { bucket, read, sha256, store, storeFixed } from './upload.mjs';

export const DESKTOP_BUCKET = 'tuturuuu-desktop-downloads';
/** What the build calls the public files. */
const BUILT = { image: DISK_IMAGE, zip: UPDATE };

/**
 * Lumen unpacks the zip with tar, which makes files of macOS's hidden `._`
 * entries. The app's signature doesn't know those files.
 */
export function assertEntries(list) {
  const paths = list.split('\n').filter(Boolean);
  if (
    !paths.length ||
    paths.some(
      (path) =>
        !path.startsWith(`${APP.name}.app/`) || /(?:^|\/)\._/u.test(path)
    )
  )
    throw new Error('The zip must hold the app and no hidden ._ entries');
}

/** What the app in the zip says about itself. Needs macOS. */
function infoInZip(path) {
  const unzip = (...args) =>
    execFileSync('/usr/bin/unzip', args, { maxBuffer: 16 * 1024 * 1024 });
  assertEntries(unzip('-Z1', path).toString('utf8'));
  return parsePlist(
    unzip('-p', path, `${APP.name}.app/Contents/Info.plist`)
  );
}

/**
 * Reads one signed build from a folder that holds its files and nothing else.
 * `approved` is the SHA-256 of the SHA256SUMS that was checked and allowed.
 */
export async function planDesktop(directory, approved, readInfo = infoInZip) {
  const names = [...RELEASE_FILES].sort();
  if (
    (await readdir(directory)).sort().join() !==
    [...names, CHECKSUMS].sort().join()
  )
    throw new Error('Unexpected set of release files');
  const files = new Map();
  for (const name of [...names, CHECKSUMS]) {
    const info = await lstat(join(directory, name));
    if (!info.isFile() || info.size === 0 || info.size > LIMIT)
      throw new Error(`${name} is not a file of up to 300 MB`);
    files.set(name, await readFile(join(directory, name)));
  }
  const sums = files.get(CHECKSUMS);
  if (sha256(sums) !== approved)
    throw new Error('SHA256SUMS is not the approved one');
  const rows = names.map((name) => `${sha256(files.get(name))}  ${name}\n`);
  if (rows.join('') !== sums.toString('utf8'))
    throw new Error('Release files differ from SHA256SUMS');

  const about = (kind) => ({
    name: FILES[kind].name,
    size: files.get(BUILT[kind]).length,
    sha256: sha256(files.get(BUILT[kind])),
  });
  const zip = about('zip');
  const feed = JSON.parse(files.get(FEED).toString('utf8'));
  const version = feed.currentRelease;
  const published = feed.releases?.[0]?.updateTo?.pub_date;
  if (
    JSON.stringify(feed) !== JSON.stringify(updateFeed(version, published, zip))
  )
    throw new Error(`${FEED} does not describe this zip`);
  const info = readInfo(join(directory, UPDATE));
  for (const [key, value] of [
    ['CFBundleIdentifier', APP.id],
    ['CFBundleName', APP.name],
    ['CFBundleShortVersionString', version],
  ])
    if (info[key] !== value) throw new Error(`Unexpected ${key} in the app`);
  const macos = info.LSMinimumSystemVersion;
  if (!/^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/u.test(macos))
    throw new Error('The app names no lowest macOS version');
  return {
    version,
    latest: {
      version,
      name: APP.name,
      app: APP.id,
      processor: 'arm64',
      macos,
      files: { image: about('image'), zip },
    },
    items: Object.entries(FILES).map(([kind, { name }]) => {
      const path = `${version}/${name}`;
      const bytes = files.get(BUILT[kind]);
      return { ...describeDesktop(path), path, bytes };
    }),
  };
}

/** Uploads one version, reads it back, and then names it in latest.json. */
export async function publishDesktop({ version, latest, items }, call) {
  const live = await read(call, LATEST.key);
  const current = live && newestVersion(live.bytes.toString('utf8'));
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
        bytes: Buffer.from(JSON.stringify(latest)),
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
  const [directory, approved, write] = process.argv.slice(2);
  if (!directory || !approved || (write && write !== '--write'))
    throw new Error(
      'Usage: desktop.upload.mjs <folder> <SHA-256 of SHA256SUMS> [--write]'
    );
  const plan = await planDesktop(directory, approved);
  if (write) {
    const call = bucket({
      account: process.env.CLOUDFLARE_ACCOUNT_ID ?? '',
      name: DESKTOP_BUCKET,
      token: JSON.parse(await text(process.stdin)),
    });
    for (const line of await publishDesktop(plan, call)) console.log(line);
  } else {
    for (const { path, bytes } of plan.items)
      console.log(`would upload ${path} (${bytes.length} bytes)`);
    console.log(`would write latest.json: ${JSON.stringify(plan.latest)}`);
  }
}
