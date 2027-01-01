import assert from 'node:assert/strict';
import test from 'node:test';
import { githubClient } from './github.mjs';

/** A client whose pages come from `pages`, and the requests it sent. */
function createClient(pages, status = 200) {
  const requests = [];
  const client = githubClient({
    token: 'test',
    fetch: async (url) => {
      requests.push(url);
      const page = Number(new URL(url).searchParams.get('page'));
      return { status, json: async () => pages[page - 1] };
    },
  });
  return { requests, read: () => client.all('actions/runs?a=1', 'items') };
}
const items = (count) => Array.from({ length: count }, (_, id) => ({ id }));
const page = (count, total) => ({ total_count: total, items: items(count) });
const incomplete = { name: 'Stop', message: /incomplete list/u };
const unreadable = { name: 'Stop', message: /unreadable list/u };

test('a list is read to its end', async () => {
  const { read, requests } = createClient([page(100, 130), page(30, 130)]);
  assert.equal((await read()).length, 130);
  assert.equal(requests.length, 2);
  assert.deepEqual(await createClient([page(0, 0)]).read(), []);
});

test('a page that is shorter than the total says stops', async () => {
  for (const pages of [
    [page(30, 130)],
    [page(0, 1)],
    [page(100, 130), page(29, 130)],
    [page(100, 130), page(0, 130)],
  ])
    await assert.rejects(createClient(pages).read(), incomplete);
});

test('a list longer than GitHub returns stops', async () => {
  const pages = Array.from({ length: 11 }, () => page(100, 1100));
  const { read, requests } = createClient(pages);
  await assert.rejects(read(), incomplete);
  assert.equal(requests.length, 10);
});

test('an unusual answer stops', async () => {
  for (const body of [null, {}, { items: [] }, { total_count: 1 }, []])
    await assert.rejects(createClient([body]).read(), unreadable);
  for (const status of [204, 301, 403, 404, 500])
    await assert.rejects(createClient([page(0, 0)], status).read(), {
      name: 'Stop',
      message: new RegExp(`GitHub answered ${status}`, 'u'),
    });
});
