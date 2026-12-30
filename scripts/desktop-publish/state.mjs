import { PUBLIC } from '../desktop-stable/contract.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { updateFeed } from '../desktop-nightly/release-files.mjs';
import {
  checkLegacy,
  journal,
  NATIVE_FEED,
  PREVIOUS_ETAG,
  readPrevious,
  rollback,
  quietFeed,
} from '../lumen-packs/desktop.rollback.mjs';
import { read } from '../lumen-packs/upload.mjs';
import { checkPublic, digest, keys } from './approval.mjs';

export const publicBytes = (path, bytes, send) =>
  checkPublic(path, { size: bytes.length, sha256: digest(bytes) }, send);

export async function inventory(plan, call) {
  await checkLegacy(call);
  assert.equal(await read(call, NATIVE_FEED.key), null);
  const found = [...keys];
  for (const item of plan.items) {
    const live = await read(call, item.key);
    if (live) {
      assert.ok(live.bytes.equals(item.bytes), 'Different fixed file');
      found.push(item.key);
    }
  }
  return found.sort();
}
export async function snapshot(plan, call, value, run, send) {
  assert.deepEqual(await inventory(plan, call), value.keys);
  const previous = await readPrevious(call);
  assert.equal(JSON.parse(previous).version, value.previous_version);
  await publicBytes('latest.json', previous, send);
  await journal(plan, previous);
  const state = {
    run,
    worker: value.worker,
    keys: value.keys,
    etag: PREVIOUS_ETAG,
    approved: plan.approved,
    latest: plan.latest,
    feed: plan.feed.toString(),
  };
  await writeFile(join(plan.directory, 'snapshot'), JSON.stringify(state), {
    flag: 'wx',
  });
}

export async function pack(directory, path) {
  const files = {};
  for (const name of [
    'snapshot',
    'previous.json',
    'approved',
    'feed.json',
    'latest.json',
  ]) {
    try {
      files[name] = await readFile(join(directory, name), 'utf8');
    } catch (error) {
      if (
        error.code !== 'ENOENT' ||
        !['feed.json', 'latest.json'].includes(name)
      )
        throw error;
    }
  }
  const bytes = JSON.stringify(files);
  await writeFile(path, bytes, { flag: 'wx' });
  return digest(bytes);
}

export async function restore(bytes, value, directory, call, send) {
  assert.equal(digest(bytes), value.journal_sha256);
  const files = JSON.parse(bytes);
  const {
    run,
    worker,
    keys: savedKeys,
    etag,
    approved,
    latest,
    feed,
  } = JSON.parse(files.snapshot);
  assert.equal(run, value.publication_run);
  assert.equal(worker, value.worker);
  assert.deepEqual(
    savedKeys.filter(
      (key) =>
        !Object.values(latest.files).some(
          (file) => key === 'fixed/1.1.0/' + file.name
        )
    ),
    keys
  );
  assert.equal(etag, PREVIOUS_ETAG);
  assert.equal(latest.version, '1.1.0');
  assert.equal(latest.build, 10100);
  assert.deepEqual(
    JSON.parse(feed),
    updateFeed(latest.version, latest.published, latest.files.zip)
  );
  await mkdir(directory, { mode: 0o700 });
  for (const name of [
    'previous.json',
    'approved',
    'feed.json',
    'latest.json',
  ]) {
    if (Object.hasOwn(files, name))
      await writeFile(join(directory, name), files[name], {
        flag: 'wx',
        mode: 0o600,
      });
  }
  const plan = {
    directory,
    approved,
    latest,
    feed: Buffer.from(feed),
    version: latest.version,
  };
  await rollback(plan, call);
  await publicBytes('latest.json', await readPrevious(call), send);
  await verifyRestored(plan, !!files['feed.json'], call, send);
}
export async function verifyRestored(plan, written, call, send) {
  const native = await read(call, NATIVE_FEED.key);
  if (written) {
    const expected = quietFeed(plan);
    assert.ok(native?.bytes.equals(expected));
    await publicBytes(NATIVE_FEED.key, expected, send);
  } else {
    assert.equal(native, null);
    const response = await send(PUBLIC.releases + NATIVE_FEED.key, {
      method: 'HEAD',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    assert.equal(response.status, 404);
  }
}
