import assert from 'node:assert/strict';
import test from 'node:test';
import { sha256 } from '../desktop-nightly-gateway/bucket.fixture.mjs';
import { json, sendParts } from '../desktop-nightly-gateway/connect.mjs';
import {
  liveLists,
  NIGHTLY,
  NOW,
  OTHER,
  setup,
  signedRelease,
} from './gateway.fixture.mjs';
import { importOnce, LISTS, STATE } from './publication.mjs';

const first = signedRelease('1.1.3');
const second = signedRelease('1.1.4', OTHER);
const [ZIP, DMG] = ['zip', 'dmg'].map(
  (kind) => `fixed/1.1.3/Tuturuuu-macos-arm64.${kind}`
);
const both = (version) => [version, version];

test('apps and the website get exactly the signed release', async () => {
  const world = await setup();
  const { done, receipt } = await world.release(first);
  assert.deepEqual(done, [
    'uploaded zip',
    'uploaded dmg',
    'offered 1.1.3 2027-03-10T03:00:00.000Z',
  ]);
  assert.deepEqual(await world.shown(), both('1.1.3'));
  assert.ok(world.objects.get(ZIP).bytes.equals(first.files.zip));
  // The receipt knows what was there before, word for word.
  assert.equal(receipt.before.latest, liveLists().latest);
  assert.equal(receipt.before.feed, liveLists().feed.trimEnd());
  assert.equal(receipt.signed.tools, 'c'.repeat(40));
  const { highest, offers } = await world.state();
  assert.equal(highest, 10_103);
  assert.equal(offers[0].nightly, NIGHTLY);
});

test('only a file of this signing run is taken', async () => {
  const world = await setup();
  await assert.rejects(world.publish(first), /start: not-signed/u);
  await world.record(first);
  await assert.rejects(
    world.publish(first, { signing_run: '11' }),
    /not-signed/u
  );
  const other = { ...first, files: { ...first.files, zip: second.files.zip } };
  await assert.rejects(world.publish(other), /start: other-than-signed/u);
  const place = '/files/1.1.3/zip';
  const call = (step, method, path, { headers, body }) =>
    world.call(step, method, path, {
      headers: { ...headers, 'x-signing-run': '10', 'x-clock': 'true' },
      body,
    });
  const begun = await call('start', 'POST', place, json(first.made.zip));
  const wrong = Buffer.alloc(first.made.zip.size, 'x');
  const parts = await sendParts(
    call,
    place,
    begun,
    wrong.length,
    async (at, length) => wrong.subarray(at, at + length)
  );
  await assert.rejects(
    call('complete', 'POST', `${place}/complete`, json(parts)),
    /checksum/u
  );
  assert.deepEqual(world.fixed(), []);
});

test('a record belongs to one run, and no other run may write one', async () => {
  const world = await setup();
  await world.record(first);
  assert.equal((await world.record(first)).repeated, true);
  const again = signedRelease('1.1.3', { source: 'b'.repeat(40) });
  await assert.rejects(world.record(again), /signed-before/u);
  // A rehearsal signs the same number with other files.
  await world.record(again, { run: '11', event: 'workflow_dispatch' });
  await assert.rejects(
    world.askFor(first, { signing_run: '11' }),
    /rehearsal/u
  );
  for (const change of [
    { app: 'com.tuturuuu.desktop.nightly' },
    { schema: 2 },
    { kind: 'hotfix' },
    { version: '1.1.5' },
    { build: 10_105 },
    { source: 'main' },
    { nightly: '1.1.3' },
    { zip: { ...first.made.zip, size: 300_000_001 } },
    { dmg: undefined },
    { event: 'schedule' },
    { receipt: STATE },
  ]) {
    const { made } = signedRelease('1.1.4', change);
    const answer = await world.as({ action: 'record' }, () =>
      world.ask('POST', '/record/1.1.4', made)
    );
    assert.ok([400, 409].includes(answer.status), JSON.stringify(change));
  }
  for (const action of ['publish', 'withdraw']) {
    const answer = await world.as({ action }, () =>
      world.ask('POST', '/record/1.1.4', second.made)
    );
    assert.equal(answer.status, 403);
  }
});

test('a release moves up after exactly 72 hours as a Nightly', async () => {
  const world = await setup();
  await world.record(first);
  world.now = NOW - 60_000;
  await assert.rejects(world.askFor(first), /nightly-too-new/u);
  await assert.rejects(world.publish(first), /nightly-too-new/u);
  world.now = NOW - 1;
  await assert.rejects(world.askFor(first), /nightly-too-new/u);
  world.now = NOW;
  await world.askFor(first);
  assert.deepEqual(await world.shown(), both('1.1.2'));
});

test('without a clear and fine Nightly nothing moves up', async () => {
  const fine = (await setup()).history;
  const [entry] = fine.releases;
  for (const [history, reason] of [
    [new Error('unreadable'), /no answer|unavailable/u],
    [null, /nightly-unclear/u],
    [{ ...fine, complete: undefined }, /nightly-unclear/u],
    [{ ...fine, app: 'com.tuturuuu.desktop' }, /nightly-unclear/u],
    [{ ...fine, releases: [] }, /nightly-other/u],
    [
      { ...fine, releases: [{ ...entry, source: 'b'.repeat(40) }] },
      /nightly-other/u,
    ],
    [
      { ...fine, releases: [{ ...entry, withdrawn: true }] },
      /nightly-withdrawn/u,
    ],
    [{ ...fine, blocked: [NIGHTLY] }, /nightly-withdrawn/u],
    [
      { ...fine, releases: [{ ...entry, published: 'soon' }] },
      /nightly-too-new/u,
    ],
  ]) {
    const world = await setup();
    await world.record(first);
    world.history = history;
    await assert.rejects(world.askFor(first), reason);
    await assert.rejects(world.publish(first), reason);
    assert.deepEqual(await world.shown(), both('1.1.2'));
  }
  // Taken back while the gateway reads the stored files for the offer.
  const late = await setup();
  await late.record(first);
  const { get } = late.bucket;
  late.bucket.get = async (key) => {
    const object = await get(key);
    if (key === DMG && object) late.history = { ...fine, blocked: [NIGHTLY] };
    return object;
  };
  await assert.rejects(late.publish(first), /nightly-withdrawn/u);
  assert.deepEqual(await late.shown(), both('1.1.2'));
});

test('the rule on main stops publishing, and withdrawing still works', async () => {
  for (const [rule, reason] of [
    [{ enabled: true, stop: true, blocked: [] }, /stopped/u],
    [{ enabled: false, stop: false, blocked: [] }, /stopped/u],
    [{ stop: false, blocked: [] }, /stopped/u],
    [{}, /stopped/u],
    [{ enabled: true, stop: false }, /stopped/u],
    [new Error('unreadable'), /unavailable/u],
    [{ enabled: true, stop: false, blocked: [NIGHTLY] }, /nightly-blocked/u],
  ]) {
    const world = await setup();
    await world.record(first);
    world.rule = rule;
    await assert.rejects(world.askFor(first), reason);
    await assert.rejects(world.publish(first), reason);
    // Not even a file is taken then.
    await assert.rejects(
      world.call('start', 'POST', '/files/1.1.3/zip', {
        ...json(first.made.zip),
        headers: { 'x-signing-run': '10', 'x-clock': 'true' },
      }),
      reason
    );
    world.rule = { enabled: true, stop: false, blocked: [] };
    await world.publish(first);
    world.rule = rule;
    assert.equal((await world.withdraw('1.1.3')).shown, '1.1.2');
    assert.deepEqual(await world.shown(), both('1.1.2'));
  }
  const late = await setup();
  await late.record(first);
  const { get } = late.bucket;
  late.bucket.get = async (key) => {
    const object = await get(key);
    if (key === DMG && object)
      late.rule = { enabled: true, stop: true, blocked: [] };
    return object;
  };
  await assert.rejects(late.publish(first), /stopped/u);
  assert.deepEqual(await late.shown(), both('1.1.2'));
});

test('a withdrawn release never comes back, and its number is used up', async () => {
  const world = await setup();
  await world.release(first);
  const order = [];
  const { put } = world.bucket;
  world.bucket.put = async (key, ...rest) => {
    if (key === LISTS.feed || key === LISTS.latest)
      order.push(world.publication().withdrawn.includes('1.1.3'));
    return put(key, ...rest);
  };
  assert.equal((await world.withdraw('1.1.3')).shown, '1.1.2');
  // It was on the list before an older release came back.
  assert.deepEqual(order, [true, true]);
  world.bucket.put = put;
  assert.deepEqual(await world.shown(), both('1.1.2'));
  assert.equal((await world.withdraw('1.1.3')).repeated, true);
  await assert.rejects(world.askFor(first), /withdrawn/u);
  await assert.rejects(world.publish(first), /withdrawn/u);
  // The next automatic run may sign the same number again.
  await world.record(first, { run: '12' });
  await assert.rejects(
    world.askFor(first, { signing_run: '12' }),
    /withdrawn/u
  );
  assert.equal((await world.state()).highest, 10_103);
  await world.release(second);
  assert.deepEqual(await world.shown(), both('1.1.4'));
  // 1.1.3 stays out, also as what comes back after 1.1.4.
  assert.equal((await world.withdraw('1.1.4')).shown, '1.1.2');
  await assert.rejects(world.withdraw('1.1.2'), /nothing-before/u);
  assert.deepEqual(await world.shown(), both('1.1.2'));
});

test('a number that was never offered can be blocked, and a lower one is refused', async () => {
  const world = await setup();
  assert.equal((await world.withdraw('1.1.3')).shown, '1.1.2');
  await world.record(first);
  await assert.rejects(world.askFor(first), /withdrawn/u);
  await world.release(signedRelease('1.1.5'));
  await world.record(second);
  await assert.rejects(world.askFor(second), /overtaken/u);
  // An older one that is withdrawn now changes nothing that people get.
  await world.release(signedRelease('1.1.6'));
  assert.equal((await world.withdraw('1.1.5')).shown, '1.1.6');
  assert.equal((await world.withdraw('1.1.6')).shown, '1.1.2');
});

test('an offer that broke off half done goes on, or back', async () => {
  for (const [stuck, then] of [
    [LISTS.feed, 'on'],
    [LISTS.latest, 'on'],
    [LISTS.feed, 'back'],
    [LISTS.latest, 'back'],
  ]) {
    const world = await setup();
    await world.record(first);
    const { put } = world.bucket;
    world.bucket.put = async (key, ...rest) => {
      if (key === stuck) throw new Error('the line is down');
      return put(key, ...rest);
    };
    await assert.rejects(world.publish(first), /unavailable/u);
    assert.equal((await world.state()).isDone, false);
    if (stuck === LISTS.latest)
      assert.deepEqual(await world.shown(), ['1.1.3', '1.1.2']);
    // No other release comes in between.
    await world.record(second);
    await assert.rejects(world.askFor(second), /unfinished/u);
    world.bucket.put = put;
    if (then === 'on') {
      world.run = '21';
      const { done } = await world.publish(first);
      assert.match(done.at(-1), /^already offered 1\.1\.3/u);
      assert.deepEqual(await world.shown(), both('1.1.3'));
    } else {
      assert.equal((await world.withdraw('1.1.3')).shown, '1.1.2');
      assert.deepEqual(await world.shown(), both('1.1.2'));
    }
    assert.equal((await world.state()).isDone, true);
  }
});

test('a list that somebody else wrote during an offer stays', async () => {
  const world = await setup();
  await world.record(first);
  const { put } = world.bucket;
  world.bucket.put = async (key, ...rest) => {
    if (key === LISTS.latest) throw new Error('the line is down');
    return put(key, ...rest);
  };
  await assert.rejects(world.publish(first), /unavailable/u);
  world.bucket.put = put;
  const other = Buffer.from(liveLists('1.1.9').latest);
  world.store(LISTS.latest, other);
  await assert.rejects(world.publish(first), /other-lists/u);
  // The withdrawal says so too, after the list that it knows has gone back.
  await assert.rejects(world.withdraw('1.1.3'), /other-lists/u);
  assert.equal((await world.shown())[0], '1.1.2');
  assert.ok(world.objects.get(LISTS.latest).bytes.equals(other));
});

test('a withdrawal that broke off is ended by the next one', async () => {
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
    assert.equal((await world.withdraw('1.1.3')).repeated, true);
    assert.deepEqual(await world.shown(), both('1.1.2'));
  }
});

test('a withdrawal wins against an offer at every moment', async () => {
  // Right after the offer has read a list, and right before it writes one.
  for (const key of [LISTS.feed, LISTS.latest])
    for (const moment of ['get', 'head', 'put']) {
      const world = await setup();
      await world.record(first);
      const { [moment]: original } = world.bucket;
      const hasBegun = () => world.publication().seen.length > 1;
      world.bucket[moment] = async (name, ...rest) => {
        const isNow = hasBegun() && name === (moment === 'head' ? STATE : key);
        if (!isNow) return original(name, ...rest);
        world.bucket[moment] = original;
        if (moment !== 'get') {
          await world.withdraw('1.1.3');
          return original(name, ...rest);
        }
        const object = await original(name, ...rest);
        await world.withdraw('1.1.3');
        return object;
      };
      await assert.rejects(world.publish(first), /withdrawn/u);
      assert.deepEqual(await world.shown(), both('1.1.2'), `${key} ${moment}`);
      assert.equal((await world.state()).isDone, true);
    }
});

test('two runs at once end in one offer', async () => {
  const world = await setup();
  await world.record(first);
  const results = await Promise.allSettled([
    world.publish(first),
    world.publish(first),
  ]);
  assert.ok(results.some(({ status }) => status === 'fulfilled'));
  assert.deepEqual(await world.shown(), both('1.1.3'));
  assert.equal((await world.state()).offers.length, 2);
  assert.equal(world.writes.filter((key) => key === ZIP).length, 1);
});

test('a lost answer and a repeated run change nothing more', async () => {
  const world = await setup();
  await world.record(first);
  const { send } = world;
  const lost = new Set(['/zip', '/zip/1', '/complete', '/offer/1.1.3']);
  world.send = async (url, options) => {
    const answer = await send(url, options);
    const found = [...lost].find((end) => new URL(url).pathname.endsWith(end));
    if (found && lost.delete(found)) throw new Error('no answer');
    return answer;
  };
  await world.publish(first);
  assert.equal(lost.size, 0);
  const { length } = world.writes;
  const { done } = await world.publish(first);
  assert.deepEqual(done.slice(0, 2), ['unchanged zip', 'unchanged dmg']);
  assert.equal(world.writes.length, length);
  assert.equal((await world.state()).offers.length, 2);
  // Another signature of the same number is no repetition.
  await world.record(first, { run: '12' });
  await assert.rejects(
    world.askFor(first, { signing_run: '12' }),
    /other-run/u
  );
});

test('a stored file or a list that somebody else has written stays', async () => {
  const world = await setup();
  await world.record(first);
  const other = Buffer.alloc(first.made.zip.size, 'x');
  world.store(ZIP, other, { sha256: sha256(other) });
  await assert.rejects(world.publish(first), /other-file/u);
  world.store(ZIP, other, { sha256: first.made.zip.sha256 });
  await assert.rejects(world.publish(first), /offer: files/u);
  assert.ok(world.objects.get(ZIP).bytes.equals(other));

  const list = await setup();
  await list.record(first);
  const theirs = Buffer.from(liveLists('1.1.9').latest);
  list.store(LISTS.latest, theirs);
  await assert.rejects(list.askFor(first), /other-lists/u);
  await assert.rejects(list.publish(first), /other-lists/u);
  assert.ok(list.objects.get(LISTS.latest).bytes.equals(theirs));

  const old = await setup();
  await old.record(first);
  old.store('current/releases.json', Buffer.from('{}'));
  await assert.rejects(old.askFor(first), /old-list/u);
});

test('the state starts once from the one release that both lists name', async () => {
  const world = await setup({ imported: false });
  await world.record(first);
  await assert.rejects(world.askFor(first), /import-first/u);
  await assert.rejects(world.withdraw('1.1.3'), /import-first/u);
  const context = { bucket: world.bucket, run: 'by-hand', now: () => NOW };
  const start = (withdrawn = []) => importOnce(context, { withdrawn });
  const { feed } = liveLists('1.1.1');
  world.store(LISTS.feed, Buffer.from(feed));
  await assert.rejects(start(), /no clear release/u);
  world.store(LISTS.feed, Buffer.from(liveLists().feed));
  await assert.rejects(start(['main']), /import/u);
  await start(['1.1.4']);
  await assert.rejects(start(), /imported-before/u);
  // A number that was withdrawn before counts as used.
  await assert.rejects(world.askFor(first), /overtaken/u);
});

test('each run reaches its own steps, and the old and private numbers are closed', async () => {
  const world = await setup();
  await world.record(first);
  const { length } = world.writes;
  const headers = { 'x-signing-run': '10', 'x-clock': 'true' };
  const refused = async (wanted, method, path, body = {}, more = headers) => {
    const answer = await world.ask(
      method,
      path,
      method === 'GET' ? undefined : body,
      more
    );
    assert.equal(answer.status, wanted, `${method} ${path}`);
  };
  const steps = {
    record: ['/record/1.1.3'],
    publish: [
      '/files/1.1.3/zip',
      '/ask/1.1.3',
      '/offer/1.1.3',
      '/confirm/1.1.3',
    ],
    withdraw: ['/withdraw/1.1.3', '/stop'],
  };
  for (const [owner, paths] of Object.entries(steps))
    for (const action of Object.keys(steps).filter((one) => one !== owner)) {
      world.action = action;
      for (const path of paths) await refused(403, 'POST', path);
    }
  world.action = 'publish';
  for (const version of [
    '1.0.3',
    '1.1.0',
    '1.1.1',
    '1.1.99',
    '1.1.100',
    '1.2.0',
  ])
    await refused(403, 'POST', `/files/${version}/zip`, first.made.zip);
  for (const [method, path] of [
    ['DELETE', '/files/1.1.3/zip'],
    ['GET', '/files/1.1.3/zip'],
    ['GET', '/state?list=1'],
    ['PUT', `/${LISTS.feed}`],
    ['POST', '/files/1.1.3/library-source.tar.gz'],
  ])
    await refused(403, method, path);
  await refused(400, 'POST', '/files/1.1.3/zip', {
    ...first.made.zip,
    key: STATE,
  });
  await refused(400, 'POST', '/files/1.1.3/zip', first.made.zip, {});
  await refused(400, 'POST', '/ask/1.1.3', { signing_run: '10' });
  await refused(400, 'POST', '/ask/1.1.3', {
    signing_run: '../x',
    clock: true,
  });
  await refused(401, 'GET', '/state', undefined, { authorization: 'Bearer x' });
  assert.equal(world.writes.length, length);
  assert.ok(!/Bearer|example\.workers|upload-/u.test(world.logs.join()));
});

test('the Nightly has to be the same commit', async () => {
  const world = await setup();
  await world.record(signedRelease('1.1.3', { source: 'b'.repeat(40) }));
  await assert.rejects(world.askFor(first), /nightly-other/u);
});
