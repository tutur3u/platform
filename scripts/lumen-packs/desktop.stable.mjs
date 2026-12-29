import { execFileSync } from 'node:child_process';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  CHECKSUMS,
  DISK_IMAGE,
  RELEASE_FILES,
  UPDATE,
  updateFeed,
} from '../desktop-nightly/release-files.mjs';
import { assertPublishable } from '../desktop-stable/contract.mjs';
import { APP, describeDesktop, FILES } from './desktop.mjs';
import {
  NATIVE_FEED,
  checkLegacy,
  journal,
  owned,
  PREVIOUS_ETAG,
  readPrevious,
  record,
  rollback,
  stopped,
  target,
} from './desktop.rollback.mjs';
import { LATEST } from './downloads.mjs';
import { LIMIT } from './downloads.upload.mjs';
import { read, sha256, store, storeFixed } from './upload.mjs';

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
function isTime(value) {
  const time = new Date(typeof value === 'string' ? value : NaN);
  return !Number.isNaN(time.getTime()) && time.toISOString() === value;
}

/** What the app in the zip says about itself. Needs macOS. */
function infoInZip(path) {
  const unzip = (...args) =>
    execFileSync('/usr/bin/unzip', args, { maxBuffer: 16 * 1024 * 1024 });
  assertEntries(unzip('-Z1', path).toString('utf8'));
  const input = unzip('-p', path, `${APP.name}.app/Contents/Info.plist`);
  return JSON.parse(
    execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], {
      input,
      encoding: 'utf8',
    })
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
  const feed = files.get('releases.json');
  const list = JSON.parse(String(feed));
  const version = list.currentRelease;
  const info = readInfo(join(directory, UPDATE));
  assertPublishable(version, info.CFBundleVersion);
  const published = list.releases?.[0]?.updateTo?.pub_date;
  if (
    !isTime(published) ||
    JSON.stringify(list) !== JSON.stringify(updateFeed(version, published, zip))
  )
    throw new Error('releases.json does not describe this zip');
  for (const [key, value] of [
    ['CFBundleIdentifier', APP.id],
    ['CFBundleName', APP.name],
    ['CFBundleShortVersionString', version],
  ])
    if (info[key] !== value) throw new Error(`Unexpected ${key} in the app`);
  const build = Number(info.CFBundleVersion);
  const macos = info.LSMinimumSystemVersion;
  if (!/^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/u.test(macos))
    throw new Error('The app names no lowest macOS version');
  const plan = {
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
  approvals.set(plan, {
    approved,
    directory: `${resolve(directory)}.rollback`,
    fingerprint: fingerprint(plan),
  });
  return plan;
}

const approvals = new WeakMap();

function fingerprint({ version, feed, latest, items }) {
  return JSON.stringify([
    version,
    sha256(feed),
    latest,
    items.map(({ path, key, type, bytes }) => [path, key, type, sha256(bytes)]),
  ]);
}

/** Save the PUT ETag before store's GET, which can fail independently. */
async function writeTarget(plan, name, call) {
  assertPublishable(plan.version, plan.latest.build);
  assertPublishable(plan.latest.version, plan.latest.build);
  const item = target(plan, name);
  const capture = async (...args) => {
    const response = await call(...args);
    if (args[0] === 'PUT' && response.status === 200) {
      await record(plan, name, response.headers.get('etag'));
    }
    return response;
  };
  await store(
    capture,
    item,
    name === 'feed' ? { 'if-none-match': '*' } : { 'if-match': PREVIOUS_ETAG }
  );
  if (!(await owned(plan, name, await read(call, item.key))))
    throw new Error(`${item.path} vanished after upload`);
}

async function publishStep(name, plan, call) {
  await checkLegacy(call);
  if (await stopped(plan)) throw new Error('Rollback has started');
  if (name === 'files') {
    if (await read(call, NATIVE_FEED.key))
      throw new Error('Native feed must be absent before files');
    await journal(plan, await readPrevious(call));
    // Check both immutable objects before creating either one on a restart.
    for (const item of plan.items) {
      const live = await read(call, item.key);
      if (live && !live.bytes.equals(item.bytes))
        throw new Error('Different fixed file');
    }
    const done = [];
    for (const item of plan.items) {
      assertPublishable(plan.version, plan.latest.build);
      await checkLegacy(call);
      if (await stopped(plan)) throw new Error('Rollback has started');
      const written = await storeFixed(call, item);
      done.push(`${written ? 'uploaded' : 'unchanged'} ${item.path}`);
    }
    await checkLegacy(call);
    await readPrevious(call);
    return done;
  }

  for (const { key, path, bytes } of plan.items)
    if (!(await read(call, key))?.bytes.equals(bytes))
      throw new Error(`${path} must be published first`);
  await journal(plan);
  const hasFeed = await owned(plan, 'feed', await read(call, NATIVE_FEED.key));
  if (name === 'latest' && !hasFeed)
    throw new Error('native/releases.json must name this version first');
  const item = target(plan, name);
  if (name === 'latest') {
    const marker = await read(call, LATEST.key);
    if (marker?.etag !== PREVIOUS_ETAG) {
      if (!marker || !(await owned(plan, 'latest', marker)))
        throw new Error('Missing current/latest.json');
      await checkLegacy(call);
      return [`unchanged ${item.path}`];
    }
    // Never reapply a marker that another writer has already reverted.
    await owned(plan, 'latest', null);
  }
  await readPrevious(call);
  if (name === 'feed' && hasFeed) {
    await checkLegacy(call);
    return [`unchanged ${item.path}`];
  }
  if (await stopped(plan)) throw new Error('Rollback has started');
  await checkLegacy(call);
  await writeTarget(plan, name, call);
  await checkLegacy(call);
  if (name === 'feed') await readPrevious(call);
  else if (!(await owned(plan, 'feed', await read(call, NATIVE_FEED.key))))
    throw new Error('Native feed vanished after latest upload');
  return [`uploaded ${item.path}`];
}

function step(name) {
  return async (plan, call, directory) => {
    assertPublishable(plan.version, plan.latest.build);
    assertPublishable(plan.latest.version, plan.latest.build);
    const approval = approvals.get(plan);
    if (!approval) throw new Error('Missing checked release plan');
    const context = {
      version: plan.version,
      latest: structuredClone(plan.latest),
      feed: Buffer.from(plan.feed),
      items: plan.items.map((item) => ({
        ...item,
        bytes: Buffer.from(item.bytes),
      })),
      approved: approval.approved,
      directory: directory ?? approval.directory,
    };
    if (approval.fingerprint !== fingerprint(context))
      throw new Error('The checked release plan changed');
    return name === 'rollback'
      ? rollback(context, call)
      : publishStep(name, context, call);
  };
}

export const STEPS = {
  files: step('files'),
  feed: step('feed'),
  latest: step('latest'),
  rollback: step('rollback'),
};
