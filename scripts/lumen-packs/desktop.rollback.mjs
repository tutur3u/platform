import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assertPublishable, LISTS } from '../desktop-stable/contract.mjs';
import { FEED } from './desktop.mjs';
import { LATEST } from './downloads.mjs';
import { read, sha256, store } from './upload.mjs';

export const NATIVE_FEED = { ...LATEST, key: LISTS.release };
const PREVIOUS_SHA =
  '26866241ff74e2985228cea510c5b40947f2d4bac95a6cddcfde6e01267c3f17';
export const PREVIOUS_ETAG = '"f8a58b42c43f27f0cda675a585335a2b"';

function previous(bytes) {
  if (bytes?.length !== 436 || sha256(bytes) !== PREVIOUS_SHA)
    throw new Error('Unexpected previous current/latest.json bytes');
  return bytes;
}

function strong(etag) {
  if (!/^"[a-f0-9]{32}"$/u.test(etag))
    throw new Error('Missing or invalid single-part ETag');
  return etag;
}

export async function checkLegacy(call) {
  if (
    FEED.key !== 'current/releases.json' ||
    LATEST.key !== 'current/latest.json' ||
    NATIVE_FEED.key !== LISTS.release
  )
    throw new Error('Unexpected desktop publication keys');
  if (await read(call, FEED.key))
    throw new Error('current/releases.json must be absent');
}

export async function readPrevious(call) {
  const live = await read(call, LATEST.key);
  if (live?.etag !== PREVIOUS_ETAG)
    throw new Error('Unexpected previous current/latest.json ETag');
  return previous(live.bytes);
}

async function optional(path) {
  try {
    return await readFile(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

const save = (path, bytes) =>
  writeFile(path, bytes, { mode: 0o600, flag: 'wx', flush: true });

/** One private directory per attempt, retained across process boundaries. */
export async function journal(plan, initial) {
  const { directory, approved, version, latest } = plan;
  assertPublishable(version, latest.build);
  assertPublishable(latest.version, latest.build);
  if (initial) await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0)
    throw new Error('Use a private receipt directory');
  const path = join(directory, 'previous.json');
  if (initial && !(await optional(path))) {
    await save(path, previous(initial));
    await save(join(directory, 'approved'), approved);
  }
  if ((await readFile(join(directory, 'approved'), 'utf8')) !== approved)
    throw new Error('Receipt belongs to another release');
  return previous(await readFile(path));
}

export const stopped = (plan) => optional(join(plan.directory, 'rollback'));

function receipt(plan, name) {
  return join(plan.directory, `${name}.json`);
}

export function target(plan, name) {
  if (name === 'feed')
    return { ...NATIVE_FEED, path: LISTS.release, bytes: plan.feed };
  if (name !== 'latest') throw new Error('Unknown publication target');
  return {
    ...LATEST,
    path: 'latest.json',
    bytes: Buffer.from(JSON.stringify(plan.latest)),
  };
}

/** Never infer ownership from identical bytes or from a GET after a lost PUT. */
export async function owned(plan, name, live) {
  const item = target(plan, name);
  const saved = await optional(receipt(plan, name));
  if (!saved && !live) return false;
  const proof = saved && JSON.parse(String(saved));
  if (
    !proof ||
    proof.approved !== plan.approved ||
    proof.key !== item.key ||
    proof.sha256 !== sha256(item.bytes) ||
    strong(proof.etag) !== live?.etag ||
    !live.bytes.equals(item.bytes)
  )
    throw new Error(`Cannot prove ownership of ${item.key}`);
  return true;
}

export async function record(plan, name, etag) {
  const item = target(plan, name);
  const proof = {
    approved: plan.approved,
    key: item.key,
    sha256: sha256(item.bytes),
    etag: strong(etag),
  };
  await save(receipt(plan, name), JSON.stringify(proof));
}

/**
 * Serialize against publication in the release workflow. Each mutation has
 * its own compare-and-swap. A failed feed restore can resume after marker restore.
 */
export async function rollback(plan, call) {
  assertPublishable(plan.version, plan.latest.build);
  const bytes = await journal(plan);
  if (!(await stopped(plan))) await save(join(plan.directory, 'rollback'), '1');
  await checkLegacy(call);
  const marker = await read(call, LATEST.key);
  const native = await read(call, NATIVE_FEED.key);
  const quiet = quietFeed(plan);
  const restored = native?.bytes.equals(quiet);
  if (!restored) await owned(plan, 'feed', native);
  const done = [];
  if (marker?.etag !== PREVIOUS_ETAG || !marker.bytes.equals(bytes)) {
    if (!marker || !(await owned(plan, 'latest', marker)))
      throw new Error('Missing owned marker');
    await checkLegacy(call);
    await store(
      call,
      { ...LATEST, path: 'latest.json', bytes },
      { 'if-match': strong(marker.etag) }
    );
    done.push('restored latest.json');
  }
  await readPrevious(call);
  if (native && !restored) {
    await checkLegacy(call);
    const current = await read(call, NATIVE_FEED.key);
    await owned(plan, 'feed', current);
    await readPrevious(call);
    await store(
      call,
      { ...NATIVE_FEED, path: LISTS.release, bytes: quiet },
      { 'if-match': strong(current.etag) }
    );
    done.push('restored native/releases.json');
  }
  if (native && !(await read(call, NATIVE_FEED.key))?.bytes.equals(quiet))
    throw Error('Native list changed');
  await readPrevious(call);
  await checkLegacy(call);
  return done;
}

export function quietFeed(plan) {
  const list = JSON.parse(plan.feed);
  assertPublishable(list.currentRelease, plan.latest.build);
  if (
    list.releases.length !== 1 ||
    list.releases[0].version !== plan.version ||
    list.releases[0].updateTo.version !== plan.version
  )
    throw Error('Invalid native version');
  list.releases[0].updateTo.notes = 'No newer release is available.';
  return Buffer.from(JSON.stringify(list));
}
