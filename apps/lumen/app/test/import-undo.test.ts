import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { HistoryStore } from '../src/data/history';
import { RelationshipStore } from '../src/db/relationships';
import { LIMITS } from '../src/domain/fields';
import { localDay } from '../src/guidance/facts';
import type { RemovalPlan } from '../src/mind/import-removal';
import type { ImportReport } from '../src/mind/import-report';
import type { Source } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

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
/** Asks for it as the page does, and waits until the last record is gone. */
const undo = async (id: string, seen: { token: string }) => { const answer = await beginUndo(id, seen); await app.mind.sources.returning.settled(id); return answer; };
/** Asks for it as the page does, and waits until the work has ended. */
const putBack = async (id: string) => { await call('POST', at(id, '/put-back'), {}); if (app.mind.sources.returning.has(id)) await app.mind.sources.putBack(id); };
const disconnect = async (id: string, { token }: { token: string }) => { await call('DELETE', at(id, `?records=true&seen=${token}`)); await app.mind.sources.returning.settled(id); };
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
const six = { 'a.md': 'First.', 'b.md': 'Second, see [[a]] and [[Lena Ortiz]].', 'c.md': 'Third.', 'd.md': 'Fourth.', 'e.md': 'Fifth.', 'f.md': 'Sixth.' };

test('what is counted is what goes, and what the person did stays', async () => {
  const [lena] = app.store.createRecords('default-contacts', [{ name: 'Lena Ortiz' }]);
  const { id } = await connect('Harbour', { ...six, 'g.md': 'Seventh.', 'h.md': 'Eighth.', 'i.md': 'Ninth.' });
  const other = await connect('Other', { 'else.md': 'Else.' });
  await edit('c', { title: 'My own title' });
  await edit('d', { text: 'My own words.' });
  await call('POST', '/api/relationships', { sourceId: called('e').id, targetId: lena!.id, label: 'about' });
  app.store.createRecords('default-notes', [{ title: 'Mine', body: 'Look at [[f]].' }]);
  app.store.db.query("INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, updated_at) VALUES ('fact', ?, 'Colour', 'Blue', 1, 'current', 'user', 1)").run(called('g').id);
  // Deleted before, so it neither goes nor stays, and does not come back.
  app.store.deleteRecord(called('h').id);
  const seen = await plan(id);
  // Going: a, b and i, with b linked to a and to Lena.
  expect(seen).toMatchObject({ deleted: 3, links: 2, kept: 5, reading: false });
  expect(seen.keeps.map((record) => record.title).sort()).toEqual(['My own title', 'd', 'e', 'f', 'g']);
  const links = () => app.store.db.query('SELECT source_id, target_id, label FROM links ORDER BY source_id, label').all();
  const before = { links: links(), titles: titles() };

  const { sources } = await undo(id, seen);
  expect(sources.find((source) => source.id === id)).toMatchObject({ paused: true, undone: true });
  expect(titles()).toEqual(['My own title', 'd', 'e', 'else', 'f', 'g']);
  expect((await report(id)).undone).toMatchObject({ deleted: 3, restorable: 3 });
  // Looking again brings nothing back, and it cannot be resumed by mistake.
  await scan();
  expect(library()).toHaveLength(6);
  await expect(call('PATCH', at(id), { paused: false })).rejects.toThrow('import_undone');

  await putBack(id);
  expect({ links: links(), titles: titles() }).toEqual(before);
  expect(await report(id)).toMatchObject({ undone: null, source: { paused: false, undone: false } });
  await expect(putBack(id)).rejects.toThrow('import_not_undone');
  // Having been away is not an edit: the same records would go again.
  expect(await plan(id)).toEqual(seen);
  await scan();
  expect(titles()).toEqual(before.titles);

  await disconnect(id, await plan(id));
  expect(titles()).toEqual(['My own title', 'd', 'e', 'else', 'f', 'g']);
  expect((await plan(other.id)).deleted).toBe(1);
});

test('nothing is deleted when the numbers are not the ones the person saw', async () => {
  const { root, id } = await connect('Harbour', six);
  const other = await connect('Other', { 'else.md': 'Else.' });
  const refused = async (seen: RemovalPlan) => {
    const all = titles();
    await expect(undo(id, seen)).rejects.toThrow('import_changed');
    await expect(disconnect(id, seen)).rejects.toThrow('import_changed');
    expect(titles()).toEqual(all);
    expect((await report(id)).undone).toBeNull();
  };
  await expect(call('DELETE', at(id, '?records=true'))).rejects.toThrow('import_changed');
  await expect(call('POST', at(id, '/undo'), {})).rejects.toThrow('invalid_request');
  await refused(await plan(other.id));

  // A second window edits a record.
  let seen = await plan(id);
  await edit('a', { title: 'Mine now' });
  await refused(seen);
  expect(await plan(id)).toMatchObject({ deleted: 5, kept: 1 });
  // A second window deletes one.
  seen = await plan(id);
  app.store.deleteRecord(called('c').id);
  await refused(seen);
  // A file is read meanwhile.
  seen = await plan(id);
  writeFileSync(join(root, 'new.md'), 'New.');
  await scan();
  await refused(seen);

  // A pause and a restart change nothing by themselves, so the numbers still hold.
  seen = await plan(id);
  await call('PATCH', at(id), { paused: true });
  expect(await plan(id)).toEqual(seen);
  app.close();
  app = open();
  expect(await plan(id)).toEqual(seen);
  await undo(id, seen);
  expect(titles()).toEqual(['Mine now', 'else']);
  // Two windows agreed to the same numbers: the second is told, and nothing happens twice.
  await expect(undo(id, seen)).rejects.toThrow('import_undone');
  await expect(disconnect(id, seen)).rejects.toThrow('import_changed');
  // The way back outlives a restart too, and the source stays paused as it was before.
  app.close();
  app = open();
  await putBack(id);
  expect(library()).toHaveLength(seen.deleted + 2);
  expect((await report(id)).source).toMatchObject({ paused: true, undone: false });
  await disconnect(id, await plan(id));
  await expect(disconnect(id, seen)).rejects.toThrow('not_found');
  expect(titles()).toEqual(['Mine now', 'else']);
});

test('a file that is open while the import is undone leaves no record, and is read when it is put back', async () => {
  const { root, id } = await connect('Harbour', { 'a.md': 'First.', 'b.md': 'Second.' });
  writeFileSync(join(root, 'b.md'), 'Second, changed on disk.');
  writeFileSync(join(root, 'c.md'), 'Third, new.');
  const sources = app.mind.sources as unknown as { read: (...all: unknown[]) => Promise<unknown> };
  const read = sources.read.bind(sources);
  for (const name of ['b.md', 'c.md']) {
    sources.read = (source, previous, file, ...rest) => {
      const found = file as { path: string; read: () => Promise<Buffer> };
      return read(source, previous, found.path !== name ? found : { ...found, read: async () => { await undo(id, await plan(id)); return found.read(); } }, ...rest);
    };
    await scan();
    expect(library()).toHaveLength(0);
    sources.read = async () => { throw new Error('nothing is read while it is undone'); };
    await scan();
    sources.read = read;
    await putBack(id);
    if (name === 'b.md') expect(titles()).toEqual(['a', 'b']);
  }
  expect(titles()).toEqual(['a', 'b']);
  // Changed while it was undone, too.
  await undo(id, await plan(id));
  writeFileSync(join(root, 'a.md'), 'First, changed meanwhile.');
  await putBack(id);
  await scan();
  expect(titles()).toEqual(['a', 'b', 'c']);
  expect(called('a').data.text).toBe('First, changed meanwhile.');
  expect(called('b').data.text).toBe('Second, changed on disk.');
  expect(await plan(id)).toMatchObject({ deleted: 3, kept: 0 });
});

test('numbers are marked while files are still read', async () => {
  const { root, id } = await connect('Harbour', { 'a.md': 'First.' });
  writeFileSync(join(root, 'b.md'), 'Second.');
  let during: RemovalPlan | undefined;
  const sources = app.mind.sources as unknown as { read: (...all: unknown[]) => Promise<unknown> };
  const read = sources.read.bind(sources);
  sources.read = async (...all) => { during = await plan(id); return read(...all); };
  await scan();
  expect(during).toMatchObject({ reading: true, deleted: 1 });
  expect(await plan(id)).toMatchObject({ reading: false, deleted: 2 });
});

test('what was brought back, deleted for good or tidied up since is told apart when an import is put back', async () => {
  const { id } = await connect('Harbour', six);
  const ids = Object.fromEntries(library().map((record) => [String(record.data.title), record.id]));
  await undo(id, await plan(id));
  // One is brought back by itself.
  const version = app.store.db.query('SELECT max(id) AS id FROM record_versions WHERE record_id = ?').get(ids.a!) as { id: number };
  new HistoryStore(app.store).undoDelete([{ id: ids.a, version: version.id }]);
  expect(titles()).toEqual(['a']);
  // One is deleted for good, and the history of one is tidied up.
  const { token } = await call<{ token: string }>('GET', `/api/records/${ids.b}/erase`);
  await call('POST', `/api/records/${ids.b}/erase`, { token, confirm: true });
  app.store.db.query('DELETE FROM record_versions WHERE record_id = ? AND deleted = 0').run(ids.c!);
  // Every number is told apart, so the page does not blame the history for what the person did.
  expect((await report(id)).undone).toMatchObject({ deleted: 6, restorable: 3, since: 2, lost: 1 });
  await putBack(id);
  expect(titles()).toEqual(['a', 'd', 'e', 'f']);
});

test('an edit is told from a file that was read again, also in an older or shortened history', async () => {
  const { root, id } = await connect('Harbour', six);
  // Read again by this build.
  writeFileSync(join(root, 'a.md'), 'First, a newer version.');
  await scan();
  expect(called('a').data.text).toBe('First, a newer version.');
  expect(await plan(id)).toMatchObject({ deleted: 6, kept: 0 });
  // Early builds wrote such a change without saying who made it.
  const { db } = app.store;
  const bare = (title: string, text: string) => db.query("UPDATE records SET data = json_set(data, '$.text', ?, '$.modified', '2020-01-01') WHERE id = ?").run(text, called(title).id);
  const day = Date.parse('2020-01-01T12:00:00');
  bare('b', 'An older reading.');
  const hash = new Bun.CryptoHasher('sha256').update('An older reading.').digest('hex');
  db.query('UPDATE mind_files SET text_hash = ?, mtime = ? WHERE record_id = ?').run(hash, day, called('b').id);
  expect(await plan(id)).toMatchObject({ deleted: 6, kept: 0 });
  // Here the text is not what the file said, so a person wrote it.
  bare('c', 'Words of a person.');
  expect((await plan(id)).keeps.map((record) => record.title)).toEqual(['c']);
  // Only the last version is left of one that a person renamed.
  await edit('d', { title: 'Renamed' });
  db.query('DELETE FROM record_versions WHERE record_id = ?1 AND id < (SELECT max(id) FROM record_versions WHERE record_id = ?1)').run(called('Renamed').id);
  expect((await plan(id)).keeps.map((record) => record.title)).toEqual(['c', 'Renamed']);
});

test('more records than one step holds go and come back together, with the links between them', async () => {
  const many = Object.fromEntries(Array.from({ length: 1_050 }, (_, i) => [`n${String(i).padStart(4, '0')}.md`, `Note ${i}, see [[n${String(1_049 - i).padStart(4, '0')}]].`]));
  const { id } = await connect('Harbour', many);
  const links = () => app.store.db.query('SELECT source_id, target_id FROM links WHERE target_id IS NOT NULL ORDER BY source_id').all();
  const before = links();
  expect(before).toHaveLength(1_050);
  const seen = await plan(id);
  expect(seen.deleted).toBe(1_050);
  await undo(id, seen);
  expect(library()).toHaveLength(0);
  await putBack(id);
  expect(library()).toHaveLength(1_050);
  expect(links()).toEqual(before);
}, 60_000);

const clean = async (days: number) => {
  // As if everything so far had happened long ago.
  app.store.db.query('UPDATE record_versions SET ts = ts - ?').run((days + 10) * 86_400_000);
  const { token } = await call<{ token: string }>('POST', '/api/retention/preview', { category: 'versions', keep: days });
  await call('POST', `/api/retention/${token}/confirm`, { confirm: true });
};
const kept = async (id: string) => (await plan(id)).keeps.map((record) => record.title).sort();

test('after the history was cleaned up, an edit of any field still keeps the record, and an untouched one goes', async () => {
  const names = ['title', 'text', 'topics', 'source', 'path', 'modified'];
  const { root, id } = await connect('Harbour', Object.fromEntries([...names, 'plain', 'newer'].map((name) => [`${name}.md`, `Boats and boats of ${name}.`])));
  for (const name of names) await edit(name, { [name]: name === 'modified' ? '2001-02-03' : 'Mine' });
  // Read again after the edit, which writes another version on top of it.
  for (const name of ['topics', 'newer']) writeFileSync(join(root, `${name}.md`), `Ships and ships of ${name}, a newer text.`);
  await scan();
  const mine = ['Mine', 'modified', 'path', 'source', 'text', 'topics'];
  const before = await plan(id);
  expect(before).toMatchObject({ deleted: 2, kept: 6 });
  await clean(30);
  expect((app.store.db.query('SELECT max(n) AS n FROM (SELECT count(*) AS n FROM record_versions GROUP BY record_id)').get() as { n: number }).n).toBe(1);
  expect(await plan(id)).toMatchObject({ deleted: 2, kept: 6, token: before.token });
  await undo(id, await plan(id));
  expect(titles()).toEqual(mine);
  // Back again and cleaned up again, they are still told apart.
  await putBack(id);
  await clean(30);
  expect(await plan(id)).toMatchObject({ deleted: 2, kept: 6 });
  // Nothing proves that this one is untouched, so it stays: its file has another date than the record.
  app.store.db.query('UPDATE mind_files SET mtime = ? WHERE record_id = ?').run(Date.parse('2019-05-05T12:00:00'), called('plain').id);
  expect(localDay(Date.parse('2019-05-05T12:00:00'))).toBe('2019-05-05');
  expect(await plan(id)).toMatchObject({ deleted: 1, kept: 7 });
});

test('a link written into an imported record keeps the record it names', async () => {
  const { id } = await connect('Harbour', { 'a.md': 'First.', 'b.md': 'Second.', 'c.md': 'Third.', 'd.md': 'See [[c]].' });
  const other = await connect('Other', { 'else.md': 'Else.', 'plain.md': 'Looks at [[d]].' });
  await edit('a', { text: 'I looked at [[b]].' });
  expect(await kept(id)).toEqual(['a', 'b']);
  // From another folder just the same. A link that was in the file from the start is not the person's.
  await edit('else', { text: 'I looked at [[c]].' });
  expect(await kept(id)).toEqual(['a', 'b', 'c']);
  await undo(id, await plan(id));
  expect(titles()).toEqual(['a', 'b', 'c', 'else', 'plain']);
  expect(await kept(other.id)).toEqual(['else']);
});

test('what the person accepted, named, saved from a chat or answered counts as theirs, and what Lumen did alone does not', async () => {
  const letters = 'abcdefghij'.split('');
  const { id } = await connect('Harbour', Object.fromEntries(letters.map((name) => [`${name}.md`, `About ${name}.`])));
  const [note] = app.store.createRecords('default-notes', [{ title: 'Note' }]);
  const relationships = new RelationshipStore(app.store.db, app.store.links);
  const link = (title: string, origin: 'suggestion' | 'learning' | 'user', originRef: string) => relationships.create({ sourceId: note!.id, targetId: called(title).id, label: `about ${title}`, origin, originRef }).relationship;
  link('a', 'suggestion', 'autopilot');
  link('b', 'suggestion', 'app-1');
  link('c', 'suggestion', 'mcp-1');
  link('d', 'learning', 'card');
  relationships.relabel(link('e', 'suggestion', 'autopilot').id, 'named by me');
  relationships.remove(link('f', 'user', 'app').id);
  const fact = (title: string, state: string, updated: number) => app.store.db.query("INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, updated_at) VALUES (?, ?, 'Colour', 'Blue', 1, ?, 'model', ?)").run(title, called(title).id, state, updated);
  fact('g', 'suggested', 1);
  fact('h', 'current', 2);
  fact('i', 'declined', 2);
  expect(await kept(id)).toEqual(['b', 'c', 'd', 'e', 'h']);
  // The person deleted the note meanwhile. The link comes back with it, so what it leads to stays.
  app.store.deleteRecord(note!.id);
  expect(await kept(id)).toEqual(['b', 'c', 'd', 'e', 'h']);
});

/** Everything about records and links that a person could notice. */
const snapshot = () => {
  const all = (sql: string) => app.store.db.query(sql).all();
  return {
    records: all('SELECT id, data, created_at, rowid AS place FROM records WHERE deleted = 0 ORDER BY rowid'),
    links: all('SELECT source_id, field, label, target_id FROM links ORDER BY source_id, field, label'), direct: all('SELECT * FROM record_relationships ORDER BY id'),
  };
};

test('links come back to the record they led to, whatever is called the same', async () => {
  const { root, id } = await connect('Harbour', { 'z.md': 'Nothing.', 'a.md': 'One.' });
  mkdirSync(join(root, 'late'));
  writeFileSync(join(root, 'late', 'note.md'), 'Target.');
  await scan();
  const target = called('note').id;
  writeFileSync(join(root, 'b.md'), 'See [[note]].');
  writeFileSync(join(root, 'c.md'), 'See [[note]] and [[nobody]].');
  await scan();
  const [mine] = app.store.createRecords('default-notes', [{ title: 'note', body: 'Mine.' }]);
  // This one stays, and what it names goes: the words were in the file.
  await call('POST', '/api/relationships', { sourceId: called('c').id, targetId: called('z').id, label: 'with' });
  const to = (title: string) => (app.store.db.query("SELECT target_id AS id FROM links WHERE source_id = ? AND label = 'note'").get(called(title).id) as { id: string | null }).id;
  expect(to('b')).toBe(target);
  const before = snapshot();
  await undo(id, await plan(id));
  expect(titles()).toEqual(['c', 'z']);
  // Written while it was away: another one of that name, which the kept record now finds.
  const [newer] = app.store.createRecords('default-notes', [{ title: 'note', body: 'Newer.' }]);
  expect(to('c')).toBe(newer!.id);
  // One record at a time, so the linking one is back before the one it links to.
  app.mind.sources.returning.stepMs = 0;
  const work = app.mind.sources.putBack(id);
  while (!library().some((record) => record.data.title === 'b')) await Bun.sleep(0);
  expect(titles()).not.toContain('note');
  // It waits, and is not given to somebody else.
  expect(to('b')).toBeNull();
  await work;
  expect([to('b'), to('c')]).toEqual([target, target]);
  for (const other of [mine!, newer!]) expect(app.store.links.links(other.id).incoming).toEqual([]);
  app.store.deleteRecord(newer!.id);
  expect(snapshot()).toEqual(before);
});

test('Lumen goes on while records are put back, and the rest can follow after a stop, a restart or a failure', async () => {
  const { id } = await connect('Harbour', Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`n${i}.md`, `Note ${i}, see [[n${(i * 7 + 1) % 40}]].`])));
  await call('PATCH', at(id), { paused: true });
  const before = snapshot();
  const seen = await plan(id);
  await undo(id, seen);
  const begin = async (until: number) => {
    app.mind.sources.returning.stepMs = 0;
    await call('POST', at(id, '/put-back'), {});
    // Each look is a request that is answered in the middle of the work.
    for (;;) { const now = (await report(id)).undone; if (!now?.back || library().length >= until) return now; await Bun.sleep(0); }
  };
  const all = (undone: ImportReport['undone']) => expect(library().length + undone!.restorable).toBe(40);

  const running = await begin(5);
  expect(running!.back!.done).toBeGreaterThanOrEqual(5);
  expect(running!.back).toMatchObject({ total: 40 });
  expect(running!.back!.done).toBeLessThan(40);
  // Other work is answered, and what would get in the way is refused.
  await call('POST', '/api/collections/default-notes/records', { records: [{ title: 'Written meanwhile' }] }).catch(() => app.store.createRecords('default-notes', [{ title: 'Written meanwhile' }]));
  await expect(call('DELETE', at(id))).rejects.toThrow('import_coming_back');
  await expect(undo(id, seen)).rejects.toThrow('import_undone');
  await expect(call('PATCH', at(id), { paused: false })).rejects.toThrow('import_undone');
  // Asking twice does not start it twice.
  await call('POST', at(id, '/put-back'), {});
  const work = app.mind.sources.putBack(id);
  await call('POST', at(id, '/put-back/stop'), {});
  await work;
  let undone = (await report(id)).undone;
  expect(undone).toMatchObject({ deleted: 40, begun: true, back: null, error: null, lost: 0 });
  all(undone);

  // The person deletes one that is back. That one is theirs to decide, and stays deleted.
  const gone = library()[0]!;
  app.store.deleteRecord(gone.id);
  const count = library().length;
  await begin(count + 5);
  // Lumen is closed in the middle of it, and started again.
  app.close();
  await Bun.sleep(5);
  app = open();
  undone = (await report(id)).undone;
  expect(undone).toMatchObject({ begun: true, back: null });
  expect(library().length + undone!.restorable).toBe(39);
  expect(undone!.restorable).toBeGreaterThan(0);
  expect((await report(id)).source).toMatchObject({ paused: true, undone: true });

  // A step that fails changes nothing and says why. The rest comes back the next time.
  app.store.db.run("CREATE TEMP TRIGGER stop BEFORE UPDATE OF deleted ON records WHEN NEW.deleted = 0 AND OLD.deleted = 1 BEGIN SELECT RAISE(ABORT, 'full'); END");
  await putBack(id);
  expect((await report(id)).undone).toEqual({ ...undone!, error: 'internal_error' });
  app.store.db.run('DROP TRIGGER stop');
  await putBack(id);
  expect(await report(id)).toMatchObject({ undone: null, source: { paused: true, undone: false } });
  expect(library()).toHaveLength(39);
  new HistoryStore(app.store).undoDelete([{ id: gone.id, version: (app.store.db.query('SELECT max(id) AS id FROM record_versions WHERE record_id = ?').get(gone.id) as { id: number }).id }]);
  const after = snapshot();
  expect(after.links).toEqual(before.links);
  expect(after.records.filter((record) => before.records.some((old) => (old as { id: string }).id === (record as { id: string }).id))).toEqual(before.records);
});

/** Puts back one record at a time, and stops once this many are here. */
const putBackUntil = async (id: string, count: number) => {
  app.mind.sources.returning.stepMs = 0;
  const work = app.mind.sources.putBack(id);
  while (library().length < count) await Bun.sleep(0);
  await call('POST', at(id, '/put-back/stop'), {});
  await work;
};
const alone = (id: string) => call('POST', '/api/records/undo-delete', { items: [{ id, version: (app.store.db.query('SELECT max(id) AS id FROM record_versions WHERE record_id = ?').get(id) as { id: number }).id }] });

test('a link finds its record again when that one was brought back alone, unless the person wrote the link anew', async () => {
  const { root, id } = await connect('Harbour', { 'b.md': 'See [[note]].', 'c.md': 'See [[note]].' });
  mkdirSync(join(root, 'y'));
  writeFileSync(join(root, 'y', 'note.md'), 'Target.');
  await scan();
  const target = called('note').id;
  mkdirSync(join(root, 'x'));
  writeFileSync(join(root, 'x', 'note.md'), 'Another.');
  await scan();
  const another = library().find((record) => record.data.title === 'note' && record.id !== target)!.id;
  const to = (title: string) => (app.store.db.query('SELECT target_id AS id FROM links WHERE source_id = ?').get(called(title).id) as { id: string | null }).id;
  expect([to('b'), to('c')]).toEqual([target, target]);
  await undo(id, await plan(id));
  await putBackUntil(id, 3);
  expect([to('b'), to('c')]).toEqual([another, another]);
  await edit('c', { text: 'Nothing here.' });
  await edit('c', { text: 'Now I mean [[note]].' });
  await edit('b', { text: 'See [[note]], and more.' });
  await alone(target);
  expect(to('b')).toBe(another);
  await putBack(id);
  expect([to('b'), to('c')]).toEqual([target, another]);
});

test('a link that the person wrote anew to a note of their own stays there when the import is put back', async () => {
  const { id } = await connect('Harbour', { 'b.md': 'See [[note]].', 'c.md': 'See [[note]].', 'note.md': 'Imported.' });
  const [lena] = app.store.createRecords('default-contacts', [{ name: 'Lena Ortiz' }]);
  for (const title of ['b', 'c']) await call('POST', '/api/relationships', { sourceId: called(title).id, targetId: lena!.id, label: 'about' });
  const target = called('note').id;
  const to = (title: string) => (app.store.db.query("SELECT target_id AS id FROM links WHERE source_id = ? AND label = 'note'").get(called(title).id) as { id: string | null }).id;
  await undo(id, await plan(id));
  expect(titles()).toEqual(['b', 'c']);
  const [mine] = app.store.createRecords('default-notes', [{ title: 'note', body: 'My own.' }]);
  // One is written anew. In the other the words around the link change, and it means what it always meant.
  await edit('c', { text: 'Nothing here.' });
  await edit('c', { text: 'I mean my own [[note]].' });
  await edit('b', { text: 'See [[note]], and more.' });
  expect([to('b'), to('c')]).toEqual([mine!.id, mine!.id]);
  await putBack(id);
  expect([to('b'), to('c')]).toEqual([target, mine!.id]);
});

test('a clean-up of history or a record brought back alone does not end Put back, and only what it brought back is counted', async () => {
  const { id } = await connect('Harbour', six);
  const ids = Object.fromEntries(library().map((record) => [String(record.data.title), record.id]));
  await undo(id, await plan(id));
  app.mind.sources.returning.stepMs = 0;
  const work = app.mind.sources.putBack(id);
  // Both are in the list that the work goes through by now.
  app.store.db.query('DELETE FROM record_versions WHERE record_id = ? AND deleted = 0').run(ids.d!);
  await alone(ids.e!);
  await work;
  expect(titles()).toEqual(['a', 'b', 'c', 'e', 'f']);
  expect(await report(id)).toMatchObject({ undone: null, cameBack: { records: 4, lost: 1 } });
});

test('records written meanwhile and records put back do not pass the limit together', async () => {
  const { id } = await connect('Harbour', six);
  await undo(id, await plan(id));
  const { db } = app.store;
  const live = () => (db.query('SELECT count(*) AS n FROM records WHERE deleted = 0').get() as { n: number }).n;
  const fill = (name: string, n: number) => db.query(`WITH RECURSIVE i(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM i WHERE n < ?2)
    INSERT INTO records (id, collection_id, data, created_at, updated_at, updated_by) SELECT ?1 || n, 'default-notes', '{"title":"Filler"}', 1, 1, 'user' FROM i`).run(name, n);
  fill('filler-', LIMITS.records - live() - 6);
  app.mind.sources.returning.stepMs = 10_000;
  const work = app.mind.sources.putBack(id);
  fill('meanwhile-', 2);
  await work;
  expect(live()).toBe(LIMITS.records);
  expect((await report(id)).undone).toMatchObject({ error: 'limit_reached', begun: true, restorable: 2 });
  db.query("UPDATE records SET deleted = 1 WHERE id LIKE 'meanwhile-%'").run();
  await putBack(id);
  expect(library()).toHaveLength(6);
}, 60_000);

const numbered = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`n${String(i).padStart(2, '0')}.md`, `Note ${i}, see [[n${String((i * 7 + 1) % n).padStart(2, '0')}]].`]));

test('Lumen goes on while an import is undone, and what the person does meanwhile holds', async () => {
  const { id } = await connect('Harbour', numbered(40));
  const [lena] = app.store.createRecords('default-contacts', [{ name: 'Lena Ortiz' }]);
  const [note] = app.store.createRecords('default-notes', [{ title: 'Mine' }]);
  const before = snapshot();
  const seen = await plan(id);
  expect(seen).toMatchObject({ deleted: 40, kept: 0 });
  app.mind.sources.returning.stepMs = 0;
  await beginUndo(id, seen);
  expect(library()).toHaveLength(30);
  expect((await report(id)).undone).toMatchObject({ deleted: 10, partly: false, going: { done: 10, total: 40 }, back: null });
  // Whatever would get in the way is refused.
  await expect(beginUndo(id, seen)).rejects.toThrow('import_undone');
  await expect(call('POST', at(id, '/put-back'), {})).rejects.toThrow('import_being_undone');
  await expect(call('DELETE', at(id))).rejects.toThrow('import_being_undone');
  await expect(call('PATCH', at(id), { paused: false })).rejects.toThrow('import_undone');
  // The person edits one of those that are left, connects one, names one, and deletes one and something else.
  await edit('n30', { title: 'My own title' });
  await call('POST', '/api/relationships', { sourceId: called('n31').id, targetId: lena!.id, label: 'about' });
  await edit('My own title', { text: 'Now about [[n32]].' });
  const theirs = called('n33').id;
  app.store.deleteRecord(theirs);
  app.store.deleteRecord(note!.id);
  await app.mind.sources.returning.settled(id);
  expect(titles()).toEqual(['My own title', 'n31', 'n32']);
  expect((await report(id)).undone).toMatchObject({ deleted: 36, restorable: 36, since: 0, partly: false, going: null, error: null });
  // Only what the undo deleted comes back, not what the person deleted in the middle of it.
  await putBack(id);
  expect(library()).toHaveLength(39);
  expect(library().some((record) => record.id === theirs)).toBe(false);
  expect(app.store.links.describe(note!.id)).toBeNull();
  await alone(theirs);
  await alone(note!.id);
  const changed = called('My own title').id;
  const others = (all: unknown[]) => (all as { id?: string; source_id?: string }[]).filter((row) => row.id !== changed && row.source_id !== changed);
  const after = snapshot();
  expect(others(after.links)).toEqual(others(before.links));
  expect(others(after.records)).toEqual(others(before.records));
});

test('an undo that ends early says so, and the rest can go too or all can come back', async () => {
  const { id } = await connect('Harbour', numbered(40));
  const before = snapshot();
  const seen = await plan(id);
  const { db } = app.store;
  // A failure in the first step leaves everything as it was.
  db.run("CREATE TEMP TRIGGER stop BEFORE UPDATE OF deleted ON records WHEN NEW.deleted = 1 AND (SELECT count(*) FROM records WHERE deleted = 1) >= 5 BEGIN SELECT RAISE(ABORT, 'full'); END");
  app.mind.sources.returning.stepMs = 0;
  await expect(undo(id, seen)).rejects.toThrow();
  expect(snapshot()).toEqual(before);
  expect(await report(id)).toMatchObject({ undone: null, source: { paused: false } });
  // In a later one it leaves the steps before.
  db.run('DROP TRIGGER stop');
  db.run("CREATE TEMP TRIGGER stop BEFORE UPDATE OF deleted ON records WHEN NEW.deleted = 1 AND (SELECT count(*) FROM records WHERE deleted = 1) >= 15 BEGIN SELECT RAISE(ABORT, 'full'); END");
  await undo(id, seen);
  expect(library()).toHaveLength(30);
  expect((await report(id)).undone).toMatchObject({ deleted: 10, restorable: 10, partly: true, going: null, error: 'internal_error' });
  db.run('DROP TRIGGER stop');
  // The rest needs new numbers, and here it is stopped by the person and then by quitting.
  await expect(beginUndo(id, seen)).rejects.toThrow('import_changed');
  await beginUndo(id, await plan(id));
  await call('POST', at(id, '/undo/stop'), {});
  await app.mind.sources.returning.settled(id);
  expect((await report(id)).undone).toMatchObject({ deleted: 20, partly: true, error: null });
  // One of them is brought back alone. The person wants that one, so it does not go with the rest.
  const wanted = (db.query('SELECT id FROM records WHERE deleted = 1 LIMIT 1').get() as { id: string }).id;
  await alone(wanted);
  expect(await plan(id)).toMatchObject({ deleted: 20, kept: 1, keeps: [{ id: wanted }] });
  app.mind.sources.returning.stepMs = 0;
  await beginUndo(id, await plan(id));
  app.close();
  await Bun.sleep(5);
  app = open();
  expect(library()).toHaveLength(11);
  expect((await report(id)).undone).toMatchObject({ deleted: 29, restorable: 29, since: 0, partly: true, going: null });
  await undo(id, await plan(id));
  expect(library().map((record) => record.id)).toEqual([wanted]);
  expect((await report(id)).undone).toMatchObject({ deleted: 39, restorable: 39, since: 0, partly: false });
  await expect(undo(id, seen)).rejects.toThrow('import_undone');
  await putBack(id);
  expect(snapshot()).toEqual(before);
  expect(await report(id)).toMatchObject({ undone: null, source: { paused: false } });

  // All can also come back before the rest went. Then it is not undone any further.
  app.mind.sources.returning.stepMs = 0;
  await beginUndo(id, await plan(id));
  await call('POST', at(id, '/undo/stop'), {});
  await app.mind.sources.returning.settled(id);
  await putBackUntil(id, 33);
  expect((await report(id)).undone).toMatchObject({ begun: true, partly: false });
  await expect(undo(id, await plan(id))).rejects.toThrow('import_undone');
  await putBack(id);
  expect(snapshot()).toEqual(before);
});

test('a link that went to another record between two steps of an undo comes back to its own', async () => {
  // Twelve in between, so that the one that links goes in a later step than the one it leads to.
  const { root, id } = await connect('Harbour', { 'a.md': 'Target.', ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`b${i}.md`, 'Between.'])) });
  writeFileSync(join(root, 'z.md'), 'See [[a]].');
  await scan();
  const target = called('a').id;
  const to = () => (app.store.db.query('SELECT target_id AS id FROM links WHERE source_id = ?').get(called('z').id) as { id: string | null }).id;
  expect(to()).toBe(target);
  app.mind.sources.returning.stepMs = 0;
  await beginUndo(id, await plan(id));
  expect(to()).toBeNull();
  const [mine] = app.store.createRecords('default-notes', [{ title: 'a' }]);
  expect(to()).toBe(mine!.id);
  await app.mind.sources.returning.settled(id);
  expect(library()).toHaveLength(0);
  // Also before the last step, which looks at such links once more.
  await putBackUntil(id, 14);
  expect((await report(id)).undone).toMatchObject({ begun: true });
  expect(to()).toBe(target);
  await putBack(id);
  expect(to()).toBe(target);
});

test('a link of a record that stayed leads to its own target again in the step that brings that one back', async () => {
  const { id } = await connect('Harbour', { 'a.md': 'Target.', ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`b${i}.md`, 'Between.'])), 'z.md': 'See [[a]].' });
  const [lena] = app.store.createRecords('default-contacts', [{ name: 'Lena Ortiz' }]);
  await call('POST', '/api/relationships', { sourceId: called('z').id, targetId: lena!.id, label: 'about' });
  const target = called('a').id;
  const to = () => (app.store.db.query("SELECT target_id AS id FROM links WHERE source_id = ? AND label = 'a'").get(called('z').id) as { id: string | null }).id;
  await undo(id, await plan(id));
  expect(titles()).toEqual(['z']);
  const [mine] = app.store.createRecords('default-notes', [{ title: 'a' }]);
  expect(to()).toBe(mine!.id);
  // It is the first to come back, and the last step is far away.
  await putBackUntil(id, 3);
  expect((await report(id)).undone).toMatchObject({ begun: true });
  expect(titles()).toContain('a');
  expect(to()).toBe(target);
});

test('a link whose record does not come back is looked up by its title, also when the rest is never put back', async () => {
  const { id } = await connect('Harbour', { 'a.md': 'See [[note]].', 'b.md': 'See [[note]].', 'note.md': 'Target.' });
  const target = called('note').id;
  const to = (title: string) => (app.store.db.query('SELECT target_id AS id FROM links WHERE source_id = ?').get(called(title).id) as { id: string | null }).id;
  // Read before its target was there, the links found it when it came.
  expect([to('a'), to('b')]).toEqual([target, target]);
  await undo(id, await plan(id));
  const [mine] = app.store.createRecords('default-notes', [{ title: 'note' }]);
  app.mind.sources.returning.stepMs = 0;
  const work = app.mind.sources.putBack(id);
  while (!library().length) await Bun.sleep(0);
  await call('POST', at(id, '/put-back/stop'), {});
  await work;
  expect(titles()).toEqual(['a']);
  expect(to('a')).toBeNull();
  await call('DELETE', at(id));
  expect(to('a')).toBe(mine!.id);
});

test('files that a build without undo passed over meanwhile are read again, and files added one by one cannot be undone', async () => {
  const { root, id } = await connect('Harbour', { 'a.md': 'First.', 'b.md': 'Second.' });
  await undo(id, await plan(id));
  // Such a build does not know the setting, so the person can resume the source there, and it looks at a file whose record is deleted.
  writeFileSync(join(root, 'a.md'), 'First, a newer version.');
  const key = `mind.undo.${id}`, setting = app.store.getSetting(key);
  app.store.setSetting(key, null);
  app.store.db.query('UPDATE mind_sources SET paused = 0').run();
  await scan();
  app.store.setSetting(key, setting);
  expect((await report(id)).reasons).toMatchObject([{ reason: 'mind_deleted', n: 1 }]);
  await putBack(id);
  await scan();
  expect((await report(id)).files).toMatchObject({ done: 2, skipped: 0 });
  expect(called('a').data.text).toBe('First, a newer version.');
  expect(await plan(id)).toMatchObject({ deleted: 2, kept: 0 });

  await app.mind.sources.file('loose.md', Buffer.from('Loose.'));
  const { id: loose } = app.store.db.query("SELECT id FROM mind_sources WHERE kind = 'upload'").get() as { id: string };
  await expect(undo(loose, await plan(loose))).rejects.toThrow('invalid_request');
  await app.mind.sources.file('more.md', Buffer.from('More.'));
  expect(titles()).toEqual(['a', 'b', 'loose', 'more']);
});
