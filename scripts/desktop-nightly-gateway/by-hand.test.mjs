import assert from 'node:assert/strict';
import test from 'node:test';
import { publishByHand, switchByHand } from './by-hand.mjs';
import {
  DAY,
  inFolder,
  MORNING,
  setup,
  signedBuild,
  source,
} from './gateway.fixture.mjs';
import { handBucket } from './hand-bucket.mjs';
import { confirm, withdraw } from './publication.mjs';

const first = signedBuild('27020201');
const next = signedBuild('27020301');
const third = signedBuild('27020401');

/** The S3 side of the same bucket in memory, as far as by-hand.mjs uses it. */
function s3(world) {
  return async (method, key, headers = {}, body) => {
    if (method === 'PUT') {
      const made = await world.bucket.put(key, body, {
        onlyIf: new Headers(headers),
        customMetadata: headers['x-amz-meta-sha256'] && {
          sha256: headers['x-amz-meta-sha256'],
        },
      });
      return new Response(null, { status: made ? 200 : 412 });
    }
    const object = world.objects.get(key);
    if (!object) return new Response(null, { status: 404 });
    const sum = object.customMetadata?.sha256;
    return new Response(method === 'HEAD' ? null : object.bytes, {
      headers: {
        etag: object.httpEtag,
        'content-length': String(object.size),
        ...(sum && { 'x-amz-meta-sha256': sum }),
      },
    });
  };
}

const byHand = (world, build, { stop = false, read, commit = source } = {}) =>
  inFolder(build.files, (folder) =>
    publishByHand(
      {
        bucket: handBucket(s3(world)),
        stopped: async () => stop,
        now: () => world.now,
        read: read ?? (async () => build.made),
      },
      folder,
      build.version,
      commit
    )
  );

test('the gateway and a person take turns on one history', async () => {
  const world = await setup();
  await world.release(first);
  world.now += DAY;
  assert.match((await byHand(world, next)).at(-1), /^offered 1\.1\.27020301/u);
  assert.equal((await world.state()).latest.version, next.version);
  await confirm({ bucket: handBucket(s3(world)) }, next.version);
  world.now += DAY;
  await world.release(third);
  const { releases } = world.publication().history;
  assert.deepEqual(
    releases.map(({ version }) => version),
    [third, next, first].map(({ version }) => version)
  );
  await withdraw(handBucket(s3(world)), third.version);
  assert.equal((await world.state()).latest, null);
  await assert.rejects(world.publish(third), /withdrawn/u);
});

test('two writers at once leave one offer', async () => {
  const world = await setup();
  await world.record(first);
  const results = await Promise.allSettled([
    world.publish(first),
    byHand(world, first),
  ]);
  assert.ok(results.some(({ status }) => status === 'fulfilled'));
  assert.equal(world.publication().history.releases.length, 1);

  const late = await setup();
  await late.record(first);
  const call = s3(late);
  let isDone = false;
  const bucket = handBucket(async (method, key, ...rest) => {
    // The gateway is faster, right before the one write that counts.
    if (!isDone && method === 'PUT' && key.startsWith('current/')) {
      isDone = true;
      await late.publish(first);
    }
    return call(method, key, ...rest);
  });
  await assert.rejects(
    inFolder(first.files, (folder) =>
      publishByHand(
        { bucket, stopped: async () => false, now: () => MORNING },
        folder,
        first.version,
        source
      )
    ),
    /changed-meanwhile/u
  );
  assert.equal(late.publication().history.releases.length, 1);
});

test('by hand the signed files, the commit and the switch count as well', async () => {
  const world = await setup();
  await assert.rejects(byHand(world, first, { stop: true }), /stopped/u);
  await assert.rejects(
    byHand(world, first, {
      read: async () => Promise.reject(new Error('no signature')),
    }),
    /no signature/u
  );
  assert.deepEqual(world.fixed(), []);
  await world.record(first);
  await assert.rejects(
    byHand(world, first, { commit: 'b'.repeat(40) }),
    /Another commit/u
  );
  await assert.rejects(
    byHand(world, { ...first, files: next.files }),
    /not what was signed/u
  );
  assert.deepEqual(world.fixed(), []);
  await assert.rejects(
    handBucket(s3(world)).put('current/x', '{}', { httpMetadata: {} }),
    /no condition/u
  );
});

test('only a person may go on without GitHub, and never past a stop', async () => {
  const broken = async () => Promise.reject(new Error('unreadable'));
  await assert.rejects(switchByHand(false, broken)(), /unreadable/u);
  assert.equal(await switchByHand(true, broken)(), false);
  for (const isDown of [true, false])
    assert.equal(await switchByHand(isDown, async () => true)(), true);
});
