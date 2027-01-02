// Usage: client.mjs state | record | ask VERSION | publish VERSION FOLDER
//        client.mjs confirm VERSION | withdraw VERSION | stop
// Talks to the gateway of Stable from a job in the environment
// desktop-stable-publish. There is no key to keep: every request gets a new token
// from GitHub. `record` reads RECORD, the facts of the signing run. `ask` and
// `publish` read SIGNING_RUN and CLOCK. FOLDER holds the opened release, and
// `publish` leaves the receipt in RECEIPT, and what
// changes the offers a copy of the state in COPY. The signing run loads this file too, so
// it loads nothing but the one below.
import assert from 'node:assert/strict';
import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  audienceOf,
  callFor,
  connect,
  json,
  keepCopy,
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
export const confirmOffer = (call, version) =>
  call('confirm', 'POST', `/confirm/${version}`);
export const stop = (call) => call('stop', 'POST', '/stop');
export const state = (call) => call('state', 'GET', '/state');

/** The rule on main has to be on and not stopped. What can't be read is neither. */
export const mayPublishWith =
  (env, { nightly, source }, send) =>
  async () => {
    const rule = await readMain(RULE, env, send);
    assert.equal(rule.stop, false, 'Publishing is stopped');
    assert.equal(rule.enabled, true, 'The weekly release is switched off');
    assert.ok(!rule.blocked.includes(nightly), 'This Nightly is blocked');
    // Loaded only here, so the signing run does not depend on it.
    const { assertSigned } = await import('./nightly-run.mjs');
    await assertSigned({ nightly, source }, env, { send });
  };

export async function publish(call, version, folder, wanted, mayPublish) {
  await mayPublish();
  const files = callFor(call, wanted);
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
    { ...json(wanted), again: mayPublish }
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

/**
 * Both public lists have to name the release that came back. One that is missing is
 * no proof.
 */
export async function confirmBack(version, shown, send = fetch) {
  const { currentRelease } = await readList(
    `${PUBLIC}native/releases.json`,
    send
  );
  const latest = await readList(`${PUBLIC}latest.json`, send);
  assert.notEqual(shown, version);
  for (const name of [currentRelease, latest.version])
    assert.equal(name, shown, `${version} may still be offered`);
}

export function wantedFrom({ SIGNING_RUN, CLOCK }) {
  assert.match(SIGNING_RUN ?? '', /^[1-9]\d{0,19}$/u, 'No number of a run');
  assert.match(CLOCK ?? '', /^(?:true|false)$/u, 'Who started it?');
  return { signing_run: SIGNING_RUN, clock: CLOCK === 'true' };
}

async function main([step, version, folder, ...rest], env) {
  const sizes = {
    ...{ state: 0, record: 0, stop: 0 },
    ...{ ask: 1, publish: 2, confirm: 1, withdraw: 1 },
  };
  const given = [version, folder].filter((value) => value !== undefined);
  if (rest.length || sizes[step] !== given.length)
    throw new Error('client.mjs says at its top how to call it');
  const origin = env.STABLE_GATEWAY;
  const audience = audienceOf(WORKER, origin);
  const call = connect({ origin, token: tokensFrom(env, audience) });
  if (step === 'record') {
    const { recorded, repeated } = await record(call, JSON.parse(env.RECORD));
    console.log(`${repeated ? 'already recorded' : 'recorded'} ${recorded}`);
  } else if (step === 'ask') {
    const may = await ask(call, version, wantedFrom(env));
    const { zip, dmg, nightly, source } = may;
    await mayPublishWith(env, may)();
    await appendFile(
      env.GITHUB_OUTPUT,
      `zip=${zip.sha256}\ndmg=${dmg.sha256}\nnightly=${nightly}\nsource=${source}\n`
    );
    console.log(`${version} may be offered`);
  } else if (step === 'publish') {
    const { done, receipt } = await publish(
      call,
      version,
      folder,
      wantedFrom(env),
      mayPublishWith(env, { nightly: env.NIGHTLY, source: env.SOURCE })
    );
    for (const line of done) console.log(line);
    await writeFile(env.RECEIPT, `${JSON.stringify(receipt)}\n`, {
      flag: 'wx',
    });
    // Nobody gets anything from the bucket of the test Worker.
    if (audience === WORKER) await confirm(receipt);
  } else if (step === 'withdraw') {
    const { shown, repeated } = await withdraw(call, version);
    const { withdrawn } = await state(call);
    assert.ok(withdrawn.includes(version), 'It does not stand as withdrawn');
    if (audience === WORKER) await confirmBack(version, shown);
    console.log(
      `${repeated ? 'already withdrawn' : 'withdrawn'} ${version}, people get ${shown}`
    );
  } else if (step === 'confirm') {
    await confirmOffer(call, version);
    console.log(`${version} stays offered`);
  } else if (step === 'stop') {
    await stop(call);
    console.log('publishing is stopped until a person lifts it by hand');
  } else {
    const now = await state(call);
    console.log(`may ${now.action}, stopped: ${now.stopped}`);
    console.log(`bucket: ${now.place}, all done: ${now.isDone}`);
    for (const { version: known, published } of now.offers)
      console.log(`offered: ${known} ${published}`);
    console.log(`withdrawn: ${now.withdrawn.join(', ') || 'none'}`);
  }
  if (!['state', 'record', 'ask'].includes(step)) await keepCopy(call, env);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  await main(process.argv.slice(2), process.env);
