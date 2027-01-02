// Usage: by-hand.mjs stable|test state
//        by-hand.mjs stable|test import WITHDRAWN...
//        by-hand.mjs stable|test withdraw VERSION [RECEIPT]
// The way back without GitHub and without the gateway, for the release authority.
// It needs CLOUDFLARE_ACCOUNT_ID, and as JSON on standard input a key for this one
// bucket that lasts for hours. It goes through the same rules as the gateway, so
// the version is withdrawn for good. RECEIPT is the copy that the publishing run
// has kept, for the case that the one in the bucket is gone. `import` starts the
// state from the release that people have, once, and names the versions that
// nobody may get again. Nothing is published by hand here.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { text } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { handBucket } from '../desktop-nightly-gateway/hand-bucket.mjs';
import { bucket as s3 } from '../lumen-packs/upload.mjs';
import { BUCKETS } from './build.mjs';
import { confirm } from './client.mjs';
import {
  currentOf,
  importOnce,
  isVersion,
  LISTS,
  stateOf,
  withdraw,
} from './publication.mjs';

/**
 * A bucket in which the release from before has its receipt again. The copy says
 * what both lists showed when its own release replaced them.
 */
export function withReceipt(bucket, copy, state) {
  const { version, before } = copy;
  const withdrawn = [...state.withdrawn, version];
  const older = currentOf({ ...state, withdrawn });
  const shown = JSON.parse(before.latest).version;
  assert.equal(copy.schema, 1, 'Unknown receipt');
  assert.ok(
    state.offers.some((entry) => entry.version === version),
    'The receipt of another release'
  );
  assert.equal(shown, older.version, 'Another release stood there before');
  const value = JSON.stringify({ version: older.version, after: before });
  return {
    ...bucket,
    get: async (key) =>
      (await bucket.get(key)) ??
      (key === older.receipt ? { text: async () => value } : null),
  };
}

/** Both lists and all that they name, as the bucket has them. */
export async function shownBy(bucket) {
  const [feed, latest] = await Promise.all(
    Object.values(LISTS).map(async (key) =>
      JSON.parse(await (await bucket.get(key)).text())
    )
  );
  assert.equal(feed.currentRelease, latest.version, 'The lists differ');
  return latest.version;
}

async function main([place, step, ...given], env) {
  const fits = {
    state: given.length === 0,
    import: given.every((version) => /^1\.1\.\d{1,2}$/u.test(version)),
    withdraw: [1, 2].includes(given.length) && isVersion(given[0]),
  };
  if (!Object.hasOwn(BUCKETS, place ?? '') || fits[step] !== true)
    throw new Error('by-hand.mjs says at its top how to call it');
  const bucket = handBucket(
    s3({
      account: env.CLOUDFLARE_ACCOUNT_ID ?? '',
      name: BUCKETS[place],
      token: JSON.parse(await text(process.stdin)),
    })
  );
  if (step === 'state')
    return console.log(JSON.stringify(await stateOf(bucket), null, 2));
  if (step === 'import') {
    const context = { bucket, run: 'by-hand', now: Date.now };
    return console.log(await importOnce(context, { withdrawn: given }));
  }
  const [version, file] = given;
  const copy = file && JSON.parse(await readFile(file, 'utf8'));
  const whole = copy
    ? withReceipt(bucket, copy, await stateOf(bucket))
    : bucket;
  console.log(await withdraw(whole, version));
  const shown = await shownBy(bucket);
  console.log(`both lists name ${shown}`);
  if (place === 'stable') {
    const after = {};
    for (const [name, key] of Object.entries(LISTS))
      after[name] = await (await bucket.get(key)).text();
    await confirm({ version: shown, after });
    console.log('people get it');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  await main(process.argv.slice(2), process.env);
