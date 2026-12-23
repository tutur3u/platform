// A deletion for good while a link's page is read. All invented.
import { afterAll, expect, mock, test } from 'bun:test';
import * as real from '../src/data/url-source';
const kept = { ...real };
let during = async () => {};
mock.module('../src/data/url-source', () => ({ ...kept, fetchPublicDocument: async (url: string) => { await during(); return { url, title: 'Page', mime: 'text/plain', bytes: new TextEncoder().encode('Words of the page.') }; } }));
afterAll(() => mock.module('../src/data/url-source', () => kept));

test('nothing is stored when something was deleted for good while the page was read, and it is stored otherwise', async () => {
  const { dispatch } = await import('../src/server/router');
  const { talk } = await import('./talk');
  const cleanup: (() => void)[] = [];
  try {
    const at = talk(cleanup);
    const { store, db, routes } = at.app;
    const [one] = store.createRecords('default-notes', [{ title: 'Invented one' }], 'user');
    const save = (heard: string) => dispatch(routes, new Request('http://localhost/api/mind/capture', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'https://example.com/invented', as: 'link', heard }) }));
    const count = () => (db.query('SELECT count(*) AS n FROM records').get() as { n: number }).n;
    const before = count();
    during = async () => { await at.erase(one!.id); };
    await expect(save(store.erasures)).rejects.toThrow('quote_erased');
    expect(count()).toBe(before - 1);
    during = async () => {};
    expect(await save(store.erasures)).toMatchObject({ kind: 'link' });
    expect(count()).toBe(before);
  } finally { while (cleanup.length) cleanup.pop()!(); }
});
