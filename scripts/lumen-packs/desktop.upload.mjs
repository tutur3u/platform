import { execFileSync } from 'node:child_process';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { parsePlist } from '../desktop-nightly/app-info.mjs';
import {
  CHECKSUMS,
  DISK_IMAGE,
  RELEASE_FILES,
  UPDATE,
} from '../desktop-nightly/release-files.mjs';
import { newer } from '../lumen-release/release-files.mjs';
import {
  APP,
  DESKTOP,
  describeDesktop,
  FEED,
  FILES,
  feedVersion,
  newestVersion,
} from './desktop.mjs';
import { isVersion, LATEST } from './downloads.mjs';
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

/** Whether this is a time as `toISOString` writes it, and a real one. */
export function isTime(value) {
  const time = new Date(typeof value === 'string' ? value : NaN);
  return !Number.isNaN(time.getTime()) && time.toISOString() === value;
}

/** What the app in the zip says about itself. Needs macOS. */
function infoInZip(path) {
  const unzip = (...args) =>
    execFileSync('/usr/bin/unzip', args, { maxBuffer: 16 * 1024 * 1024 });
  assertEntries(unzip('-Z1', path).toString('utf8'));
  return parsePlist(unzip('-p', path, `${APP.name}.app/Contents/Info.plist`));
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
  const feed = files.get('releases.json');
  const { currentRelease: version, releases } = JSON.parse(String(feed));
  const update = releases?.[0]?.updateTo;
  if (
    !isVersion(version) ||
    releases?.length !== 1 ||
    releases[0].version !== version ||
    update?.version !== version ||
    update.url !== `https://tuturuuu.com${DESKTOP}${version}/${zip.name}` ||
    update.sha256 !== zip.sha256 ||
    update.size !== zip.size
  )
    throw new Error('releases.json does not describe this zip');
  const info = readInfo(join(directory, UPDATE));
  for (const [key, value] of [
    ['CFBundleIdentifier', APP.id],
    ['CFBundleName', APP.name],
    ['CFBundleShortVersionString', version],
  ])
    if (info[key] !== value) throw new Error(`Unexpected ${key} in the app`);
  // The download page shows both. Without a proper value it shows nothing.
  const build = /^[1-9]\d{0,8}$/u.test(info.CFBundleVersion)
    ? Number(info.CFBundleVersion)
    : undefined;
  const published = isTime(update.pub_date) ? update.pub_date : undefined;
  const macos = info.LSMinimumSystemVersion;
  if (!/^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/u.test(macos))
    throw new Error('The app names no lowest macOS version');
  return {
    version,
    feed,
    latest: {
      version,
      build,
      published,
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

/** Writes a file that names the newest version. It never goes back. */
export async function point(
  call,
  { version, path, bytes, versionOf, ...file }
) {
  const live = await read(call, file.key);
  const current = live && versionOf(live.bytes.toString('utf8'));
  if (live && !current) throw new Error(`${path} is not as expected`);
  if (current && newer(current, version))
    throw new Error(`${path} already names ${current}`);
  if (live?.bytes.equals(bytes)) return [`unchanged ${path}`];
  if (current === version) throw new Error(`${path} differs for ${version}`);
  await store(
    call,
    { ...file, path, bytes },
    live ? { 'if-match': live.etag } : { 'if-none-match': '*' }
  );
  return [`uploaded ${path}`];
}

/**
 * The three steps of a release, each allowed on its own. `files`: people who
 * know the version can download it. `feed`: installed copies update to it.
 * `latest`: it is the version that everybody is offered.
 */
export const STEPS = {
  async files({ items }, call) {
    const done = [];
    for (const item of items) {
      const written = await storeFixed(call, item);
      done.push(`${written ? 'uploaded' : 'unchanged'} ${item.path}`);
    }
    return done;
  },
  async feed({ version, feed, items }, call) {
    for (const { key, path, bytes } of items)
      if (!(await read(call, key))?.bytes.equals(bytes))
        throw new Error(`${path} must be published first`);
    return point(call, {
      ...FEED,
      version,
      path: 'latest/releases.json',
      bytes: feed,
      versionOf: feedVersion,
    });
  },
  async latest({ version, feed, latest }, call) {
    if (!(await read(call, FEED.key))?.bytes.equals(feed))
      throw new Error('latest/releases.json must name this version first');
    return point(call, {
      ...LATEST,
      version,
      path: 'latest.json',
      bytes: Buffer.from(JSON.stringify(latest)),
      versionOf: newestVersion,
    });
  },
};

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [directory, approved, write, step, ...rest] = process.argv.slice(2);
  if (
    !directory ||
    !approved ||
    rest.length ||
    (write && (write !== '--write' || !Object.hasOwn(STEPS, step ?? '')))
  )
    throw new Error(
      'Usage: desktop.upload.mjs <folder> <SHA-256 of SHA256SUMS> [--write files|feed|latest]'
    );
  const plan = await planDesktop(directory, approved);
  if (write) {
    const call = bucket({
      account: process.env.CLOUDFLARE_ACCOUNT_ID ?? '',
      name: DESKTOP_BUCKET,
      token: JSON.parse(await text(process.stdin)),
    });
    for (const line of await STEPS[step](plan, call)) console.log(line);
  } else {
    for (const { path, bytes } of plan.items)
      console.log(`files: ${path} (${bytes.length} bytes)`);
    console.log(`feed: latest/releases.json names ${plan.version}`);
    console.log(`latest: ${JSON.stringify(plan.latest)}`);
  }
}
