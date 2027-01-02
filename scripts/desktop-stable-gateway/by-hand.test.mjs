import assert from 'node:assert/strict';
import test from 'node:test';
import { handBucket } from '../desktop-nightly-gateway/hand-bucket.mjs';
import { shownBy, withReceipt } from './by-hand.mjs';
import { OTHER, setup, signedRelease } from './gateway.fixture.mjs';
import { LISTS, stateOf, withdraw } from './publication.mjs';

const first = signedRelease('1.1.3');
const second = signedRelease('1.1.4', OTHER);

/** The S3 side of the same bucket in memory, as far as by-hand.mjs uses it. */
function s3(world) {
  return async (method, key, headers = {}, body) => {
    if (method === 'PUT') {
      const made = await world.bucket.put(key, body, {
        onlyIf: new Headers(headers),
      });
      return new Response(null, { status: made ? 200 : 412 });
    }
    const object = world.objects.get(key);
    if (!object) return new Response(null, { status: 404 });
    return new Response(method === 'HEAD' ? null : object.bytes, {
      headers: {
        etag: object.httpEtag,
        'content-length': String(object.size),
      },
    });
  };
}

test('by hand a release goes back for good, without the gateway', async () => {
  const world = await setup();
  await world.release(first);
  const bucket = handBucket(s3(world));
  assert.equal((await withdraw(bucket, '1.1.3')).shown, '1.1.2');
  assert.equal(await shownBy(bucket), '1.1.2');
  assert.deepEqual(await world.shown(), ['1.1.2', '1.1.2']);
  await assert.rejects(world.askFor(first), /withdrawn/u);
  // The gateway goes on from there.
  await world.release(second);
  assert.deepEqual(await world.shown(), ['1.1.4', '1.1.4']);
});

test('the kept copy of a receipt stands in for a lost one', async () => {
  const world = await setup();
  await world.release(first);
  const { receipt: copy } = await world.release(second);
  const bucket = handBucket(s3(world));
  const state = await stateOf(bucket);
  world.objects.delete(state.offers[1].receipt);
  const back = (kept) => withdraw(withReceipt(bucket, kept, state), '1.1.4');
  await assert.rejects(withdraw(bucket, '1.1.4'), /receipt-missing/u);
  assert.throws(() =>
    withReceipt(bucket, { ...copy, version: '1.1.9' }, state)
  );
  const other = { ...copy.before, latest: copy.after.latest };
  assert.throws(
    () => withReceipt(bucket, { ...copy, before: other }, state),
    /Another release/u
  );
  assert.equal((await back(copy)).shown, '1.1.3');
  assert.deepEqual(await world.shown(), ['1.1.3', '1.1.3']);
});

test('a person and the gateway at once: the withdrawal stays', async () => {
  const world = await setup();
  await world.record(first);
  const bucket = handBucket(s3(world));
  const { put } = world.bucket;
  world.bucket.put = async (key, ...rest) => {
    if (key === LISTS.latest) {
      world.bucket.put = put;
      await withdraw(bucket, '1.1.3');
    }
    return put(key, ...rest);
  };
  await assert.rejects(world.publish(first), /withdrawn/u);
  assert.deepEqual(await world.shown(), ['1.1.2', '1.1.2']);
});
