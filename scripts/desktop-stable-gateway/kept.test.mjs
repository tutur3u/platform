import assert from 'node:assert/strict';
import test from 'node:test';
import desktopWorker from '../lumen-packs/desktop.worker.mjs';
import { stableTools } from './approved.mjs';
import {
  HOUR,
  liveLists,
  NOW,
  OTHER,
  setup,
  signedRelease,
} from './gateway.fixture.mjs';
import {
  importOnce,
  LISTS,
  PROOF,
  restore,
  resume,
  STATE,
} from './publication.mjs';

const first = signedRelease('1.1.3');
const second = signedRelease('1.1.4', OTHER);
const both = (version) => [version, version];

test('the files of a withdrawn release stay at their public address', async () => {
  const world = await setup();
  const read = async (name) => {
    const answer = await desktopWorker.fetch(
      new Request(`https://tuturuuu.com/desktop/download/1.1.3/${name}`),
      { DESKTOP: world.bucket }
    );
    assert.equal(answer.status, 200, name);
    return Buffer.from(await answer.arrayBuffer());
  };
  const areThere = async () => {
    for (const kind of ['zip', 'dmg']) {
      const bytes = await read(`Tuturuuu-macos-arm64.${kind}`);
      assert.ok(bytes.equals(first.files[kind]));
    }
  };
  // By a run, and by the timer.
  await world.record(first);
  await world.publish(first);
  const keys = [...world.objects.keys()];
  await areThere();
  world.now += PROOF;
  await world.timer();
  assert.deepEqual(await world.shown(), both('1.1.2'));
  await areThere();
  await world.withdraw('1.1.3');
  await areThere();
  for (const key of keys) assert.ok(world.objects.has(key), key);
});

test('a stop ends publishing at once, and only a person lifts it', async () => {
  const world = await setup();
  await world.record(first);
  await world.endAll();
  assert.equal((await world.endAll()).repeated, true);
  assert.equal((await world.state()).stopped, true);
  await assert.rejects(world.askFor(first), /stopped/u);
  await assert.rejects(world.publish(first), /start: stopped/u);
  assert.deepEqual(world.fixed(), []);
  for (const action of ['record', 'publish']) {
    const answer = await world.as({ action }, () => world.ask('POST', '/stop'));
    assert.equal(answer.status, 403);
  }
  await resume(world.bucket);
  await world.publish(first);
  await world.endAll();
  await world.confirm(first);
  assert.equal((await world.withdraw('1.1.3')).shown, '1.1.2');
});

test('the rule on main also stops a repeated offer and every part', async () => {
  const world = await setup();
  await world.record(first);
  const { send } = world;
  const stopped = { enabled: true, stop: true, blocked: [] };
  world.send = async (url, options) => {
    if (url.endsWith('/zip/2')) world.rule = stopped;
    return send(url, options);
  };
  await assert.rejects(world.publish(first), /part 2: stopped/u);
  world.send = send;
  world.rule = { ...stopped, stop: false };
  await world.publish(first);
  world.rule = stopped;
  await assert.rejects(world.askFor(first), /stopped/u);
  await assert.rejects(world.publish(first), /start: stopped/u);
});

test('a stop wins against an offer that runs at this moment', async () => {
  const world = await setup();
  await world.record(first);
  const { put } = world.bucket;
  world.bucket.put = async (key, ...rest) => {
    if (key === STATE) {
      world.bucket.put = put;
      await world.endAll();
    }
    return put(key, ...rest);
  };
  await assert.rejects(world.publish(first), /changed-meanwhile/u);
  assert.deepEqual(await world.shown(), both('1.1.2'));
});

test('an offer that nobody confirms goes back without its run', async () => {
  const world = await setup();
  await world.timer();
  await world.record(first);
  await world.publish(first);
  await world.record(second);
  await assert.rejects(world.askFor(second), /unproven/u);
  world.now += PROOF - 1;
  await world.timer();
  assert.deepEqual(await world.shown(), both('1.1.3'));
  world.now += 1;
  await world.timer();
  assert.deepEqual(await world.shown(), both('1.1.2'));
  assert.ok((await world.state()).withdrawn.includes('1.1.3'));
  await assert.rejects(world.confirm(first), /not-offered/u);
  const { length } = world.writes;
  await world.timer();
  assert.equal(world.writes.length, length);

  await world.release(second);
  assert.equal((await world.confirm(second)).repeated, true);
  world.now += PROOF;
  await world.timer();
  assert.deepEqual(await world.shown(), both('1.1.4'));
  for (const action of ['record', 'withdraw'])
    await assert.rejects(
      world.as({ action }, () => world.confirm(second)),
      /action/u
    );
});

test('the timer ends an offer whose lists were written only half', async () => {
  const world = await setup();
  await world.record(first);
  const { put } = world.bucket;
  world.bucket.put = async (key, ...rest) => {
    if (key === LISTS.latest) throw new Error('the line is down');
    return put(key, ...rest);
  };
  await assert.rejects(world.publish(first), /unavailable/u);
  await assert.rejects(world.confirm(first), /unfinished/u);
  world.bucket.put = put;
  world.now += PROOF;
  await world.timer();
  assert.deepEqual(await world.shown(), both('1.1.2'));
});

test('the timer ends a withdrawal that broke off', async () => {
  for (const stuck of [LISTS.feed, LISTS.latest]) {
    const world = await setup();
    await world.release(first);
    const { put } = world.bucket;
    world.bucket.put = async (key, ...rest) => {
      if (key === stuck) throw new Error('the line is down');
      return put(key, ...rest);
    };
    await assert.rejects(world.withdraw('1.1.3'), /unavailable/u);
    world.bucket.put = put;
    await world.timer();
    assert.deepEqual(await world.shown(), both('1.1.2'));
    assert.equal((await world.state()).isDone, true);
  }
});

test('what was taken back does not come again under a higher number', async () => {
  for (const change of [
    {},
    { nightly: OTHER.nightly },
    { source: OTHER.source },
  ]) {
    const world = await setup();
    await world.release(first);
    await world.withdraw('1.1.3');
    await world.record(signedRelease('1.1.4', change));
    await assert.rejects(world.askFor(second), /taken-back/u);
  }
});

test('a number below a withdrawn one is used up, and a slip blocks few', async () => {
  const world = await setup();
  await world.withdraw('1.1.7');
  await world.record(signedRelease('1.1.6'));
  await assert.rejects(world.askFor({ version: '1.1.6' }), /overtaken/u);
  await assert.rejects(world.withdraw('1.1.98'), /number/u);
  await world.release(signedRelease('1.1.8'));
});

test('no file is public before the yes', async () => {
  const late = { ...first, made: { ...first.made } };
  for (const [change, reason] of [
    [{ event: 'workflow_dispatch' }, /start: rehearsal/u],
    [{ now: NOW - HOUR }, /start: nightly-too-new/u],
  ]) {
    const world = await setup();
    const { now = NOW, ...record } = change;
    await world.record(late, record);
    world.now = now;
    await assert.rejects(world.publish(late), reason);
    assert.deepEqual(world.fixed(), []);
  }
  // Blocked while its parts are on their way.
  const world = await setup();
  await world.record(first);
  const { send } = world;
  world.send = async (url, options) => {
    if (url.endsWith('/zip/complete'))
      await world.as({ send }, () => world.withdraw('1.1.3'));
    return send(url, options);
  };
  await assert.rejects(world.publish(first), /complete: withdrawn/u);
  assert.deepEqual(world.fixed(), []);
});

test('a withdrawal replaces a list of somebody else that names the version', async () => {
  for (const at of [LISTS.feed, LISTS.latest]) {
    const world = await setup();
    await world.release(first);
    const mine = JSON.parse(world.objects.get(at).bytes);
    world.store(at, Buffer.from(JSON.stringify({ ...mine, more: 1 }, null, 2)));
    assert.equal((await world.withdraw('1.1.3')).shown, '1.1.2');
    assert.deepEqual(await world.shown(), both('1.1.2'));
    // Somebody puts it back later, and the next withdrawal looks again.
    world.store(at, Buffer.from(JSON.stringify(mine)));
    assert.equal((await world.withdraw('1.1.3')).repeated, true);
    assert.deepEqual(await world.shown(), both('1.1.2'));
  }
  const world = await setup();
  await world.release(first);
  await world.withdraw('1.1.3');
  const { length } = world.writes;
  await world.withdraw('1.1.3');
  assert.equal(world.writes.length, length);
});

test('an unknown list stays, and keeps the other one from nothing', async () => {
  const other = Buffer.from(
    liveLists('1.1.9').feed.replaceAll('1.1.9', '1.1.8')
  );
  // An offer writes nothing beside a list that it does not know.
  const offer = await setup();
  await offer.record(first);
  const { put } = offer.bucket;
  offer.bucket.put = async (key, ...rest) => {
    if (key === LISTS.feed) throw new Error('the line is down');
    return put(key, ...rest);
  };
  await assert.rejects(offer.publish(first), /unavailable/u);
  offer.bucket.put = put;
  offer.store(LISTS.feed, other);
  await assert.rejects(offer.publish(first), /other-lists/u);
  assert.deepEqual(await offer.shown(), ['1.1.8', '1.1.2']);
  // A withdrawal is red too, but what named the version has gone back.
  const back = await setup();
  await back.release(first);
  back.store(LISTS.feed, other);
  await assert.rejects(back.withdraw('1.1.3'), /other-lists/u);
  assert.deepEqual(await back.shown(), ['1.1.8', '1.1.2']);
  assert.ok(back.objects.get(LISTS.feed).bytes.equals(other));
});

test('a list never has the text of an earlier turn', async () => {
  const world = await setup();
  const seen = new Set();
  const look = () => {
    const { httpEtag } = world.objects.get(LISTS.feed);
    assert.ok(!seen.has(httpEtag), 'An older writer could replace it');
    seen.add(httpEtag);
  };
  look();
  for (let number = 3; number <= 60; number++) {
    const change = {
      nightly: `1.1.2702${String(number).padStart(2, '0')}01`,
      source: String(number).padStart(40, '0'),
    };
    world.history.releases = [
      {
        ...{ version: change.nightly, source: change.source },
        published: new Date(NOW - 80 * HOUR).toISOString(),
      },
    ];
    await world.release(signedRelease(`1.1.${number}`, change));
    look();
    await world.withdraw(`1.1.${number}`);
    look();
  }
});

test('the release that the state starts from can go back as well', async () => {
  const world = await setup({ older: [liveLists('1.1.1')] });
  await world.release(first);
  await world.withdraw('1.1.3');
  assert.equal((await world.withdraw('1.1.2')).shown, '1.1.1');
  assert.deepEqual(await world.shown(), both('1.1.1'));
  await world.release(second);
  assert.deepEqual(await world.shown(), both('1.1.4'));

  const empty = await setup({ imported: false });
  const start = (older) =>
    importOnce(
      { bucket: empty.bucket, run: 'by-hand', now: () => NOW },
      { withdrawn: [], older }
    );
  // Without its files, a release would come back that nobody can get.
  await assert.rejects(start([liveLists('1.1.0')]), /files/u);
  await assert.rejects(start([liveLists('1.1.2')]));
  await start([liveLists('1.1.1')]);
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

  const commit = 'c'.repeat(40);
  const files = { 'a.mjs': 'one', 'b.yaml': 'two' };
  const sums = {
    'a.mjs': '7692c3ad3540bb803c020b3aee66cd8887123234ea0c6e7143c0add73ff431ed',
    'b.yaml':
      '3fc4ccfe745870e2c0d99f71f30ff0656c8dedd41cc1d7d3d376b0dbe685e2f3',
  };
  const tools = 'f'.repeat(64);
  const check = (approved, there = files, rule = { tools }) =>
    stableTools(approved, {
      async readAt(wanted, path) {
        assert.equal(wanted, commit);
        return path.endsWith('rule.json') ? JSON.stringify(rule) : there[path];
      },
    })({ tools: commit });
  await check({ tools, files: sums });
  await assert.rejects(check(null), /not-approved/u);
  await assert.rejects(check({ tools, files: {} }), /not-approved/u);
  await assert.rejects(check({ files: sums }, files, {}), /other-tools/u);
  await assert.rejects(
    check({ tools, files: sums }, { ...files, 'a.mjs': 'one ' }),
    /other-tools/u
  );
  await assert.rejects(
    check({ tools, files: sums }, files, { tools: 'e'.repeat(64) }),
    /other-tools/u
  );
  // As long as nothing was approved, nothing comes out.
  await assert.rejects(stableTools()({ tools: commit }), /not-approved/u);
});

test('a lost state comes back from its copy, and stays stopped', async () => {
  const world = await setup();
  await world.release(first);
  const { copy } = await world.call('copy', 'GET', '/copy');
  const context = { bucket: world.bucket, run: 'by-hand', now: () => NOW };
  await assert.rejects(restore(context, copy), /still-there/u);
  // After the copy came one more, which the copy does not know.
  await world.release(second);
  world.objects.delete(STATE);
  await assert.rejects(world.withdraw('1.1.4'), /import-first/u);
  await restore(context, copy);
  assert.equal((await world.state()).stopped, true);
  await world.withdraw('1.1.4');
  assert.deepEqual(await world.shown(), both('1.1.3'));
  await assert.rejects(restore(context, { ...copy, app: 'other' }));
});
