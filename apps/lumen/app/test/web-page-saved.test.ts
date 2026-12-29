import { afterAll, afterEach, expect, mock, test } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as real from '../src/data/url-source';
import { memoryKeychain, temporaryHome } from './helpers';

const kept = { ...real };
let port = 0;
const get: typeof kept.download = (url, limit, signal, large) =>
  kept.download(new URL(`http://quay.example:${port}${url.pathname}`), limit, signal, large, async () => ({ address: '127.0.0.1', family: 4 }));
mock.module('../src/data/url-source', () => ({ ...kept, fetchPublicDocument: (url: string, signal?: AbortSignal) => kept.fetchPublicDocument(url, signal, get) }));
afterAll(() => mock.module('../src/data/url-source', () => kept));
const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

test('a page that is too long is refused and nothing of it is saved, and a shorter one is saved whole', async () => {
  const [{ openApp }, { dispatch }] = await Promise.all([import('../src/app'), import('../src/server/router')]);
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => {
    const pages: Record<string, number> = { '/long': 2 * 1024 * 1024 + 1, '/short': 40 };
    const length = pages[new URL(request.url).pathname];
    return length ? new Response('q'.repeat(length), { headers: { 'content-type': 'text/plain' } }) : new Response('', { status: 404 });
  } });
  port = server.port!;
  const { home, cleanup: remove } = temporaryHome();
  const folder = join(home, 'raw');
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  cleanup.push(remove, app.close, () => void server.stop(true));
  const call = (path: string, body: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const add = (page: string) => call('/api/data/raw', { collectionId: 'default-notes', source: 'url', prepare: true, value: `http://quay.example${page}` });
  const capture = (page: string) => call('/api/mind/capture', { text: `http://quay.example${page}`, as: 'link', heard: app.store.erasures });
  const count = (table: string) => (app.db.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  const saved = () => ({ records: count('records'), raw: count('raw_inputs'), files: existsSync(folder) ? readdirSync(folder).length : 0 });
  const before = saved();
  await expect(add('/long')).rejects.toMatchObject({ code: 'data_url_large' });
  await expect(capture('/long')).rejects.toMatchObject({ code: 'data_url_large' });
  await Bun.sleep(50);
  expect(saved()).toEqual(before);
  await add('/short');
  await capture('/short');
  const after = saved();
  expect(after.raw).toBeGreaterThan(before.raw);
  expect(after.records).toBeGreaterThan(before.records);
}, 30_000);

test('a short plain page arrives byte for byte through the same reader', async () => {
  const body = 'An independent short page.';
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch: (request) => new URL(request.url).pathname === '/control'
      ? new Response(body, { headers: { 'content-type': 'text/plain' } })
      : new Response('', { status: 404 }),
  });
  cleanup.push(() => void server.stop(true));
  const read: typeof kept.download = (url, limit, signal, large) =>
    kept.download(new URL(`http://quay.example:${server.port}${url.pathname}`), limit, signal, large, async () => ({ address: '127.0.0.1', family: 4 }));
  const page = await kept.fetchPublicDocument('http://quay.example/control', undefined, read);
  expect(page.bytes.toString()).toBe(body);
});
