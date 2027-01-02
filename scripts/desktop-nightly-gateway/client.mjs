// Usage: client.mjs state | record | ask VERSION | publish VERSION FOLDER | withdraw VERSION
// Talks to the gateway of Nightly from a job in the environment
// desktop-nightly-publish. There is no key to keep: every request gets a new token
// from GitHub. `record` reads RECORD, which record.mjs made. `ask` and `publish`
// read SIGNING_RUN, HOTFIX and CLOCK. FOLDER holds the files of the signing run.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  audienceOf,
  connect,
  json,
  readBack,
  readList,
  switchFrom,
  tokensFrom,
  upload,
} from './connect.mjs';

export const WORKER = 'tuturuuu-desktop-nightly-publish';
const STOP = 'scripts/desktop-nightly-release/stop.json';
const PUBLIC = 'https://tuturuuu.com/desktop/nightly/';
/** What the signing run calls them. */
export const SIGNED = { zip: 'Nightly.zip', dmg: 'Nightly.dmg' };

export const record = (call, made) =>
  call('record', 'POST', `/record/${made.version}`, json(made));
export const ask = (call, version, wanted) =>
  call('ask', 'POST', `/ask/${version}`, json(wanted));
export const withdraw = (call, version) =>
  call('withdraw', 'POST', `/withdraw/${version}`);
export const state = (call) => call('state', 'GET', '/state');

/** Files first. The gateway reads both again before it offers them. */
export async function publish(call, version, folder, wanted, mayPublish) {
  await mayPublish();
  const done = [];
  for (const [kind, name] of Object.entries(SIGNED))
    done.push(
      `${await upload(call, `/files/${version}/${kind}`, join(folder, name))} ${kind}`
    );
  await mayPublish();
  const { published, repeated } = await call(
    'offer',
    'POST',
    `/offer/${version}`,
    json(wanted)
  );
  done.push(
    `${repeated ? 'already offered' : 'offered'} ${version} ${published}`
  );
  return done;
}

/** What people get now has to be this version, in every list and file. */
export async function confirm(version, send = fetch) {
  const latest = await readList(`${PUBLIC}latest.json`, send);
  const feed = await readList(`${PUBLIC}latest/releases.json`, send);
  const { releases } = await readList(`${PUBLIC}history.json`, send);
  const { image, zip } = latest.files;
  const [{ updateTo }] = feed.releases;
  assert.equal(latest.version, version, 'The website shows another version');
  assert.equal(feed.currentRelease, version, 'Updates name another version');
  assert.equal(releases[0]?.version, version, 'The history has another one');
  assert.equal(updateTo.url, `${PUBLIC}${version}/${zip.name}`);
  assert.equal(updateTo.sha256, zip.sha256, 'The lists name other files');
  for (const file of [zip, image])
    await readBack(`${PUBLIC}${version}/${file.name}`, file, send);
}

/** What this run may offer. An empty field of the form is none. */
export function wantedFrom({ SIGNING_RUN, HOTFIX, CLOCK }) {
  assert.match(SIGNING_RUN ?? '', /^[1-9]\d{0,19}$/u, 'No number of a run');
  assert.match(CLOCK ?? '', /^(?:true|false)$/u, 'Who started it?');
  return {
    signing_run: SIGNING_RUN,
    ...(HOTFIX && { hotfix: HOTFIX }),
    clock: CLOCK === 'true',
  };
}

async function main([step, version, folder, ...rest], env) {
  const sizes = { state: 0, record: 0, ask: 1, publish: 2, withdraw: 1 };
  const given = [version, folder].filter((value) => value !== undefined);
  if (rest.length || sizes[step] !== given.length)
    throw new Error(
      'Usage: client.mjs state | record | ask VERSION | publish VERSION FOLDER | withdraw VERSION'
    );
  const origin = env.NIGHTLY_GATEWAY;
  const audience = audienceOf(WORKER, origin);
  const call = connect({ origin, token: tokensFrom(env, audience) });
  if (step === 'record') {
    const { recorded, repeated } = await record(call, JSON.parse(env.RECORD));
    console.log(`${repeated ? 'already recorded' : 'recorded'} ${recorded}`);
  } else if (step === 'ask') {
    const mayPublish = switchFrom(STOP, env);
    await mayPublish();
    await ask(call, version, wantedFrom(env));
    console.log(`${version} may be offered`);
  } else if (step === 'publish') {
    const lines = await publish(
      call,
      version,
      folder,
      wantedFrom(env),
      switchFrom(STOP, env)
    );
    for (const line of lines) console.log(line);
    // Nobody gets anything from the bucket of the test Worker.
    if (audience === WORKER) await confirm(version);
  } else if (step === 'withdraw') {
    const { repeated } = await withdraw(call, version);
    console.log(`${repeated ? 'already withdrawn' : 'withdrawn'} ${version}`);
  } else {
    const now = await state(call);
    console.log(`may ${now.action}, stopped: ${now.stopped}`);
    console.log(`bucket: ${now.place}`);
    console.log(
      `token: workflow ${now.claims.workflow}, environment ${now.claims.environment}`
    );
    console.log(`offered: ${now.latest?.version ?? 'nothing'}`);
    for (const { version: known, withdrawn } of now.history.releases)
      console.log(`known: ${known}${withdrawn ? ' (withdrawn)' : ''}`);
    console.log(`blocked: ${now.history.blocked.join(', ') || 'none'}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  await main(process.argv.slice(2), process.env);
