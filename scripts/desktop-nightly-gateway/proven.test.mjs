import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { approvalOf } from './approve.mjs';
import { confirmBack } from './client.mjs';
import { connect, keepCopy } from './connect.mjs';
import {
  DAY,
  inFolder,
  MORNING,
  setup,
  signedBuild,
  source,
} from './gateway.fixture.mjs';
import { forget } from './forget.mjs';
import { PROOF, restore, resume } from './publication.mjs';
import { mayStillGoOut } from './still.mjs';
import { toolsCheck } from './tools.mjs';

const first = signedBuild('27020201');
const second = signedBuild('27020202');
const next = signedBuild('27020301');
const late = signedBuild('27020399');
const at = (time) => new Date(time).toISOString().replace('.000Z', 'Z');

test('a stop ends publishing at once, and only a person lifts it', async () => {
  const world = await setup();
  await world.record(first);
  assert.equal((await world.endAll()).repeated, false);
  assert.equal((await world.endAll()).repeated, true);
  assert.equal((await world.state()).stopped, true);
  await assert.rejects(world.askFor(first), /ask: stopped/u);
  await assert.rejects(world.publish(first), /start: stopped/u);
  assert.deepEqual(world.fixed(), []);
  // No run can set it back, whatever it may do.
  for (const action of ['record', 'publish', 'withdraw'])
    for (const path of ['/start', '/resume', '/stop/off'])
      assert.equal(
        (await world.as(action, () => world.ask('POST', path, {}))).status,
        403
      );
  for (const action of ['record', 'publish'])
    assert.equal(
      (await world.as(action, () => world.ask('POST', '/stop'))).status,
      403
    );
  await resume(world.bucket);
  await world.publish(first);
  // What is offered stays, and can still be confirmed or taken back.
  await world.endAll();
  await world.confirm(first);
  assert.equal((await world.withdraw(first.version)).repeated, false);
});

test('a stop wins against an offer that runs at this moment', async () => {
  const world = await setup();
  await world.record(first);
  const { put } = world.bucket;
  world.bucket.put = async (key, ...rest) => {
    if (key === 'current/publication.json') {
      world.bucket.put = put;
      await world.endAll();
    }
    return put(key, ...rest);
  };
  await assert.rejects(world.publish(first), /changed-meanwhile/u);
  assert.equal(world.publication().latest, null);
});

test('an offer that nobody confirms is withdrawn without its run', async () => {
  const world = await setup();
  await world.timer();
  await world.record(first);
  await world.publish(first);
  await world.timer();
  world.now += PROOF - 1;
  await world.timer();
  assert.equal((await world.state()).latest.version, first.version);
  world.now += 1;
  await world.timer();
  const { latest, history, unproven } = await world.state();
  assert.deepEqual([latest, unproven], [null, null]);
  assert.equal(history.releases[0].withdrawn, true);
  const { length } = world.writes;
  await world.timer();
  assert.equal(world.writes.length, length);
  await assert.rejects(world.confirm(first), /not-offered/u);
});

test('a confirmed offer stays, and no other workflow confirms it', async () => {
  const world = await setup();
  await world.record(first);
  await assert.rejects(world.confirm(first), /not-offered/u);
  await world.publish(first);
  for (const action of ['record', 'withdraw'])
    await assert.rejects(
      world.as(action, () => world.confirm(first)),
      /action/u
    );
  // No other one comes before that.
  await world.record(second);
  const how = { hotfix: source };
  await assert.rejects(world.publish(second, how), /unproven/u);
  await world.confirm(first);
  assert.equal((await world.confirm(first)).repeated, true);
  world.now += DAY;
  await world.timer();
  assert.equal((await world.state()).latest.version, first.version);

  // Confirmed right when the timer wants to withdraw it.
  const close = await setup();
  await close.record(first);
  await close.publish(first);
  close.now += PROOF;
  const { put } = close.bucket;
  close.bucket.put = async (...all) => {
    close.bucket.put = put;
    await close.confirm(first);
    return put(...all);
  };
  await close.timer();
  assert.equal((await close.state()).latest.version, first.version);
});

test('a number below a withdrawn one is used up, and no later day can be', async () => {
  const world = await setup();
  await world.withdraw(second.version);
  await world.record(first);
  await assert.rejects(world.publish(first), /overtaken/u);
  await assert.rejects(world.withdraw(late.version), /withdraw: day/u);
  world.now += DAY;
  await world.release(next);
});

test('what was taken back does not come again under a higher number', async () => {
  const world = await setup();
  await world.release(first);
  await world.withdraw(first.version);
  await world.record(signedBuild('27020202'));
  await assert.rejects(world.askFor(second), /taken-back/u);
  await assert.rejects(world.askFor(second, { hotfix: source }), /taken-back/u);
});

test('right before the offer the commit and its yes are asked again', async () => {
  const about = { version: first.version, source };
  const offers = (list) =>
    async function* () {
      yield* list;
    };
  const rule = {
    ...{ schema: 1, kind: 'nightly-standing' },
    ...{ app: 'com.tuturuuu.desktop.nightly', architecture: 'arm64' },
    enabled: true,
    valid_from: at(MORNING - DAY),
    until: at(MORNING + DAY),
  };
  const ask = (names, standing = rule, list = [{ commit: source }]) =>
    mayStillGoOut(
      about,
      { GITHUB_TOKEN: 'none' },
      {
        read: async () => names?.map((name) => ({ name })) ?? {},
        offers: offers(list),
        send: async () =>
          standing
            ? Response.json(standing)
            : new Response('', { status: 404 }),
        now: () => MORNING,
      }
    );
  await ask(['27020201.json'], null);
  await ask([]);
  for (const standing of [
    null,
    { ...rule, enabled: false },
    { ...rule, until: rule.valid_from },
    { ...rule, until: at(MORNING) },
  ])
    await assert.rejects(ask(['27020202.json'], standing));
  await assert.rejects(ask(null), /not readable/u);
  const back = [
    { commit: 'b'.repeat(40) },
    { commit: source, withdrawn: true },
  ];
  await assert.rejects(ask(['27020201.json'], rule, back), /took this/u);
});

test('the job asks all of it after the upload, and a no ends the offer', async () => {
  const world = await setup();
  await world.record(first);
  const { publish } = await import('./client.mjs');
  let asked = 0;
  const once = async () => {
    if (++asked === 2) throw new Error('Canary took this commit back');
  };
  await assert.rejects(
    inFolder(first.files, (folder) =>
      publish(
        world.call,
        first.version,
        folder,
        { signing_run: '10', clock: false },
        once
      )
    ),
    /took this commit back/u
  );
  assert.equal(world.publication().latest, null);
});

test('a withdrawal is done only when the public list says so', async () => {
  const world = await setup();
  await world.release(first);
  const send = (url) => world.shown(url.split('/desktop/nightly/')[1]);
  await assert.rejects(confirmBack(first.version, send), /as withdrawn/u);
  await assert.rejects(confirmBack(second.version, send), /as withdrawn/u);
  await world.withdraw(first.version);
  await confirmBack(first.version, send);
  await world.withdraw(second.version);
  await confirmBack(second.version, send);
  const gone = async () => new Response('', { status: 404 });
  await assert.rejects(confirmBack(first.version, gone), /not there/u);
});

test('no file is public before the yes, and a withdrawn one stays', async () => {
  const world = await setup();
  await world.record(first);
  await world.record(second);
  await world.withdraw(first.version);
  await assert.rejects(world.publish(first), /start: withdrawn/u);
  assert.deepEqual(world.fixed(), []);
  await world.release(second);
  const files = world.fixed();
  await world.withdraw(second.version);
  assert.deepEqual(world.fixed(), files);
  for (const key of files) {
    const answer = await world.shown(key.slice('fixed/'.length));
    assert.equal(answer.status, 200);
    const kind = key.endsWith('.zip') ? 'zip' : 'dmg';
    const bytes = Buffer.from(await answer.arrayBuffer());
    assert.ok(bytes.equals(second.files[kind]));
  }
  // Blocked while its parts are on their way.
  const late = await setup();
  await late.record(first);
  const { send } = late;
  late.send = async (url, options) => {
    if (url.endsWith('/zip/complete')) {
      late.send = send;
      await late.withdraw(first.version);
    }
    return send(url, options);
  };
  await assert.rejects(late.publish(first), /complete: withdrawn/u);
  assert.deepEqual(late.fixed(), []);
});

test('only the tools that were read may sign', async () => {
  const world = await setup();
  const no = async () => {
    throw new Error('other tools');
  };
  world.tools = no;
  await assert.rejects(world.record(first), /unavailable/u);
  world.tools = async () => {};
  await world.record(first);
  world.tools = no;
  await assert.rejects(world.askFor(first), /unavailable/u);
  await assert.rejects(world.publish(first), /unavailable/u);
  // The log has the kind of an unknown error, and never its text.
  assert.match(world.logs.at(-1), /"failed":"Error"/u);
  assert.doesNotMatch(world.logs.join(), /other tools/u);

  const there = {
    '.github/workflows/desktop-preview-release.yaml':
      'run: node scripts/a/one.mjs\nrun: node scripts/a/three.sh',
    'scripts/a/one.mjs': "import { two } from '../b/two.mjs';",
    'scripts/b/two.mjs': "await import('../a/one.mjs')",
    'scripts/a/three.sh': 'true',
  };
  const approved = approvalOf('nightly', (path) => there[path]);
  assert.deepEqual(
    Object.keys(approved.files).sort(),
    Object.keys(there).sort()
  );
  const check = (list, files = there) =>
    toolsCheck(list, { readAt: async (_, path) => files[path] })({
      tools: source,
    });
  await check(approved);
  for (const path of Object.keys(there))
    await assert.rejects(
      check(approved, { ...there, [path]: 'else' }),
      /other-tools/u
    );
  for (const none of [null, undefined, {}, { files: {} }])
    await assert.rejects(check(none), /not-approved/u);
  assert.throws(() => approvalOf('nightly', () => 'run: true'), /none of its/u);
});

test('before every new try the switch is asked again', async () => {
  let tries = 0;
  const call = connect({
    origin: 'https://gateway.test',
    token: async () => 'token',
    wait: 0,
    async send() {
      tries++;
      throw new Error('no line');
    },
  });
  const again = async () => {
    throw new Error('Publishing is stopped');
  };
  await assert.rejects(call('offer', 'POST', '/x', { again }), /is stopped/u);
  assert.equal(tries, 1);
  await assert.rejects(call('offer', 'POST', '/x'), /no answer/u);
  assert.equal(tries, 4);

  const world = await setup();
  await world.record(first);
  const { send } = world;
  world.send = async (url, options) => {
    if (!url.includes('/offer/')) return send(url, options);
    world.stop = true;
    throw new Error('no line');
  };
  await assert.rejects(world.publish(first), /stopped before/u);
  assert.equal(world.publication().latest, null);
});

test('a lost state comes back from its copy, and stays stopped', async () => {
  const world = await setup();
  await world.release(first);
  const folder = await mkdtemp(join(tmpdir(), 'nightly-copy-'));
  const COPY = join(folder, 'state.json');
  try {
    await keepCopy(world.call, { COPY });
    const copy = JSON.parse(await readFile(COPY, 'utf8'));
    const context = {
      bucket: world.bucket,
      run: 'by-hand',
      now: () => MORNING,
    };
    await assert.rejects(restore(context, copy), /still-there/u);
    world.objects.delete('current/publication.json');
    await assert.rejects(world.withdraw(first.version), /import-first/u);
    await restore(context, copy);
    const { latest, stopped } = await world.state();
    assert.deepEqual([latest.version, stopped], [first.version, true]);
    await world.withdraw(first.version);
    // Without a copy, a withdrawal still ends well.
    await keepCopy(world.call, { COPY: join(folder, 'none', 'state.json') });
  } finally {
    await rm(folder, { recursive: true });
  }
});

test('the opened files of a run are deleted, and those alone', async () => {
  let there = [
    { id: 1, name: 'nightly-offer-77' },
    { id: 2, name: 'nightly-state-publish-77' },
  ];
  const env = { GH_TOKEN: 'none', GITHUB_RUN_ID: '77' };
  const send = async (url, { method }) => {
    if (method !== 'DELETE') {
      assert.ok(url.includes('/runs/77/artifacts'));
      return Response.json({ artifacts: there });
    }
    there = there.filter(({ id }) => !url.endsWith(`/artifacts/${id}`));
    return new Response(null, { status: 204 });
  };
  await forget('nightly-offer-77', env, send);
  assert.deepEqual(
    there.map(({ id }) => id),
    [2]
  );
  await forget('nightly-offer-77', env, send);
  there.push({ id: 3, name: 'nightly-offer-77' });
  const stuck = async (url, how) =>
    how.method === 'DELETE' ? new Response(null) : send(url, how);
  await assert.rejects(forget('nightly-offer-77', env, stuck), /still there/u);
});
