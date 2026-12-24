import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { RemovalPlan } from '../src/mind/import-removal';
import type { ImportReport } from '../src/mind/import-report';
import type { Source } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';
import { zip } from './office-files';

// Every step is saved by itself, which takes long on a busy disk.
setDefaultTimeout(30_000);

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
const open = () => openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
beforeEach(() => { data = temporaryHome(); files = temporaryHome(); app = open(); });
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const at = (id: string, rest = '') => `/api/mind/sources/${id}${rest}`;
const scan = () => app.mind.sources.scan(new AbortController().signal, () => {});
const plan = (id: string) => call<RemovalPlan>('GET', at(id, '/removal'));
const beginUndo = (id: string, { token }: { token: string }) => call<{ sources: Source[] }>('POST', at(id, '/undo'), { seen: token });
const putBack = async (id: string) => { await call('POST', at(id, '/put-back'), {}); if (app.mind.sources.returning.has(id)) await app.mind.sources.putBack(id); };
const beginDisconnect = (id: string, { token }: { token: string }) => call<{ sources: Source[] }>('DELETE', at(id, `?records=true&seen=${token}`));
const disconnect = async (id: string, seen: { token: string }) => { await beginDisconnect(id, seen); await app.mind.sources.returning.settled(id); };
const report = (id: string) => call<ImportReport>('GET', at(id, '/report'));
const library = () => app.store.listRecords('mind-library', { limit: 5_000 }).records;
const titles = () => library().map((record) => String(record.data.title)).sort();
const called = (title: string) => library().find((record) => record.data.title === title)!;
const edit = (title: string, change: Record<string, string>) => { const { id, data: old } = called(title); return call('PUT', `/api/records/${id}`, { data: { ...old, ...change } }); };

async function connect(name: string, content: Record<string, string>) {
  const root = join(realpathSync(files.home), name);
  mkdirSync(root);
  for (const [path, text] of Object.entries(content)) writeFileSync(join(root, path), text);
  const { added } = await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [root] });
  await scan();
  return { root, id: added[0]! };
}
const snapshot = () => {
  const all = (sql: string) => app.store.db.query(sql).all();
  return {
    records: all('SELECT id, data, created_at, rowid AS place FROM records WHERE deleted = 0 ORDER BY rowid'),
    links: all('SELECT source_id, field, label, target_id FROM links ORDER BY source_id, field, label'), direct: all('SELECT * FROM record_relationships ORDER BY id'),
  };
};

const putBackUntil = async (id: string, count: number) => {
  app.mind.sources.returning.stepMs = 0;
  const work = app.mind.sources.putBack(id);
  while (library().length < count) await Bun.sleep(0);
  await call('POST', at(id, '/put-back/stop'), {});
  await work;
};
const alone = (id: string) => call('POST', '/api/records/undo-delete', { items: [{ id, version: (app.store.db.query('SELECT max(id) AS id FROM record_versions WHERE record_id = ?').get(id) as { id: number }).id }] });

const numbered = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`n${String(i).padStart(2, '0')}.md`, `Note ${i}, see [[n${String((i * 7 + 1) % n).padStart(2, '0')}]].`]));

const sources = () => call<{ sources: Source[] }>('GET', '/api/mind/sources').then((answer) => answer.sources);
const removed = () => app.store.db.query("SELECT count, detail FROM mind_events WHERE kind = 'removed'").all();
const notes = () => app.store.db.query("SELECT key FROM meta WHERE key LIKE 'setting.mind.undo.%'").all();

test('a source is disconnected together with the last of its records, and what the person does meanwhile stays', async () => {
  const { id } = await connect('Harbour', numbered(40));
  app.mind.sources.returning.stepMs = 0;
  const answer = await beginDisconnect(id, await plan(id));
  expect(answer.sources).toMatchObject([{ id, paused: true, leaving: true }]);
  expect(library()).toHaveLength(30);
  expect((await report(id)).undone).toMatchObject({ leaving: true, partly: false, going: { done: 10, total: 40 } });
  await expect(call('POST', at(id, '/put-back'), {})).rejects.toThrow('import_leaving');
  await expect(call('DELETE', at(id))).rejects.toThrow('import_leaving');
  await expect(call('PATCH', at(id), { paused: false })).rejects.toThrow('import_undone');
  await expect(plan(id).then((seen) => beginUndo(id, seen))).rejects.toThrow('import_undone');
  await edit('n30', { title: 'My own title' });
  app.store.createRecords('default-notes', [{ title: 'Mine', body: 'Look at [[n31]].' }]);
  expect(removed()).toEqual([]);
  await app.mind.sources.returning.settled(id);
  // The edited one names n11, so that one stays too.
  expect(titles()).toEqual(['My own title', 'n11', 'n31']);
  expect(await sources()).toEqual([]);
  expect(removed()).toEqual([{ count: 37, detail: 'Harbour' }]);
  expect(notes()).toEqual([]);
});

test('disconnecting that ends early leaves the source, and it can be put back or disconnected again', async () => {
  const { id } = await connect('Harbour', numbered(40));
  const before = snapshot();
  const begin = async () => { app.mind.sources.returning.stepMs = 0; await beginDisconnect(id, await plan(id)); };
  const stopped = async () => { await begin(); await call('POST', at(id, '/undo/stop'), {}); await app.mind.sources.returning.settled(id); };
  await stopped();
  expect((await report(id)).undone).toMatchObject({ deleted: 10, restorable: 10, partly: true, leaving: true, going: null });
  await expect(plan(id).then((seen) => beginUndo(id, seen))).rejects.toThrow('import_undone');
  await putBack(id);
  expect(snapshot()).toEqual(before);
  expect(await sources()).toMatchObject([{ paused: false, undone: false, leaving: false }]);

  // Lumen is closed in the middle of it. Nothing goes on by itself.
  await begin();
  app.close();
  await Bun.sleep(5);
  app = open();
  expect(library()).toHaveLength(30);
  expect(await sources()).toMatchObject([{ paused: true, leaving: true }]);
  // The last step fails: neither its records nor the source go.
  app.store.db.run("CREATE TEMP TRIGGER stop BEFORE DELETE ON mind_sources BEGIN SELECT RAISE(ABORT, 'full'); END");
  app.mind.sources.returning.stepMs = 0;
  await disconnect(id, await plan(id));
  expect((await report(id)).undone).toMatchObject({ partly: true, leaving: true, error: 'internal_error' });
  expect(library().length).toBeGreaterThan(0);
  expect(removed()).toEqual([]);
  app.store.db.run('DROP TRIGGER stop');
  // Half put back and then disconnected again: all that went for it is counted once.
  await putBackUntil(id, library().length + 3);
  expect((await report(id)).undone).toMatchObject({ begun: true, partly: false, leaving: false });
  await stopped();
  expect((await report(id)).undone).toMatchObject({ begun: false, partly: true, leaving: true });
  const left = library().length;
  await call('DELETE', at(id));
  expect(library()).toHaveLength(left);
  expect(await sources()).toEqual([]);
  expect(removed()).toEqual([{ count: 10, detail: 'Harbour' }]);
  expect(notes()).toEqual([]);
});

test('an uploaded zip is kept until its last record is gone, and files added one by one go at once', async () => {
  const names = Array.from({ length: 25 }, (_, i) => `z${String(i).padStart(2, '0')}`);
  const { id } = app.mind.sources.upload({ name: 'Plans.zip', offset: 0, data: zip(Object.fromEntries(names.map((name) => [`${name}.md`, `About ${name}.`]))).toString('base64'), last: true });
  const { path } = app.store.db.query("SELECT path FROM mind_sources WHERE kind = 'zip'").get() as { path: string };
  const source = (app.store.db.query("SELECT id FROM mind_sources WHERE kind = 'zip'").get() as { id: string }).id;
  expect(path).toContain(id);
  await scan();
  expect(titles()).toEqual(names);
  app.mind.sources.returning.stepMs = 0;
  await beginDisconnect(source, await plan(source));
  expect(existsSync(path)).toBe(true);
  await app.mind.sources.returning.settled(source);
  expect(library()).toHaveLength(0);
  expect(existsSync(path)).toBe(false);

  for (const name of names) await app.mind.sources.file(`${name}.md`, Buffer.from(`Loose ${name}.`));
  const { id: loose } = app.store.db.query("SELECT id FROM mind_sources WHERE kind = 'upload'").get() as { id: string };
  await beginDisconnect(loose, await plan(loose));
  // Another can be added right away.
  await app.mind.sources.file('more.md', Buffer.from('More.'));
  expect(titles()).toEqual(['more']);
});

test('a record brought back by hand stays when the source is disconnected, and those that Put back brought go', async () => {
  const { id } = await connect('Harbour', numbered(40));
  app.mind.sources.returning.stepMs = 0;
  await beginDisconnect(id, await plan(id));
  await call('POST', at(id, '/undo/stop'), {});
  await app.mind.sources.returning.settled(id);
  const gone = app.store.db.query('SELECT id FROM records WHERE deleted = 1 ORDER BY rowid').all() as { id: string }[];
  const [first, last] = [gone[0]!.id, gone.at(-1)!.id];
  await alone(first);
  await putBackUntil(id, 34);
  // Also one brought back after some were put back.
  await alone(last);
  expect((await report(id)).undone).toMatchObject({ begun: true });
  const seen = await plan(id);
  expect(seen).toMatchObject({ deleted: library().length - 2, kept: 2 });
  await disconnect(id, seen);
  expect(library().map((record) => record.id).sort()).toEqual([first, last].sort());
  expect(await sources()).toEqual([]);
  expect(notes()).toEqual([]);
});
