import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assertPublishable, LISTS } from '../desktop-stable/contract.mjs';
import { FEED } from './desktop.mjs';
import { LATEST } from './downloads.mjs';
import { read, sha256, store } from './upload.mjs';

export const NATIVE_FEED = { ...LATEST, key: LISTS.release };
/**
 * What version 1.1.1 left there, as the website gives it to everybody: what it
 * shows, and the list that the app reads. A release replaces exactly these, and
 * its way back writes exactly these again.
 */
export const PREVIOUS = {
  latest: {
    size: 436,
    sha256: '626e5ca318a287aaf5940a1b9e08dc91694ff53d4abd6a3863ff6433a9076865',
    etag: '"440858c32a353c6389848f1a0d98a93d"',
  },
  feed: {
    size: 440,
    sha256: '964dcd57f77db16ce30de87ccba1afe8375a76aef83da79b97a5bb12d3df0ce0',
    etag: '"440ad1929b7d478daf26facf25ad8c19"',
  },
};
/** Where the bytes from before are kept for the way back. */
const SAVED = { latest: 'previous.json', feed: 'previous-feed.json' };
const NAMES = Object.keys(PREVIOUS);
const keyOf = (name) => ({ latest: LATEST, feed: NATIVE_FEED })[name].key;

function previous(name, bytes) {
  const { size, sha256: sum } = PREVIOUS[name];
  if (bytes?.length !== size || sha256(bytes) !== sum)
    throw new Error(`Unexpected previous ${keyOf(name)} bytes`);
  return bytes;
}

/** Whether nobody has replaced it yet, or it is back again. */
export const isPrevious = (name, live) =>
  live?.etag === PREVIOUS[name].etag &&
  sha256(live.bytes) === PREVIOUS[name].sha256;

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

export async function readPrevious(call, name) {
  const live = await read(call, keyOf(name));
  if (live?.etag !== PREVIOUS[name].etag)
    throw new Error(`Unexpected previous ${keyOf(name)} ETag`);
  return previous(name, live.bytes);
}

/** Both of them, before anything is replaced. */
export async function readBefore(call) {
  const latest = await readPrevious(call, 'latest');
  return { latest, feed: await readPrevious(call, 'feed') };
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
  const at = (file) => join(directory, file);
  if (initial && !(await optional(at('approved')))) {
    for (const name of NAMES)
      if (!(await optional(at(SAVED[name]))))
        await save(at(SAVED[name]), previous(name, initial[name]));
    await save(at('approved'), approved);
  }
  if ((await readFile(at('approved'), 'utf8')) !== approved)
    throw new Error('Receipt belongs to another release');
  const bytes = {};
  for (const name of NAMES)
    bytes[name] = previous(name, await readFile(at(SAVED[name])));
  return bytes;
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

/**
 * True for what this release wrote, false while the one from before is there.
 * Never infer ownership from identical bytes or from a GET after a lost PUT.
 */
export async function owned(plan, name, live) {
  const item = target(plan, name);
  const saved = await optional(receipt(plan, name));
  if (!saved && isPrevious(name, live)) return false;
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
 * its own compare-and-swap. A failed list restore can resume after the marker.
 * Whoever has the release already keeps it: the list from before names an older
 * version, which the app never offers.
 */
export async function rollback(plan, call) {
  assertPublishable(plan.version, plan.latest.build);
  const saved = await journal(plan);
  if (!(await stopped(plan))) await save(join(plan.directory, 'rollback'), '1');
  await checkLegacy(call);
  // Neither is touched unless each is ours or is back already.
  for (const name of NAMES) await replaced(plan, name, call);
  const done = [];
  for (const name of NAMES) {
    const live = await replaced(plan, name, call);
    if (live) {
      const item = target(plan, name);
      await checkLegacy(call);
      await store(
        call,
        { ...item, bytes: saved[name] },
        { 'if-match': strong(live.etag) }
      );
      done.push(`restored ${item.path}`);
    }
    await readPrevious(call, name);
  }
  await readBefore(call);
  await checkLegacy(call);
  return done;
}

/** What this release wrote and is still there, or null if it is back. */
async function replaced(plan, name, call) {
  const live = await read(call, keyOf(name));
  if (isPrevious(name, live)) return null;
  await owned(plan, name, live);
  return live;
}
