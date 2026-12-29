import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cutoff, deadline } from './deadline.mjs';
import { publicBytes } from './state.mjs';

test('late PUT headers survive for the journal but the next read and success stop', async () => {
  let now = 0;
  const gate = deadline(
    2000000,
    () => now,
    async (url, options) => {
      assert.ok(options.signal);
      now = 2000000;
      return new Response(null, { headers: { etag: 'saved' } });
    }
  );
  const call = gate.guard(
    (method) => gate.request('test', { method }),
    'publish'
  );
  const response = await call('PUT', 'native/releases.json');
  assert.equal(response.headers.get('etag'), 'saved');
  await assert.rejects(call('GET', 'native/releases.json'));
  assert.throws(() => gate.active());
});
test('a lost write is read once and never adopted', async () => {
  const gate = deadline(2000000, () => 0);
  const operations = [];
  const bytes = Buffer.from('fixture');
  const call = gate.guard((method) => {
    operations.push(method);
    if (method === 'PUT') throw Error('connection lost');
    return new Response(bytes);
  }, 'publish');
  await assert.rejects(
    call('PUT', 'native/releases.json', {}, bytes),
    /ownership unknown/u
  );
  assert.deepEqual(operations, ['PUT', 'GET']);
});
test('no pointer write starts without remaining verification time', async () => {
  const gate = deadline(50000, () => 0);
  await assert.rejects(
    gate.guard(assert.fail, 'publish')('PUT', 'native/releases.json'),
    /window closed/u
  );
});
test('the final GET is bounded through the body and late completion cannot pass', async () => {
  let now = 0;
  const gate = deadline(
    1000,
    () => now,
    async (url, { signal }) => {
      assert.ok(signal);
      return {
        status: 200,
        body: (async function* () {
          yield Buffer.from('sample');
          now = 1000;
        })(),
      };
    }
  );
  await assert.rejects(async () => {
    await publicBytes('latest.json', Buffer.from('sample'), gate.request);
    gate.active();
  }, /window closed/u);
  await assert.rejects(gate.request('late'), /window closed/u);
});

test('a long approval cannot extend the shared job clock or start a late pointer write', async () => {
  const start = Date.parse('2026-12-29T15:00:00Z');
  const seconds = String(start / 1000);
  const long = '2026-12-29T21:00:00Z';
  const end = cutoff(long, seconds);
  assert.equal(end, start + 50 * 60000);
  assert.equal(cutoff('2026-12-29T15:05:00Z', seconds), start + 5 * 60000);
  assert.throws(() => cutoff(long, undefined));
  let now = start;
  let writes = 0;
  const call = deadline(end, () => now).guard(() => {
    writes++;
    return new Response(null, { headers: { etag: 'saved' } });
  }, 'publish');
  for (const key of ['native/releases.json', 'current/latest.json']) {
    now = start + 60000;
    await call('PUT', key);
    for (const minute of [49, 59]) {
      now = start + minute * 60000;
      await assert.rejects(call('PUT', key), /window closed/u);
    }
  }
  assert.equal(writes, 2);
});
