import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { pictureReader } from '../src/data/picture-words';
import type { ImportResult } from '../src/mind/import-result';
import type { DataQuestion } from '../src/questions/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const data = temporaryHome();
const files = temporaryHome();
const root = realpathSync(files.home);
let app: ReturnType<typeof openApp>;
const call = <T,>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const result = async () => (await call<{ result: ImportResult | null }>('GET', '/api/mind/import')).result;
const put = (path: string, text: string) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text); };
const scan = () => app.mind.sources.scan(new AbortController().signal, () => {});

beforeAll(() => {
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  put('Factory/a.md', 'The press runs at night.');
  put('Factory/b.md', 'The press is oiled on Fridays.');
  put('Factory/one.png', 'x');
  put('Factory/two.jpg', 'x');
  put('Factory/talk.mp3', 'x');
  put('Factory/broken.docx', 'no');
  put('Harbour/d.md', 'Boats leave at six.');
});
afterAll(() => { app.close(); data.cleanup(); files.cleanup(); });

test('nothing is said before an import and until all of it was looked through', async () => {
  expect(await result()).toBeNull();
  await call('POST', '/api/mind/sources', { paths: [join(root, 'Factory')], pictures: true });
  expect(await result()).toBeNull();
});

test('the card says what was added, and what was not read by what a person can do about it', async () => {
  await scan();
  const found = (await result())!;
  expect(found).toMatchObject({ sources: [{ name: 'Factory' }], byHand: 0, read: 2, records: [{ n: 2 }], cut: [], questions: [] });
  // Where pictures are read, these two are damaged ones.
  expect(found.notRead).toEqual([
    ...(pictureReader() ? [{ reason: 'data_file_invalid', n: 3, again: 3 }]
      : [{ reason: 'data_media_needs_setup', what: 'image' as const, n: 2, again: 2 }, { reason: 'data_file_invalid', n: 1, again: 1 }]),
    { reason: 'data_media_needs_setup', what: 'media', n: 1, again: 1 },
  ]);
});

test('connections and questions are those of these records', async () => {
  const [a, b] = (app.store.db.query('SELECT record_id AS id FROM mind_files WHERE record_id IS NOT NULL ORDER BY path').all() as { id: string }[]).map(({ id }) => id);
  const other = app.store.createRecords('default-notes', [{ title: 'Alone' }, { title: 'Also alone' }], 'user').map(({ id }) => id);
  const before = (await result())!.linked;
  const link = (source: string, target: string) => app.store.db.query('INSERT INTO record_relationships (id, source_id, target_id, origin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(crypto.randomUUID(), source, target, 'user', Date.now(), Date.now());
  link(a!, b!);
  link(other[0]!, other[1]!);
  expect((await result())!.linked).toBe(before + 1);
  let asked: ReadonlySet<string> = new Set();
  const questions: DataQuestion[] = Array.from({ length: 7 }, (_, n) => ({ id: String(n), text: `When does press ${n} run?`, from: [a!], files: true, names: ['Press'] }));
  Object.assign(app.mind.questions, { about: (records: ReadonlySet<string>) => { asked = records; return questions; } });
  expect((await result())!.questions).toHaveLength(5);
  expect([...asked].sort()).toEqual([a!, b!].sort());
  Object.assign(app.mind.questions, { about: () => [] });
});

test('several files added by hand are an import too, one is not, and a closed card comes back only with the next import', async () => {
  await call('POST', '/api/mind/import/close');
  expect(await result()).toBeNull();
  await Bun.sleep(2);
  await app.mind.sources.file('first.md', Buffer.from('Ropes are kept in the shed.'));
  expect(await result()).toBeNull();
  await app.mind.sources.file('second.md', Buffer.from('The shed has two keys.'));
  expect(await result()).toMatchObject({ sources: [], byHand: 2, read: 2, notRead: [] });
  await call('POST', '/api/mind/import/close');
  await Bun.sleep(2);
  await call('POST', '/api/mind/sources', { paths: [join(root, 'Harbour')] });
  await scan();
  expect(await result()).toMatchObject({ sources: [{ name: 'Harbour' }], byHand: 0, read: 1, notRead: [] });
});
