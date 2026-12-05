import assert from 'node:assert/strict';
import test from 'node:test';
import { historyReader } from './wave1-native-history-reads.mjs';
import {
  githubRestFloor,
  maxSecondaryBackoffMs,
} from './wave1-native-history-transport.mjs';

const firstUrl = 'https://api.github.com/repos/fixture/repo/actions/runs/1';
const nextUrl = 'https://api.github.com/repos/fixture/repo/actions/runs/2';

function fixture(t, responses) {
  const calls = [];
  const delays = [];
  const reader = historyReader({
    env: { GITHUB_TOKEN: 'fixture' },
    fetcher: async (url) => {
      calls.push(url);
      const response = responses.shift();
      assert.ok(
        response,
        'no further GitHub request is authorized by the fixture'
      );
      return response;
    },
    sleep: async (ms) => {
      const wait = Promise.withResolvers();
      delays.push({ ms, finish: wait.resolve });
      return wait.promise;
    },
  });
  t.after(reader.close);
  return { ...reader, calls, delays };
}

async function untilDelayed(delays) {
  for (let i = 0; i < 100 && !delays.length; i += 1)
    await new Promise((resolve) => setImmediate(resolve));
  assert.equal(delays.length, 1);
}

test('Retry-After is shared by secondary limiting and unrelated queued reads', async (t) => {
  const f = fixture(t, [
    Response.json({}, { status: 403, headers: { 'Retry-After': '9' } }),
    Response.json({ ok: true }),
    Response.json({ ok: true }),
  ]);
  const first = f.read(firstUrl);
  await untilDelayed(f.delays);
  const next = f.read(nextUrl);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(f.calls, [firstUrl]);
  assert.equal(f.delays[0].ms, 9_000);
  f.delays[0].finish();
  assert.deepEqual(await Promise.all([first, next]), [
    { ok: true },
    { ok: true },
  ]);
  assert.equal(f.calls.length, 3);
});

test('a secondary 403 with no Retry-After waits 60 seconds and bounds a repeat', async (t) => {
  const limited = () =>
    Response.json(
      { message: 'You have exceeded a secondary rate limit.' },
      { status: 403, headers: { 'x-ratelimit-remaining': '999' } }
    );
  const f = fixture(t, [limited(), limited()]);
  const pending = f.read(firstUrl);
  const rejected = assert.rejects(pending, {
    name: 'PublicationHistoryBudgetError',
    kind: 'github-secondary-rate-limit',
    limit: maxSecondaryBackoffMs,
  });
  await untilDelayed(f.delays);
  assert.equal(f.delays[0].ms, 60_000);
  f.delays[0].finish();
  await rejected;
  assert.deepEqual(f.calls, [firstUrl, firstUrl]);
});

test('an excessive Retry-After sends no early retry', async (t) => {
  const f = fixture(t, [
    Response.json({}, { status: 429, headers: { 'Retry-After': '110' } }),
  ]);
  await assert.rejects(f.read(firstUrl), {
    name: 'PublicationHistoryBudgetError',
    kind: 'github-secondary-rate-limit',
  });
  assert.deepEqual(f.calls, [firstUrl]);
  assert.deepEqual(f.delays, []);
});

test('the REST floor is a named global stop, including successful responses', async (t) => {
  const f = fixture(t, [
    Response.json(
      { ok: true },
      {
        headers: { 'x-ratelimit-remaining': String(githubRestFloor) },
      }
    ),
    Response.json(
      { ok: true },
      {
        headers: { 'x-ratelimit-remaining': String(githubRestFloor - 1) },
      }
    ),
  ]);
  assert.deepEqual(await f.read(firstUrl), { ok: true });
  const refused = {
    name: 'PublicationHistoryBudgetError',
    kind: 'github-rest-remaining',
    limit: githubRestFloor,
  };
  await assert.rejects(f.read(firstUrl), refused);
  await assert.rejects(f.read(nextUrl), { ...refused, readUrl: firstUrl });
  assert.deepEqual(f.calls, [firstUrl, firstUrl]);
  assert.deepEqual(f.delays, []);
});

test('an ordinary forbidden response does not enter secondary-rate backoff', async (t) => {
  const f = fixture(t, [
    Response.json({ message: 'Requires permission' }, { status: 403 }),
  ]);
  await assert.rejects(
    f.read(firstUrl),
    /Required control-plane observation failed \(403\)/u
  );
  assert.deepEqual(f.calls, [firstUrl]);
  assert.deepEqual(f.delays, []);
});
