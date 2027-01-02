import assert from 'node:assert/strict';
import test from 'node:test';
import { previousOffer } from '../desktop-nightly-release/previous-offer.mjs';
import { offersIn } from '../desktop-nightly-release/offers.mjs';
import { sha256 } from './bucket.fixture.mjs';
import {
  CURRENT,
  DAY,
  MORNING,
  setup,
  signedBuild,
  source,
} from './gateway.fixture.mjs';
import { callFor, json, sendParts } from './connect.mjs';
import { importOnce } from './publication.mjs';

const first = signedBuild('27020201');
const second = signedBuild('27020202');
const next = signedBuild('27020301');
const [ZIP, DMG] = ['zip', 'dmg'].map(
  (kind) => `fixed/${first.version}/Tuturuuu-Nightly-macos-arm64.${kind}`
);

test('people get exactly the signed files, and every list names them', async () => {
  const world = await setup();
  assert.deepEqual(await world.release(first), [
    'uploaded zip',
    'uploaded dmg',
    `offered ${first.version} 2027-02-02T03:00:00.000Z`,
  ]);
  const latest = await (await world.shown('latest.json')).json();
  assert.equal(latest.version, first.version);
  assert.equal(latest.commit, source);
  const feed = await (await world.shown('latest/releases.json')).json();
  const file = await world.shown(
    feed.releases[0].updateTo.url.split('/desktop/nightly/')[1]
  );
  const bytes = Buffer.from(await file.arrayBuffer());
  assert.ok(bytes.equals(first.files.zip));
  // The signing and the daily run read both of these.
  const history = await (await world.shown('history.json')).text();
  const [offered] = offersIn(history, world.now).releases;
  assert.deepEqual(offered.news, first.made.news);
  const before = await previousOffer(async (url) =>
    world.shown(String(url).split('/desktop/nightly/')[1])
  );
  assert.equal(before.sha256, first.made.zip.sha256);
  const receipt = world.objects.get(
    `publication-receipts/${first.version}.json`
  );
  const { evidence } = JSON.parse(receipt.bytes);
  assert.deepEqual(evidence, { signed: '10', published: '20' });
});

test('only a file of the signing run is taken', async () => {
  const world = await setup();
  await assert.rejects(world.publish(first), /start: not-signed/u);
  await world.record(first);
  const other = { ...first, files: { ...first.files, zip: second.files.zip } };
  await assert.rejects(world.publish(other), /start: other-than-signed/u);
  // The right sum is announced, and other bytes of the same size are sent.
  const call = callFor(world.call, { signing_run: '10', clock: false });
  const begin = () =>
    call('start', 'POST', `/files/${first.version}/zip`, json(first.made.zip));
  const send = async (read) => {
    const begun = await begin();
    const parts = await sendParts(
      call,
      `/files/${first.version}/zip`,
      begun,
      first.made.zip.size,
      read
    );
    return call(
      'complete',
      'POST',
      `/files/${first.version}/zip/complete`,
      json(parts)
    );
  };
  const wrong = Buffer.alloc(first.made.zip.size, 'x');
  await assert.rejects(
    send(async (at, length) => wrong.subarray(at, at + length)),
    /complete: checksum/u
  );
  assert.deepEqual(world.fixed(), []);
  await send(async (at, length) => first.files.zip.subarray(at, at + length));
  assert.deepEqual(world.fixed(), [ZIP]);
});

test('the record of a build is written once and by the signing run alone', async () => {
  const world = await setup();
  assert.equal((await world.record(first)).repeated, false);
  assert.equal((await world.record(first)).repeated, true);
  const again = signedBuild('27020201', { source: 'b'.repeat(40) });
  await assert.rejects(world.record(again), /signed-before/u);
  await assert.rejects(world.record(first, '11'), /signed-before/u);
  for (const change of [
    { app: 'com.tuturuuu.desktop' },
    { app: 'com.tuturuuu.desktop.canary' },
    { schema: 2 },
    { version: first.version },
    { build: 27020203 },
    { source: 'main' },
    { macos: '' },
    { zip: { ...first.made.zip, size: 300_000_001 } },
    { zip: { ...first.made.zip, sha256: 'none' } },
    { dmg: undefined },
    { news: null },
    { news: { ...first.made.news, version: second.version } },
    { news: { ...first.made.news, changes: [] } },
    { key: CURRENT },
  ]) {
    const { made } = signedBuild('27020202', change);
    const answer = await world.as('record', () =>
      world.ask('POST', `/record/${second.version}`, made)
    );
    assert.ok([400, 409].includes(answer.status), JSON.stringify(change));
  }
  assert.ok(!world.objects.has(`signed/${second.version}.json`));
  // No other run may write one, and the signing run may do nothing else.
  for (const action of ['publish', 'withdraw'])
    await assert.rejects(
      world.as(action, () =>
        world.call(
          'record',
          'POST',
          `/record/${second.version}`,
          json(second.made)
        )
      ),
      /record: action/u
    );
});

test('an offer belongs to the run that signed it', async () => {
  const world = await setup();
  await world.record(first);
  await assert.rejects(
    world.publish(first, { signing_run: '11' }),
    /start: other-run/u
  );
  await assert.rejects(
    world.askFor(first, { signing_run: '11' }),
    /other-run/u
  );
  assert.equal((await world.state()).latest, null);
  const { source: commit, zip, dmg } = first.made;
  assert.deepEqual(await world.askFor(first), {
    ...{ fine: first.version, repeated: false },
    ...{ source: commit, zip, dmg },
  });
  assert.equal(world.writes.filter((key) => key === CURRENT).length, 1);
});

test('a lost answer ends in one offer and the same files', async () => {
  for (const lost of [
    '/zip',
    '/zip/1',
    '/zip/complete',
    '/dmg/complete',
    '/offer/',
    '/confirm/',
  ]) {
    const world = await setup();
    const { send } = world;
    let isLost = false;
    world.send = async (url, options) => {
      const answer = await send(url, options);
      const path = new URL(url).pathname;
      if (!isLost && (path.endsWith(lost) || path.startsWith(lost))) {
        isLost = true;
        throw new Error('no answer');
      }
      return answer;
    };
    await world.release(first);
    assert.ok(isLost, lost);
    assert.deepEqual(world.fixed(), [DMG, ZIP].sort());
    assert.equal(world.publication().history.releases.length, 1);
    // The import, one offer and that it works.
    assert.equal(world.writes.filter((key) => key === CURRENT).length, 3, lost);
  }
});

test('a broken-off run leaves nothing to get, and the next one ends it', async () => {
  for (const stuck of ['/zip/2', '/zip/complete', '/dmg', '/offer/']) {
    const world = await setup();
    await world.record(first);
    const { send } = world;
    world.send = async (url, options) => {
      const path = new URL(url).pathname;
      if (path.endsWith(stuck) || path.startsWith(stuck))
        throw new Error('the line is down');
      return send(url, options);
    };
    await assert.rejects(world.publish(first), /no answer/u);
    assert.equal((await world.shown('latest.json')).status, 404, stuck);
    world.send = send;
    world.run = '21';
    await world.publish(first);
    assert.equal((await world.state()).latest.version, first.version);
  }
});

test('a repeated release changes nothing', async () => {
  const world = await setup();
  await world.release(first);
  const { length } = world.writes;
  world.now += 60_000;
  assert.deepEqual(await world.publish(first), [
    'unchanged zip',
    'unchanged dmg',
    `already offered ${first.version} 2027-02-02T03:00:00.000Z`,
  ]);
  assert.equal(world.writes.length, length);
});

test('two runs at once end in one offer', async () => {
  const world = await setup();
  await world.record(first);
  const results = await Promise.allSettled([
    world.publish(first),
    world.publish(first),
  ]);
  assert.ok(results.some(({ status }) => status === 'fulfilled'));
  assert.equal(world.publication().history.releases.length, 1);
  assert.equal(world.writes.filter((key) => key === ZIP).length, 1);

  // Two builds, and the second reads the offers before the first is written.
  const both = await setup();
  await both.record(first);
  await both.record(second);
  const { get } = both.bucket;
  let isRunning = false;
  both.bucket.get = async (key) => {
    const object = await get(key);
    if (!isRunning && key.startsWith(`fixed/${first.version}`)) {
      isRunning = true;
      await both.publish(second);
    }
    return object;
  };
  await assert.rejects(both.publish(first), /changed-meanwhile|overtaken/u);
  const { releases } = both.publication().history;
  assert.deepEqual(
    releases.map(({ version }) => version),
    [second.version]
  );
});

test('a day has one Nightly, and only a named commit may follow', async () => {
  const world = await setup();
  await world.release(first);
  await world.record(second);
  for (const clock of [true, false])
    await assert.rejects(world.askFor(second, { clock }), /already-today/u);
  await assert.rejects(
    world.askFor(second, { hotfix: source, clock: true }),
    /clock/u
  );
  for (const hotfix of ['', 'b'.repeat(40), source.slice(1)])
    await assert.rejects(world.askFor(second, { hotfix }), /hotfix/u);
  await assert.rejects(world.askFor(second, { clock: undefined }), /offer/u);
  await world.publish(second, { hotfix: source });
  // A lower number never comes back, not even as a hotfix.
  await assert.rejects(world.publish(first, { hotfix: source }), /overtaken/u);
  const low = signedBuild('27020199');
  world.now = MORNING;
  await world.record(low);
  await assert.rejects(world.askFor(low, { hotfix: source }), /overtaken/u);
});

test('a candidate may wait two days and not longer', async () => {
  const world = await setup();
  await world.record(first);
  world.now = MORNING + 2 * DAY;
  await world.askFor(first);
  world.now = MORNING + 3 * DAY;
  await assert.rejects(world.askFor(first), /day/u);
  await assert.rejects(world.publish(first), /day/u);
  const early = await setup();
  await assert.rejects(early.record(next), /day/u);
});

test('a file that stands there already is never replaced or offered', async () => {
  const world = await setup();
  await world.record(first);
  const other = Buffer.alloc(first.made.zip.size, 'x');
  world.store(ZIP, other, { sha256: sha256(other) });
  await assert.rejects(world.publish(first), /start: other-file/u);
  assert.ok(world.objects.get(ZIP).bytes.equals(other));
  // It says that it is the right one, and only its bytes tell.
  world.store(ZIP, other, { sha256: first.made.zip.sha256 });
  await assert.rejects(world.publish(first), /offer: files/u);
  world.objects.delete(DMG);
  world.store(ZIP, first.files.zip);
  const { version } = first;
  await assert.rejects(
    world.call(
      'offer',
      'POST',
      `/offer/${version}`,
      json({ signing_run: '10', clock: false })
    ),
    /offer: files/u
  );
  assert.equal((await world.state()).latest, null);
});

test('the stop switch ends publishing, and withdrawing still works', async () => {
  for (const stop of [true, new Error('unreadable')]) {
    const world = await setup();
    await world.release(first);
    world.now += DAY;
    await world.record(next);
    world.stop = stop;
    for (const [path, body] of [
      [`/files/${next.version}/zip`, next.made.zip],
      [`/ask/${next.version}`, { signing_run: '10', clock: false }],
      [`/offer/${next.version}`, { signing_run: '10', clock: false }],
    ]) {
      const answer = await world.ask('POST', path, body);
      assert.equal(answer.status, stop === true ? 423 : 503, path);
    }
    assert.equal((await world.withdraw(first.version)).repeated, false);
    assert.equal((await world.shown('latest.json')).status, 404);
  }
  // Set while the gateway reads the stored files.
  const late = await setup();
  await late.record(first);
  const { get } = late.bucket;
  late.bucket.get = async (key) => {
    const object = await get(key);
    if (key === DMG && late.objects.has(DMG)) late.stop = true;
    return object;
  };
  await assert.rejects(late.publish(first), /offer: stopped/u);
  assert.equal(late.publication().latest, null);
});

test('a withdrawn version never comes back', async () => {
  const world = await setup();
  await world.release(first);
  assert.equal((await world.withdraw(first.version)).repeated, false);
  assert.equal((await world.withdraw(first.version)).repeated, true);
  for (const path of ['latest.json', 'latest/releases.json'])
    assert.equal((await world.shown(path)).status, 404);
  await assert.rejects(world.publish(first), /withdrawn/u);
  await assert.rejects(world.askFor(first, { hotfix: source }), /withdrawn/u);
  // Blocked before anybody was offered it.
  await world.withdraw(second.version);
  await world.record(second);
  await assert.rejects(world.askFor(second), /withdrawn/u);
  // The repair of the same day.
  const third = signedBuild('27020203', { source: 'b'.repeat(40) });
  await world.release(third);
  const history = await (await world.shown('history.json')).json();
  assert.deepEqual(
    history.releases.map(({ withdrawn = false }) => withdrawn),
    [false, true]
  );
  assert.deepEqual(history.blocked, [second.version]);
  // The files stay for everybody who has the address already.
  assert.ok(world.objects.has(ZIP));
});

test('a withdrawal wins against an offer that runs beside it', async () => {
  const world = await setup();
  await world.record(first);
  const { get } = world.bucket;
  world.bucket.get = async (key) => {
    const object = await get(key);
    if (key === DMG && object) {
      world.bucket.get = get;
      await world.withdraw(first.version);
    }
    return object;
  };
  await assert.rejects(world.publish(first), /changed-meanwhile/u);
  assert.deepEqual(world.publication().history.blocked, [first.version]);
  assert.equal(world.publication().latest, null);
});

test('without the whole history nothing is offered or withdrawn', async () => {
  const world = await setup({ imported: false });
  await world.record(first);
  await assert.rejects(world.publish(first), /start: import-first/u);
  await assert.rejects(world.withdraw(first.version), /import-first/u);
  await assert.rejects(world.state(), /import-first/u);

  // What another way offers now is taken over, once and only as it is.
  const other = await setup();
  await other.release(first);
  const { latest, feed, history } = other.publication();
  const releases = history.releases.map(({ news: _, ...entry }) => entry);
  const before = { releases, blocked: [second.version] };
  const old = (name, value) =>
    world.store(`current/${name}.json`, Buffer.from(JSON.stringify(value)));
  old('latest', latest);
  await assert.rejects(importOnce(world.bucket, before), /half-published/u);
  old('releases', feed);
  await assert.rejects(
    importOnce(world.bucket, { releases: [], blocked: [] }),
    /other-lists/u
  );
  assert.ok(!world.objects.has(CURRENT));
  await importOnce(world.bucket, before);
  await assert.rejects(importOnce(world.bucket, before), /imported-before/u);
  assert.equal((await world.state()).latest.version, first.version);
  await assert.rejects(world.askFor(second), /not-signed/u);
});

test('a history that is not whole or too long offers nothing more', async () => {
  const world = await setup();
  await world.release(first);
  world.now += DAY;
  await world.record(next);
  const change = (edit) => {
    const state = world.publication();
    edit(state);
    world.store(CURRENT, Buffer.from(JSON.stringify(state)));
  };
  const good = world.objects.get(CURRENT).bytes;
  for (const edit of [
    (s) => delete s.history.complete,
    (s) => delete s.history.blocked,
    (s) => (s.history.releases[0].build = 1),
    (s) => (s.history.releases[0].news.changes = []),
  ]) {
    change(edit);
    const answer = await world.ask('POST', `/ask/${next.version}`, {
      signing_run: '10',
      clock: false,
    });
    assert.equal(answer.status, 503, String(edit));
    world.store(CURRENT, good);
  }
  change(({ history }) => {
    const [entry] = history.releases;
    for (let count = 1; count < 50; count++)
      history.releases.push({
        ...entry,
        build: 27010000 + 100 - count,
        version: `1.1.${27010000 + 100 - count}`,
        news: null,
      });
  });
  await assert.rejects(world.askFor(next), /history-full/u);
  await world.withdraw(first.version);
});

test('each run reaches its own steps and nothing else', async () => {
  const world = await setup();
  await world.record(first);
  const { length } = world.writes;
  const zip = `/files/${first.version}/zip`;
  const refused = async (wanted, ...request) => {
    const answer = await world.ask(...request);
    assert.equal(answer.status, wanted, request.slice(0, 2).join(' '));
  };
  const steps = {
    record: [`/record/${first.version}`],
    publish: [zip, `/ask/${first.version}`, `/offer/${first.version}`],
    withdraw: [`/withdraw/${first.version}`],
  };
  for (const [owner, paths] of Object.entries(steps))
    for (const action of Object.keys(steps).filter((one) => one !== owner)) {
      world.action = action;
      for (const path of paths) await refused(403, 'POST', path, {});
    }
  world.action = 'publish';
  for (const [method, path] of [
    ['DELETE', zip],
    ['GET', zip],
    ['GET', '/'],
    ['GET', '/state?list=1'],
    ['POST', '/files/1.1.27020200/zip'],
    ['POST', '/files/1.0.27020201/zip'],
    ['POST', '/files/1.1.3/zip'],
    ['POST', `/files/${first.version}/other`],
    ['POST', `${zip}/../../../current`],
    ['PUT', `/${CURRENT}`],
  ])
    await refused(403, method, path, method === 'GET' ? undefined : {});
  await refused(400, 'POST', zip, { ...first.made.zip, key: CURRENT });
  await refused(400, 'POST', `/offer/${first.version}`, { files: {} });
  await refused(401, 'GET', '/state', undefined, { authorization: 'Bearer x' });
  const { upload } = await (
    await world.ask('POST', zip, first.made.zip)
  ).json();
  const part = { 'x-upload': upload, 'x-part-sha256': sha256('no') };
  await refused(400, 'PUT', `${zip}/1`, Buffer.from('hello'), part);
  await refused(413, 'PUT', `${zip}/1`, Buffer.from('longer than 8'), part);
  await refused(400, 'POST', `${zip}/complete`, { upload, parts: [] });
  assert.equal(world.writes.length, length);
  assert.ok(!/Bearer|example\.workers|upload-/u.test(world.logs.join()));
});
