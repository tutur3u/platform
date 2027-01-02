// Usage: proof.mjs read | write | leave
// Tries the gateway for real in the workflow that withdraws: first only reading,
// then everything that it has to refuse, with files as large as a real app. It
// writes only through the test Worker, whose bucket nobody downloads from. The
// bucket needs its first history, which by-hand.mjs imports. `leave` ends with an offer
// that nobody confirms, so that the timer of the Worker has to pause it. Three hours
// later `read` says whether it did, and the next `write` brings it back first.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { confirmOffer, WORKER, state, withdraw } from './client.mjs';
import {
  audienceOf,
  callFor,
  connect,
  json,
  sendParts,
  tokensFrom,
} from './connect.mjs';
import { APP } from './publication.mjs';

const ZIP = 183_000_000;
const DMG = 195_000_000;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const about = (bytes) => ({ size: bytes.length, sha256: sha256(bytes) });

/** Different in every part, so that a swapped part is never the same. */
export function madeUp(seed, size) {
  const bytes = Buffer.alloc(size);
  let block = createHash('sha512').update(seed).digest();
  const chunk = Buffer.alloc(64 * 1024);
  for (let at = 0; at < chunk.length; at += block.length) {
    block = createHash('sha512').update(block).digest();
    block.copy(chunk, at);
  }
  for (let at = 0, count = 0; at < size; at += chunk.length, count++) {
    chunk.writeUInt32LE(count);
    chunk.copy(bytes, at);
  }
  return bytes;
}

/** Two numbers of today in Vietnam that the test bucket has not had yet. */
function numbersAfter(history, now) {
  const day = new Date(now + 7 * 3_600_000)
    .toISOString()
    .slice(2, 10)
    .replaceAll('-', '');
  const known = history.releases
    .map(({ version }) => version)
    .concat(history.blocked)
    .map((version) => Number(version.split('.')[2]));
  // The second number of a proof is recorded and never offered, so skip it.
  const first = Math.max(Number(`${day}01`), ...known.map((one) => one + 2));
  assert.ok(first + 1 <= Number(`${day}99`), 'No number is left today');
  return [first, first + 1];
}

export async function write(
  call,
  {
    now = Date.now,
    zip = ZIP,
    dmg = DMG,
    run,
    leave = false,
    log = console.log,
  }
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
  if (before.unproven) {
    const { version: left, paused, run: signing_run } = before.unproven;
    if (paused) {
      await refuses('paused', confirmOffer(call, left));
      await call(
        'offer',
        'POST',
        `/offer/${left}`,
        json({ signing_run, clock: false })
      );
      assert.equal((await state(call)).latest.version, left);
      log('a paused offer came back');
    }
    await withdraw(call, left);
  }
  const [first, second] = numbersAfter(before.history, now());
  const files = {
    zip: madeUp(`zip ${first}`, zip),
    dmg: madeUp(`dmg ${first}`, dmg),
  };
  const recordFor = (build) => ({
    schema: 1,
    app: APP,
    version: `1.1.${build}`,
    build,
    source: sha256(String(build)).slice(0, 40),
    macos: '13.0',
    zip: about(files.zip),
    dmg: about(files.dmg),
    news: {
      version: `1.1.${build}`,
      number: build,
      at: new Date(now()).toISOString(),
      changes: [{ id: 'proof' }],
    },
  });
  const made = recordFor(first);
  const { version } = made;
  const place = (kind, of = version) => `/files/${of}/${kind}`;
  const wanted = { signing_run: run, clock: false };
  const carry = callFor(call, { ...wanted, hotfix: made.source });
  const keep = (value) =>
    call('record', 'POST', `/record/${value.version}`, json(value));
  const begin = (kind, file = made[kind]) =>
    carry('start', 'POST', place(kind), json(file));
  const offer = (of = version, how = wanted) =>
    call('offer', 'POST', `/offer/${of}`, json(how));
  const send = (kind, begun, read) =>
    sendParts(
      carry,
      place(kind),
      begun,
      files[kind].length,
      read ?? (async (at, length) => files[kind].subarray(at, at + length))
    );
  const end = (kind, parts) =>
    carry('complete', 'POST', `${place(kind)}/complete`, json(parts));
  /** Nothing stands where people would get it from. */
  const isAbsent = async (kind) => {
    const begun = await begin(kind);
    assert.equal(begun.there, false, 'A wrong file was stored');
    return begun;
  };

  await refuses('not-signed', begin('zip'));
  await refuses('channel', keep({ ...made, app: 'com.tuturuuu.desktop' }));
  await keep(made);
  assert.equal((await keep(made)).repeated, true);
  await refuses('signed-before', keep({ ...made, zip: made.dmg }));
  await refuses('other-than-signed', begin('zip', made.dmg));
  await refuses('files', offer());

  // A missing part, and then the same upload as a whole.
  let begun = await isAbsent('zip');
  const whole = await send('zip', begun);
  await refuses('parts', end('zip', { ...whole, parts: whole.parts.slice(1) }));
  // A part whose bytes are not what its checksum says.
  await refuses(
    'checksum',
    carry('part', 'PUT', `${place('zip')}/1`, {
      headers: {
        'x-upload': begun.upload,
        'x-part-sha256': sha256('another part'),
      },
      body: files.zip.subarray(0, begun.part),
    })
  );
  // Two parts in the place of each other. Each of them is fine by itself.
  begun = await isAbsent('zip');
  const swapped = await send('zip', begun, async (at, length) => {
    const other = { 0: begun.part, [begun.part]: 0 }[at] ?? at;
    return files.zip.subarray(other, other + length);
  });
  await refuses('checksum', end('zip', swapped));
  // Two at once end in one file.
  const both = await Promise.all([isAbsent('zip'), isAbsent('zip')]);
  const sent = await Promise.all(both.map((one) => send('zip', one)));
  const ends = await Promise.allSettled(sent.map((one) => end('zip', one)));
  assert.ok(ends.some(({ status }) => status === 'fulfilled'));
  assert.equal((await begin('zip')).there, true);
  log('two at once: one file');
  await refuses('files', offer());
  await end('dmg', await send('dmg', await isAbsent('dmg')));

  await refuses('other-run', offer(version, { ...wanted, signing_run: '1' }));
  await refuses(
    'clock',
    offer(version, { ...wanted, hotfix: made.source, clock: true })
  );
  await refuses(
    'hotfix',
    offer(version, { ...wanted, hotfix: 'a'.repeat(40) })
  );
  await keep(recordFor(second));
  const late = { ...wanted, hotfix: recordFor(second).source };
  // Another proof may have offered one today already.
  const how = { ...wanted, hotfix: made.source };
  const [one, two] = await Promise.allSettled([
    offer(version, how),
    offer(version, how),
  ]);
  const done = [one, two].filter(({ status }) => status === 'fulfilled');
  assert.ok(done.length > 0, String(one.reason));
  assert.equal((await offer(version, how)).repeated, true);
  assert.equal((await state(call)).latest.version, version);
  log('offered once');
  await refuses('unproven', offer(`1.1.${second}`, late));
  if (leave) return;
  await confirmOffer(call, version);

  await refuses('already-today', offer(`1.1.${second}`));
  await withdraw(call, version);
  assert.equal((await withdraw(call, version)).repeated, true);
  await refuses('withdrawn', begin('zip'));
  await refuses('withdrawn', offer(version, how));
  const after = await state(call);
  assert.equal(after.latest, null);
  assert.equal(after.history.releases[0].withdrawn, true);
  log('withdrawn for good');
}

/** What is offered, what waits for a yes, and what was taken back last. */
export function shownOf({ latest, unproven, history }) {
  const back = history.releases.find(({ withdrawn }) => withdrawn);
  return [
    `offered: ${latest?.version ?? 'nothing'}`,
    `waits for a yes: ${unproven ? `${unproven.version} until ${unproven.until}` : 'nothing'}`,
    `paused: ${unproven?.paused ?? 'nothing'}`,
    `withdrawn last: ${back?.version ?? 'nothing'}`,
  ];
}

async function main([mode, ...rest], env) {
  if (rest.length || !['read', 'write', 'leave'].includes(mode))
    throw new Error('Usage: proof.mjs read | write | leave');
  const origin = env.NIGHTLY_GATEWAY;
  const audience = audienceOf(WORKER, origin);
  const call = connect({ origin, token: tokensFrom(env, audience) });
  const now = await state(call);
  assert.equal(now.action, 'withdraw', 'Another workflow');
  assert.equal(typeof now.stopped, 'boolean');
  // GitHub promises neither. The first run shows whether both are there.
  console.log(`workflow of the job named: ${now.claims.workflow}`);
  console.log(`number of the environment: ${now.claims.environment}`);
  for (const line of shownOf(now)) console.log(line);
  console.log(`PASS read ${now.place}`);
  if (mode === 'read') return;
  assert.ok(audience.endsWith('-test'), 'Only the test Worker');
  await write(call, { run: env.GITHUB_RUN_ID, leave: mode === 'leave' });
  for (const line of shownOf(await state(call))) console.log(line);
  console.log(`PASS ${mode}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  await main(process.argv.slice(2), process.env);
