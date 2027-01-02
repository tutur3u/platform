// Usage: client.mjs state | record | ask VERSION | publish VERSION FOLDER | withdraw VERSION
// Talks to the gateway of Stable from a job in the environment
// desktop-stable-publish. There is no key to keep: every request gets a new token
// from GitHub. `record` reads RECORD, the facts of the signing run. `ask` and
// `publish` read SIGNING_RUN and CLOCK. FOLDER holds the opened release, and
// `publish` leaves the receipt in RECEIPT. The signing run loads this file too, so
// it loads nothing but the one below.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  audienceOf,
  connect,
  json,
  readBack,
  readList,
  readMain,
  tokensFrom,
  upload,
} from '../desktop-nightly-gateway/connect.mjs';

export const WORKER = 'tuturuuu-desktop-stable-publish';
const RULE = 'scripts/desktop-stable/weekly/rule.json';
const PUBLIC = 'https://tuturuuu.com/desktop/download/';
/** The names in the opened release, which are also the public ones. */
export const SIGNED = {
  zip: 'Tuturuuu-macos-arm64.zip',
  dmg: 'Tuturuuu-macos-arm64.dmg',
};

export const record = (call, made) =>
  call('record', 'POST', `/record/${made.version}`, json(made));
export const ask = (call, version, wanted) =>
  call('ask', 'POST', `/ask/${version}`, json(wanted));
export const withdraw = (call, version) =>
  call('withdraw', 'POST', `/withdraw/${version}`);
export const state = (call) => call('state', 'GET', '/state');

/** `stop` in the rule on main ends every release. What can't be read does too. */
export const mayPublishWith = (env, send) => async () => {
  const { stop } = await readMain(RULE, env, send);
  assert.equal(stop, false, 'Publishing is stopped');
};

/** Every step about a file says which signing run has made it. */
const callFor =
  (call, run) =>
  (step, method, path, { headers, body } = {}) =>
    call(step, method, path, {
      headers: { ...headers, 'x-signing-run': run },
      body,
    });

export async function publish(call, version, folder, wanted, mayPublish) {
  await mayPublish();
  const files = callFor(call, wanted.signing_run);
  const done = [];
  for (const [kind, name] of Object.entries(SIGNED))
    done.push(
      `${await upload(files, `/files/${version}/${kind}`, join(folder, name))} ${kind}`
    );
  await mayPublish();
  const { published, repeated, receipt } = await call(
    'offer',
    'POST',
    `/offer/${version}`,
    json(wanted)
  );
  done.push(
    `${repeated ? 'already offered' : 'offered'} ${version} ${published}`
  );
  return { done, receipt };
}

/** Apps and the website have to offer exactly this release now. */
export async function confirm({ version, after }, send = fetch) {
  const feed = await readList(`${PUBLIC}native/releases.json`, send);
  const latest = await readList(`${PUBLIC}latest.json`, send);
  assert.deepEqual(feed, JSON.parse(after.feed), 'Updates offer another one');
  assert.deepEqual(latest, JSON.parse(after.latest), 'The website does');
  assert.equal(latest.version, version);
  for (const file of Object.values(latest.files))
    await readBack(`${PUBLIC}${version}/${file.name}`, file, send);
}

export function wantedFrom({ SIGNING_RUN, CLOCK }) {
  assert.match(SIGNING_RUN ?? '', /^[1-9]\d{0,19}$/u, 'No number of a run');
  assert.match(CLOCK ?? '', /^(?:true|false)$/u, 'Who started it?');
  return { signing_run: SIGNING_RUN, clock: CLOCK === 'true' };
}

async function main([step, version, folder, ...rest], env) {
  const sizes = { state: 0, record: 0, ask: 1, publish: 2, withdraw: 1 };
  const given = [version, folder].filter((value) => value !== undefined);
  if (rest.length || sizes[step] !== given.length)
    throw new Error(
      'Usage: client.mjs state | record | ask VERSION | publish VERSION FOLDER | withdraw VERSION'
    );
  const origin = env.STABLE_GATEWAY;
  const audience = audienceOf(WORKER, origin);
  const call = connect({ origin, token: tokensFrom(env, audience) });
  if (step === 'record') {
    const { recorded, repeated } = await record(call, JSON.parse(env.RECORD));
    console.log(`${repeated ? 'already recorded' : 'recorded'} ${recorded}`);
  } else if (step === 'ask') {
    await mayPublishWith(env)();
    await ask(call, version, wantedFrom(env));
    console.log(`${version} may be offered`);
  } else if (step === 'publish') {
    const { done, receipt } = await publish(
      call,
      version,
      folder,
      wantedFrom(env),
      mayPublishWith(env)
    );
    for (const line of done) console.log(line);
    await writeFile(env.RECEIPT, `${JSON.stringify(receipt)}\n`, {
      flag: 'wx',
    });
    // Nobody gets anything from the bucket of the test Worker.
    if (audience === WORKER) await confirm(receipt);
  } else if (step === 'withdraw') {
    const { shown, repeated } = await withdraw(call, version);
    console.log(
      `${repeated ? 'already withdrawn' : 'withdrawn'} ${version}, people get ${shown}`
    );
  } else {
    const now = await state(call);
    console.log(`may ${now.action}, stopped: ${now.stopped}`);
    console.log(`bucket: ${now.place}, all done: ${now.isDone}`);
    for (const { version: known, published } of now.offers)
      console.log(`offered: ${known} ${published}`);
    console.log(`withdrawn: ${now.withdrawn.join(', ') || 'none'}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  await main(process.argv.slice(2), process.env);
