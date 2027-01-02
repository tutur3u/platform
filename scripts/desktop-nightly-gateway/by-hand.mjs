// Usage: by-hand.mjs nightly|test state
//        by-hand.mjs nightly|test import FILE
//        by-hand.mjs nightly|test publish FOLDER VERSION COMMIT [--github-is-down]
//        by-hand.mjs nightly|test confirm VERSION | withdraw VERSION
//        by-hand.mjs nightly|test stop | start | restore COPY
// For the release authority, if the gateway or GitHub can't do it. It needs
// CLOUDFLARE_ACCOUNT_ID, and as JSON on standard input a key for this one bucket
// that lasts for hours. It goes through the same rules as the gateway, and reads
// both files as the signing run did, if that run has recorded none. FOLDER holds
// Nightly.zip and Nightly.dmg, and publishing needs macOS. Say `confirm` once an
// installed app has updated itself, or the gateway pauses the offer after three hours.
// Only a new `publish` brings a paused one back. `start` lifts the stop that the gateway itself can only set. `restore` brings
// back a lost state from a copy that a run has kept, and leaves publishing stopped.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bucket as s3 } from '../lumen-packs/upload.mjs';
import { BUCKETS } from './build.mjs';
import { confirm, SIGNED } from './client.mjs';
import { describe } from './connect.mjs';
import { digestInNode, handBucket, putFile } from './hand-bucket.mjs';
import {
  ask,
  buildOf,
  confirm as confirmOffer,
  fileOf,
  importOnce,
  isVersion,
  offer,
  record,
  restore,
  resume,
  signedOf,
  stateOf,
  stop,
  withdraw,
} from './publication.mjs';
import { appIn, recordOf } from './record.mjs';
import { Refusal, stopSwitch } from './requests.mjs';

const RUN = 'by-hand';
const STOP = 'scripts/desktop-nightly-release/stop.json';
const SIGN = new URL('../desktop-nightly-release/sign.mjs', import.meta.url);

/** Our signature, Apple's ticket, and the same app in both files. */
async function readSigned(folder, version, commit) {
  const temp = await mkdtemp(join(tmpdir(), 'nightly-by-hand-'));
  const request = { build: String(buildOf(version)), source: commit };
  try {
    for (const name of Object.values(SIGNED))
      await copyFile(join(folder, name), join(temp, name));
    execFileSync(process.execPath, [fileURLToPath(SIGN), 'verify'], {
      env: {
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        TMPDIR: tmpdir(),
        RUNNER_TEMP: temp,
        NIGHTLY_BUILD: request.build,
        NIGHTLY_SOURCE_SHA: commit,
      },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    return await recordOf(temp, request, appIn(temp));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/**
 * A switch that says stop always counts. One that nobody can read counts as
 * well, unless a person has said that GitHub is down.
 */
export const switchByHand =
  (isDown, read = stopSwitch(STOP)) =>
  async () => {
    try {
      return await read();
    } catch (error) {
      if (!isDown) throw error;
      return false;
    }
  };

export async function publishByHand(
  { bucket, stopped, now = Date.now, read = readSigned },
  folder,
  version,
  commit
) {
  const context = {
    ...{ bucket, stopped, now },
    digestOf: digestInNode,
    // A person reads the signed files themselves, and answers for the tools.
    assertTools: async () => {},
    run: RUN,
    tools: RUN,
  };
  assert.equal(await stopped(), false, 'Publishing is stopped');
  const signed = await signedOf(bucket, version).catch(async (error) => {
    if (!(error instanceof Refusal)) throw error;
    await record(context, version, await read(folder, version, commit));
    return signedOf(bucket, version);
  });
  assert.equal(signed.source, commit, 'Another commit was signed');
  // A person has named the whole commit, which is what a hotfix asks for.
  const wanted = { signing_run: signed.run, hotfix: commit, clock: false };
  await ask(context, version, wanted);
  const done = [];
  for (const [kind, name] of Object.entries(SIGNED)) {
    const path = join(folder, name);
    const file = fileOf(signed, kind);
    const { size, sha256 } = await describe(path);
    assert.deepEqual(
      { size, sha256 },
      { size: file.size, sha256: file.sha256 },
      `${name} is not what was signed`
    );
    done.push(`${await putFile(bucket, file, path)} ${kind}`);
  }
  const { published } = await offer(context, version, wanted);
  return [...done, `offered ${version} ${published}`];
}

async function main([place, step, ...given], env) {
  const sizes = {
    ...{ state: 0, import: 1, publish: 3 },
    ...{ confirm: 1, withdraw: 1, stop: 0, start: 0, restore: 1 },
  };
  const context = { run: RUN, now: Date.now };
  const isDown = given.at(-1) === '--github-is-down' && step === 'publish';
  if (isDown) given.pop();
  if (!Object.hasOwn(BUCKETS, place ?? '') || sizes[step] !== given.length)
    throw new Error('by-hand.mjs says at its top how to call it');
  const bucket = handBucket(
    s3({
      account: env.CLOUDFLARE_ACCOUNT_ID ?? '',
      name: BUCKETS[place],
      token: JSON.parse(await text(process.stdin)),
    })
  );
  if (step === 'state') {
    const { feed: _, ...all } = await stateOf(bucket);
    console.log(JSON.stringify(all, null, 2));
  } else if (step === 'stop') {
    console.log(await stop({ bucket, ...context }));
  } else if (step === 'start') {
    console.log(await resume(bucket));
  } else if (step === 'confirm') {
    console.log(await confirmOffer({ bucket, ...context }, given[0]));
  } else if (step === 'restore') {
    const copy = JSON.parse(await readFile(given[0], 'utf8'));
    console.log(await restore({ bucket, ...context }, copy));
  } else if (step === 'import') {
    const before = JSON.parse(await readFile(given[0], 'utf8'));
    console.log(await importOnce(bucket, before));
  } else if (step === 'withdraw') {
    assert.ok(isVersion(given[0]), 'This is no version');
    console.log(await withdraw(bucket, given[0]));
  } else {
    const [folder, version, commit] = given;
    assert.ok(isVersion(version), 'This is no version');
    const stopped = switchByHand(isDown);
    const world = { bucket, stopped };
    for (const line of await publishByHand(
      world,
      resolve(folder),
      version,
      commit
    ))
      console.log(line);
    if (place === 'nightly') await confirm(version);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  await main(process.argv.slice(2), process.env);
