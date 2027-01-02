// Usage: proof.mjs read | write
// Tries the gateway for real in the workflow that withdraws: first only reading,
// then all that it has to refuse, with files as large as a real app. It writes
// only through the test Worker, whose bucket nobody downloads from. The bucket
// needs the two lists of a made-up release and its state (README.md). It takes
// two real Nightlies from the public history: one that people had for 72 hours,
// and if there is one, a newer or a withdrawn one that has to be refused.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import {
  audienceOf,
  callFor,
  connect,
  json,
  readList,
  sendParts,
  tokensFrom,
} from '../desktop-nightly-gateway/connect.mjs';
import { about, madeUp } from '../desktop-nightly-gateway/proof.mjs';
import { confirmOffer, state, withdraw, WORKER } from './client.mjs';
import { APP, LIVED } from './publication.mjs';

const ZIP = 178_000_000;
const DMG = 195_000_000;
const HISTORY = 'https://tuturuuu.com/desktop/nightly/history.json';

export async function write(
  call,
  { history, now = Date.now, zip = ZIP, dmg = DMG, run, log = console.log }
) {
  const refuses = async (reason, answer) => {
    await assert.rejects(answer, (error) => {
      assert.ok(error.message.endsWith(`: ${reason}`), error.message);
      return true;
    });
    log(`refused: ${reason}`);
  };
  const before = await state(call);
  assert.equal(before.place, 'test', 'This is not the test bucket');
  const isFine = ({ version, withdrawn }) =>
    !withdrawn && !history.blocked.includes(version);
  // A proof takes its release back, so each one needs another Nightly.
  const isNew = ({ version, source }) =>
    !before.offers.some(
      (one) => one.nightly === version || one.source === source
    );
  const age = ({ published }) => now() - Date.parse(published);
  const lived = history.releases.find(
    (entry) => isNew(entry) && isFine(entry) && age(entry) >= LIVED
  );
  assert.ok(lived, 'No new Nightly was public for 72 hours yet');
  const number = before.highest - 10_100 + 1;
  const version = `1.1.${number}`;
  const files = { zip: madeUp(`zip ${number}`, zip), dmg: madeUp('dmg', dmg) };
  const made = {
    ...{ schema: 1, app: APP, kind: 'weekly', event: 'schedule' },
    ...{ version, build: 10_100 + number, source: lived.source },
    ...{ nightly: lived.version, macos: '13.0' },
    ...{ zip: about(files.zip), dmg: about(files.dmg) },
  };
  const wanted = { signing_run: run, clock: false };
  const place = (kind, of = version) => `/files/${of}/${kind}`;
  const toFiles = callFor(call, wanted);
  const keep = (change = {}) => {
    const value = { ...made, ...change };
    return call('record', 'POST', `/record/${value.version}`, json(value));
  };
  const begin = (kind, file = made[kind]) =>
    toFiles('start', 'POST', place(kind), json(file));
  const offer = (of = version, how = wanted) =>
    call('offer', 'POST', `/offer/${of}`, json(how));
  const send = (kind, begun, read) =>
    sendParts(
      toFiles,
      place(kind),
      begun,
      files[kind].length,
      read ?? (async (at, length) => files[kind].subarray(at, at + length))
    );
  const end = (kind, parts) =>
    toFiles('complete', 'POST', `${place(kind)}/complete`, json(parts));
  const isAbsent = async (kind) => {
    const begun = await begin(kind);
    assert.equal(begun.there, false, 'A wrong file was stored');
    return begun;
  };

  await refuses('not-signed', begin('zip'));
  await refuses('channel', keep({ app: 'com.tuturuuu.desktop.nightly' }));
  await keep();
  await refuses('signed-before', keep({ zip: made.dmg }));
  await refuses('other-than-signed', begin('zip', made.dmg));
  await refuses('files', offer());
  const begun = await isAbsent('zip');
  const swapped = await send('zip', begun, async (at, length) => {
    const other = { 0: begun.part, [begun.part]: 0 }[at] ?? at;
    return files.zip.subarray(other, other + length);
  });
  await refuses('checksum', end('zip', swapped));
  const both = await Promise.all([isAbsent('zip'), isAbsent('zip')]);
  const sent = await Promise.all(both.map((one) => send('zip', one)));
  const ends = await Promise.allSettled(sent.map((one) => end('zip', one)));
  assert.ok(ends.some(({ status }) => status === 'fulfilled'));
  log('two at once: one file');
  await refuses('files', offer());
  await end('dmg', await send('dmg', await isAbsent('dmg')));

  // The next number, recorded for what may not move up.
  const late = `1.1.${number + 1}`;
  const refused = [
    ...history.releases
      .filter((entry) => isNew(entry) && !isFine(entry))
      .map((entry) => [entry, 'nightly-withdrawn']),
    ...history.releases
      .filter((entry) => isNew(entry) && isFine(entry) && age(entry) < LIVED)
      .map((entry) => [entry, 'nightly-too-new']),
  ];
  const [[bad, reason] = []] = refused;
  if (bad) {
    await keep({
      ...{ version: late, build: made.build + 1 },
      ...{ nightly: bad.version, source: bad.source },
    });
    await refuses(reason, offer(late));
  } else log('NOT TRIED: no withdrawn or newer Nightly is public');

  const results = await Promise.allSettled([offer(), offer()]);
  const done = results.filter(({ status }) => status === 'fulfilled');
  assert.ok(done.length > 0, String(results[0].reason));
  assert.equal((await offer()).repeated, true);
  const offered = await state(call);
  assert.equal(offered.offers[0].version, version);
  assert.equal(offered.isDone, true);
  log('offered once');
  await confirmOffer(call, version);
  assert.equal((await state(call)).unproven, null);
  const back = await withdraw(call, version);
  const [older] = before.offers.filter(
    (entry) => !before.withdrawn.includes(entry.version)
  );
  assert.equal(back.shown, older.version);
  assert.equal((await withdraw(call, version)).repeated, true);
  await refuses('withdrawn', offer());
  await refuses('withdrawn', begin('zip'));
  const again = `1.1.${number + 2}`;
  await keep({ version: again, build: made.build + 2 });
  await refuses('taken-back', offer(again));
  const after = await state(call);
  assert.equal(after.highest, made.build);
  assert.ok(after.withdrawn.includes(version));
  log(`withdrawn for good, ${back.shown} is back`);
}

async function main([mode, ...rest], env) {
  if (rest.length || !['read', 'write'].includes(mode))
    throw new Error('Usage: proof.mjs read | write');
  const origin = env.STABLE_GATEWAY;
  const audience = audienceOf(WORKER, origin);
  const call = connect({ origin, token: tokensFrom(env, audience) });
  const now = await state(call);
  assert.equal(now.action, 'withdraw', 'Another workflow');
  assert.equal(typeof now.stopped, 'boolean');
  console.log(`workflow of the job named: ${now.claims.workflow}`);
  console.log(`number of the environment: ${now.claims.environment}`);
  console.log(`PASS read ${now.place}`);
  if (mode === 'read') return;
  assert.ok(audience.endsWith('-test'), 'Only the test Worker');
  const history = await readList(HISTORY);
  await write(call, { history, run: env.GITHUB_RUN_ID });
  console.log('PASS write');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  await main(process.argv.slice(2), process.env);
