import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LedgerStore } from './activity-ledger.ts';
import { conditionalReads } from './github-conditional.ts';

const URL_MAIN = 'https://api.github.com/repos/tutur3u/platform/commits/main';

function memoryStore() {
  const data = new Map<string, unknown>();
  const store: LedgerStore = {
    get: <T>(key: string) => data.get(key) as T | undefined,
    put: (key, value) => void data.set(key, value),
    delete: (key) => data.delete(key),
    list: <T>({ prefix }: { prefix: string }) =>
      [...data.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => [key, value as T]),
  };
  return { data, store };
}

const reply = (body: string) =>
  new Response(body, { status: 200, headers: { etag: '"a"' } });

test('a body over the byte limit is replayed but not stored', async () => {
  const { data, store } = memoryStore();
  const reads = conditionalReads({ store, commit: (w) => (w(), true) });
  // Two-byte characters: 300_000 characters is 600_000 bytes.
  const body = 'ế'.repeat(300_000);
  const out = await reads.settle(URL_MAIN, reply(body));
  assert.equal((await out.text()).length, 300_000);
  assert.equal(data.size, 0);
});

test('a failed cache write does not fail the read', async () => {
  const { store } = memoryStore();
  const reads = conditionalReads({
    store,
    commit: () => {
      throw new Error('value too large');
    },
  });
  const out = await reads.settle(URL_MAIN, reply('{"ok":true}'));
  assert.equal(await out.text(), '{"ok":true}');
});

test('a 304 replays the stored body and sends If-None-Match', async () => {
  const { store } = memoryStore();
  const reads = conditionalReads({ store, commit: (w) => (w(), true) });
  await reads.settle(URL_MAIN, reply('{"n":1}'));
  assert.deepEqual(reads.headers(URL_MAIN), { 'if-none-match': '"a"' });
  const out = await reads.settle(
    URL_MAIN,
    new Response(null, { status: 304, headers: { etag: '"a"' } })
  );
  assert.equal(out.status, 200);
  assert.equal(await out.text(), '{"n":1}');
});

test('a write the commit refuses is not an error', async () => {
  const { data, store } = memoryStore();
  const reads = conditionalReads({ store, commit: () => false });
  const out = await reads.settle(URL_MAIN, reply('{}'));
  assert.equal(await out.text(), '{}');
  assert.equal(data.size, 0);
});
