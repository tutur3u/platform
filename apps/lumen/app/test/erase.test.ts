import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { ChatStore } from '../src/chat/store';
import type { DeletedRecord, ErasePlan, EraseResult } from '../src/data/erase-types';
import { Eraser } from '../src/data/erase';
import { namedIn } from '../src/data/names';
import { RawStore } from '../src/data/raw-store';
import { RelationshipStore } from '../src/db/relationships';
import { clearLeftovers } from '../src/db/upgrade-backup';
import { rules } from '../src/domain/repeat-dates';
import { LumenError } from '../src/errors';
import { GuidanceMemory } from '../src/guidance/memory';
import { judged } from '../src/mind/terms';
import type { MindStatus, NextStep } from '../src/mind/types';
import { kept } from '../src/mind/unchanged';
import type { Plan } from '../src/plans/types';
import { undoPlan } from '../src/plans/write';
import { neighbours } from '../src/review/context';
import { ConnectionFinder } from '../src/review/finder';
import { ReviewService } from '../src/review/service';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const WORD = 'zebrafinch';
const open: (() => void)[] = [];
afterEach(() => { for (const close of open.splice(0)) close(); });

function start(home = temporaryHome()) {
  const app = openApp(home.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  let closed = false;
  const close = () => { if (!closed) { closed = true; app.close(); } };
  open.push(() => { close(); home.cleanup(); });
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await dispatch(app.routes, new Request(`http://localhost${path}`, {
      method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    }));
    return (response instanceof Response ? await response.json() : response) as T;
  };
  const refused = async (method: string, path: string, body?: unknown) => {
    try { await call(method, path, body); } catch (error) { if (error instanceof LumenError) return error.code; throw error; }
    return 'accepted';
  };
  const plan = (id: string) => call<ErasePlan>('GET', `/api/records/${id}/erase`);
  const erase = async (id: string, more: object = {}) => call<EraseResult>('POST', `/api/records/${id}/erase`, { token: (await plan(id)).token, confirm: true, ...more });
  const run = (sql: string, ...values: (string | number | null)[]) => app.db.query(sql).run(...values);
  /** Tables with a row that holds the text. */
  const tables = (text: string) => (app.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
    .filter(({ name }) => (app.db.query(`SELECT * FROM "${name}"`).all() as object[]).some((row) => JSON.stringify(row).includes(text))).map((row) => row.name);
  return { home, app, call, refused, plan, erase, run, tables, close };
}
type Lumen = ReturnType<typeof start>;

/** Files in the data folder, whatever their kind, whose bytes hold the text. */
function files(folder: string, text: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return files(path, text);
    return readFileSync(path).includes(text) ? [path] : [];
  });
}
const note = async (lumen: Lumen, title: string, body = '') =>
  (await lumen.call<{ id: string }>('POST', '/api/collections/default-notes/records', { data: { title, body } })).id;

/** A record that left its text in every place Lumen keeps text. */
async function everywhere(lumen: Lumen) {
  const { call, run, app } = lumen;
  const { input } = await call<{ input: { id: string; hash: string } }>('POST', '/api/data/raw',
    { collectionId: 'default-notes', source: 'text', name: `Original ${WORD}`, value: `Imported ${WORD} text`, prepare: true, review: false });
  const { record_id: id } = app.db.query('SELECT record_id FROM raw_reviews WHERE raw_id = ?').get(input.id) as { record_id: string };
  await call('PUT', `/api/records/${id}`, { data: { title: `Titled ${WORD}`, body: `Edited ${WORD}` } });
  const other = await note(lumen, 'Neighbour');
  await call('POST', '/api/relationships', { sourceId: id, targetId: other, label: `about ${WORD}` });
  run('INSERT INTO embeddings (record_id, model, hash, vector, updated_at) VALUES (?, ?, ?, ?, 1)', id, 'm', WORD, 'v');
  run("INSERT INTO mind_ideas (id, source_id, target_id, label, reason, created_at) VALUES ('i', ?, ?, 'x', ?, 1)", other, id, WORD);
  run("INSERT INTO mind_sources (id, kind, path, name, created_at) VALUES ('s', 'folder', '/invented', 'Folder', 1)");
  run("INSERT INTO mind_events (ts, kind, record_id, detail) VALUES (1, 'captured', ?, ?)", id, WORD);
  run("INSERT INTO mind_events (ts, kind, record_id, other_id, detail) VALUES (1, 'linked', ?, ?, ?)", other, id, WORD);
  app.store.setSetting('mind.brief', JSON.stringify({ text: `They like ${WORD}`, questions: [], steps: [], model: 'm', ts: Date.now() + 1, records: 1 }));
  const thread = crypto.randomUUID();
  const turn = crypto.randomUUID();
  run("INSERT INTO chat_threads VALUES (?, 'Plain title', '{\"kind\":\"all\"}', 0, NULL, NULL, 1, 1)", thread);
  run("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, 'What?', 'That.', ?, 'p', 'm', 1)",
    turn, thread, JSON.stringify([{ id, title: 'x' }]));
  run("INSERT INTO learning_items (id, thread_id, turn_id, kind, key, payload, origin, status, result, created_at, updated_at) VALUES ('mine', ?, ?, 'fact', 'a', ?, 'local', 'accepted', ?, 1, 1)",
    thread, turn, JSON.stringify({ text: WORD, subjects: [], unresolved: [], explicit: true }), JSON.stringify({ records: [id] }));
  run("INSERT INTO learning_items (id, thread_id, turn_id, kind, key, payload, origin, status, result, created_at, updated_at) VALUES ('theirs', ?, ?, 'fact', 'b', ?, 'local', 'accepted', ?, 1, 1)",
    thread, turn, JSON.stringify({ text: 'Another fact', subjects: [id, other], unresolved: [], explicit: true }), JSON.stringify({ records: [other] }));
  // What someone answered under "What next", on this record and on another one about it.
  await call('POST', `/api/records/${id}/guidance/dismiss`, { keys: [`stale:${WORD}:2026-01-01`] });
  await call('POST', `/api/records/${other}/guidance/dismiss`, { keys: [`similar:${id}`, 'empty:body'] });
  await call('POST', `/api/records/${id}/facts`, { label: `Name ${WORD}`, value: `Fact ${WORD}`, quote: `Said ${WORD}` });
  // Another record's fact that was read in this one.
  await call('POST', `/api/records/${other}/facts`, { label: 'Venue', value: 'Town hall', quote: `Quoted ${WORD}` });
  run("UPDATE fact_sources SET kind = 'record', ref = ? WHERE quote = ?", id, `Quoted ${WORD}`);
  return { id, other, thread, hash: input.hash };
}

describe('deleting a record for good', () => {
  test('leaves its text in no table and in no file, and leaves everything else alone', async () => {
    const lumen = start();
    const { id, other, thread, hash } = await everywhere(lumen);
    const original = join(lumen.home.home, 'raw', hash);
    expect(existsSync(original)).toBe(true);
    expect(lumen.tables(WORD)).toEqual(expect.arrayContaining(['records', 'record_versions', 'link_versions', 'raw_extracts', 'learning_items', 'mind_ideas', 'mind_events', 'embeddings', 'meta', 'facts', 'fact_sources']));
    expect(files(lumen.home.home, WORD).length).toBeGreaterThan(0);

    const answers = (record: string) => lumen.app.store.getSetting(`guidance.${record}`);
    expect(answers(id)).toContain(WORD);
    expect(answers(other)).toContain(id);

    const plan = await lumen.plan(id);
    expect(plan).toMatchObject({ title: `Titled ${WORD}`, links: 1, learned: 2, suggestions: 1, facts: 1, search: true, summary: true,
      originals: [{ title: `Original ${WORD}`, shared: false }], chats: [{ id: thread, messages: 1 }] });
    expect(await lumen.erase(id)).toEqual({ ok: true, finished: true, erased: { stamp: expect.any(String), records: [id], chats: [] } });

    expect(lumen.tables(WORD)).toEqual([]);
    // The chat stayed, because nobody chose it. Its source still names the record by ID, and so does the activity log.
    expect(lumen.tables(id).sort()).toEqual(['audit_events', 'chat_turns']);
    expect(answers(id)).toBe(null);
    expect(JSON.parse(answers(other)!)).toEqual({ answers: [{ key: 'empty:body' }] });
    expect(existsSync(original)).toBe(false);
    expect(files(lumen.home.home, WORD)).toEqual([]);
    expect(lumen.app.store.getRecord(other).data.title).toBe('Neighbour');
    expect(lumen.app.db.query('SELECT id, payload FROM learning_items').all()).toEqual([
      { id: 'theirs', payload: JSON.stringify({ text: 'Another fact', subjects: [other], unresolved: [], explicit: true }) }]);
    expect(lumen.app.db.query('SELECT record_id, value FROM facts').all()).toEqual([{ record_id: other, value: 'Town hall' }]);
    expect(lumen.app.audit.verify().valid).toBe(true);
    expect(lumen.app.db.query('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(await lumen.refused('GET', `/api/records/${id}/erase`)).toBe('not_found');
  });

  test('works on a record that was deleted before, and lists those', async () => {
    const lumen = start();
    const id = await note(lumen, `Gone ${WORD}`);
    const { undo } = await lumen.call<{ undo: { id: string; version: number }[] }>('POST', '/api/records/delete', { ids: [id], withUndo: true });
    const list = () => lumen.call<{ total: number; records: DeletedRecord[] }>('GET', '/api/deleted-records');
    expect(await list()).toMatchObject({ total: 1, records: [{ id, title: `Gone ${WORD}`, version: undo[0]!.version }] });
    await lumen.erase(id);
    expect(await list()).toEqual({ total: 0, records: [] });
    expect(lumen.tables(WORD)).toEqual([]);
    expect(await lumen.refused('POST', '/api/records/undo-delete', { items: undo })).toBe('history_deleted_version');
  });

  test('is refused without the list, a confirmation, or when the list changed', async () => {
    const lumen = start();
    const id = await note(lumen, 'Kept');
    const other = await note(lumen, 'Other');
    const path = `/api/records/${id}/erase`;
    const { token } = await lumen.plan(id);
    const stranger = crypto.randomUUID();
    lumen.run("INSERT INTO chat_threads VALUES (?, 'Unrelated', '{\"kind\":\"all\"}', 0, NULL, NULL, 1, 1)", stranger);
    expect(await lumen.refused('POST', path, {})).toBe('data_invalid');
    expect(await lumen.refused('POST', path, { token })).toBe('data_invalid');
    expect(await lumen.refused('POST', path, { token, confirm: 'true' })).toBe('data_invalid');
    expect(await lumen.refused('POST', path, { token: '0'.repeat(64), confirm: true })).toBe('erase_changed');
    expect(await lumen.refused('POST', path, { token: (await lumen.plan(other)).token, confirm: true })).toBe('erase_changed');
    expect(await lumen.refused('POST', path, { token, confirm: true, chats: [stranger] })).toBe('invalid_request');
    expect(await lumen.refused('POST', '/api/records/nobody/erase', { token, confirm: true })).toBe('not_found');
    await lumen.call('PUT', `/api/records/${id}`, { data: { title: 'Kept, edited', body: '' } });
    expect(await lumen.refused('POST', path, { token, confirm: true })).toBe('erase_changed');
    expect(lumen.app.store.getRecord(id).data.title).toBe('Kept, edited');
    expect(lumen.app.db.query('SELECT count(*) AS n FROM chat_threads').get()).toEqual({ n: 1 });
  });

  test('deletes only the chats that were chosen', async () => {
    const lumen = start();
    const id = await note(lumen, `Titled ${WORD}`);
    const chats = ['first', 'second'].map((name) => {
      const thread = crypto.randomUUID();
      lumen.run("INSERT INTO chat_threads VALUES (?, ?, '{\"kind\":\"all\"}', 0, NULL, NULL, 1, 1)", thread, name);
      lumen.run("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, 'Q', ?, '[]', 'p', 'm', 1)",
        crypto.randomUUID(), thread, `About TITLED ${WORD.toUpperCase()}.`);
      return thread;
    });
    expect((await lumen.plan(id)).chats.map((chat) => chat.id).sort()).toEqual([...chats].sort());
    await lumen.erase(id, { chats: [chats[0]] });
    expect(lumen.app.db.query('SELECT id FROM chat_threads').all()).toEqual([{ id: chats[1]! }]);
  });

  test('keeps an original another record was made from', async () => {
    const lumen = start();
    const { id, other, hash } = await everywhere(lumen);
    lumen.run('UPDATE record_versions SET raw_id = (SELECT raw_id FROM record_versions WHERE record_id = ? AND raw_id IS NOT NULL LIMIT 1) WHERE record_id = ?', id, other);
    expect((await lumen.plan(id)).originals).toMatchObject([{ shared: true }]);
    await lumen.erase(id);
    expect(existsSync(join(lumen.home.home, 'raw', hash))).toBe(true);
  });

  test('says which snapshots and backups may still hold it, and backs up only when asked', async () => {
    const lumen = start();
    const id = await note(lumen, `Titled ${WORD}`);
    await lumen.call('POST', '/api/backups');
    await lumen.call('POST', '/api/collections/default-notes/snapshot', { at: Date.now() });
    const { stays } = await lumen.plan(id);
    expect([stays.snapshots.length, stays.backups.length, stays.backupsKept]).toEqual([1, 1, 5]);
    const count = async () => (await lumen.call<{ backups: { name: string }[] }>('GET', '/api/backups')).backups;
    await lumen.erase(id);
    expect((await count()).length).toBe(1);
    const next = await note(lumen, 'Another');
    const { backup } = await lumen.erase(next, { backup: true });
    expect((await count()).map((item) => item.name)).toContain(backup!);
    expect(readFileSync(join(lumen.home.home, 'backups', backup!)).includes('Another')).toBe(false);
  });

  test('a file in a connected folder does not bring it back', async () => {
    const lumen = start();
    const folder = temporaryHome();
    open.push(folder.cleanup);
    mkdirSync(join(folder.home, 'notes'));
    const file = join(folder.home, 'notes', 'finch.md');
    writeFileSync(file, `Text about ${WORD}`);
    await lumen.app.mind.sources.connect([join(folder.home, 'notes')]);
    const scan = () => lumen.app.mind.sources.scan(new AbortController().signal, () => {});
    await scan();
    const { id } = lumen.app.db.query("SELECT record_id AS id FROM mind_files").get() as { id: string };
    expect((await lumen.plan(id)).stays.files).toEqual([{ path: 'finch.md', source: 'notes', uploaded: false }]);
    await lumen.erase(id);
    writeFileSync(file, `Changed text about ${WORD}, longer`);
    await scan();
    expect(lumen.app.db.query("SELECT count(*) AS n FROM records WHERE deleted = 0 AND collection_id = 'library'").get()).toEqual({ n: 0 });
    expect(lumen.tables(WORD)).toEqual([]);
    expect(existsSync(file)).toBe(true);
  });

  test('an answer that was being written meanwhile is not saved', async () => {
    const lumen = start();
    const id = await note(lumen, `Titled ${WORD}`);
    const chats = new ChatStore(lumen.app.store, null as never);
    const thread = await lumen.call<{ id: string }>('POST', '/api/chat', {});
    const { observed, erasures } = chats.forSend(thread.id, { scope: { kind: 'all' }, studio: [], latest: null });
    await lumen.erase(id);
    const late = () => chats.append(thread.id, { question: 'Q', answer: WORD, sources: [], provider: 'p', model: 'm' }, { observed, erasures });
    expect(late).toThrow(expect.objectContaining({ code: 'chat_stale' }));
    expect(lumen.tables(WORD)).toEqual([]);
  });

  test('an original left by a crash is removed at the next start, but not one imported again', async () => {
    const lumen = start();
    const { hash } = await everywhere(lumen);
    const orphan = 'a'.repeat(64);
    const path = join(lumen.home.home, 'raw', orphan);
    writeFileSync(path, WORD);
    lumen.app.store.setSetting('erase.pending', JSON.stringify([orphan, hash]));
    lumen.close();
    const again = start({ home: lumen.home.home, cleanup: () => {} });
    expect(existsSync(path)).toBe(false);
    expect(existsSync(join(lumen.home.home, 'raw', hash))).toBe(true);
    expect(again.app.store.getSetting('erase.pending')).toBeNull();
  });
});

describe('words kept in steps, facts and originals', () => {
  const importText = (lumen: Lumen, collectionId: string, more: object = {}) => lumen.call<{ input: { id: string; hash: string } }>('POST', '/api/data/raw',
    { collectionId, source: 'text', name: `Original ${WORD}`, value: `Imported ${WORD} text`, ...more });
  const fact = (lumen: Lumen, subject: string) => {
    const thread = crypto.randomUUID();
    const turn = crypto.randomUUID();
    lumen.run("INSERT INTO chat_threads VALUES (?, 'Plain', '{\"kind\":\"all\"}', 0, NULL, NULL, 1, 1)", thread);
    lumen.run("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, 'Q', 'A', '[]', 'p', 'm', 1)", turn, thread);
    lumen.run("INSERT INTO learning_items (id, thread_id, turn_id, kind, key, payload, origin, status, created_at, updated_at) VALUES ('f', ?, ?, 'fact', 'k', ?, 'local', 'proposed', 1, 1)",
      thread, turn, JSON.stringify({ text: 'Likes tea in the morning', subjects: [subject], unresolved: [], explicit: true }));
  };
  const steps = (lumen: Lumen) => lumen.call<NextStep[]>('GET', '/api/mind/steps');

  test('1: steps and goals that were dismissed keep no words, before or after', async () => {
    const lumen = start();
    const id = await note(lumen, `Call ${WORD}`);
    lumen.app.mind.profiles.save('me', { goals: `Leave ${WORD} before summer` });
    lumen.app.store.setSetting('mind.brief', JSON.stringify({ text: 'x', questions: [], steps: [`Call ${WORD} about the loan`], model: 'm', ts: Date.now() + 1, records: 1 }));
    lumen.run('UPDATE records SET deleted = 1 WHERE id = ?', id);
    const shown = (await steps(lumen)).filter((step) => step.title.includes(WORD));
    expect(shown.map((step) => step.kind).sort()).toEqual(['goal', 'suggested']);
    for (const { key } of shown) await lumen.call('POST', '/api/mind/steps', { key });
    const kept = () => lumen.app.store.getSetting('mind.dismissed');
    expect(kept()).not.toContain(WORD);
    expect((await steps(lumen)).some((step) => step.title.includes(WORD))).toBe(false);
    // Undo still finds the step it hid.
    await lumen.call('POST', '/api/mind/steps', { key: shown[0]!.key, restore: true });
    expect((await steps(lumen)).some((step) => step.key === shown[0]!.key)).toBe(true);
    await lumen.call('POST', '/api/mind/steps', { key: shown[0]!.key });
    await lumen.erase(id);
    expect(JSON.parse(kept()!)).toEqual([expect.stringMatching(/^goal:me:#/)]);
    await lumen.erase('mind-profile-me');
    expect(kept()).toBeNull();
    expect(lumen.tables(WORD)).toEqual([]);
    expect(files(lumen.home.home, WORD)).toEqual([]);
  });

  test('1: words an older version kept are gone after the next start, and the step stays hidden', async () => {
    const lumen = start();
    lumen.app.mind.profiles.save('me', { goals: `Leave ${WORD} before summer` });
    const { key } = (await steps(lumen)).find((step) => step.kind === 'goal')!;
    lumen.app.store.setSetting('mind.dismissed', JSON.stringify(['overdue:abc', key]));
    lumen.close();
    const again = start({ home: lumen.home.home, cleanup: () => {} });
    expect(again.app.store.getSetting('mind.dismissed')).not.toContain(WORD);
    expect(again.app.store.getSetting('mind.dismissed')).toContain('overdue:abc');
    expect((await steps(again)).some((step) => step.kind === 'goal')).toBe(false);
  });

  test('2: the same original in another dataset is named, and stays', async () => {
    const lumen = start();
    const { input } = await importText(lumen, 'default-notes', { prepare: true, review: false });
    const copy = await importText(lumen, 'default-tasks');
    const { record_id: id } = lumen.app.db.query('SELECT record_id FROM raw_reviews WHERE raw_id = ?').get(input.id) as { record_id: string };
    const plan = await lumen.plan(id);
    expect(plan.originals).toMatchObject([{ id: input.id, shared: false }]);
    expect(plan.stays.originals).toEqual([{ title: `Original ${WORD}`, dataset: 'Tasks' }]);
    await lumen.erase(id);
    expect(lumen.app.db.query('SELECT id FROM raw_inputs').all()).toEqual([{ id: copy.input.id }]);
    expect(existsSync(join(lumen.home.home, 'raw', input.hash))).toBe(true);
  });

  test('3: suggestions between other records lose the words that name it', async () => {
    const lumen = start();
    const [a, b, c, id] = [await note(lumen, 'Alpha'), await note(lumen, 'Beta'), await note(lumen, 'Gamma'), await note(lumen, 'Lan')];
    const idea = (key: string, from: string, to: string, reason: string) =>
      lumen.run('INSERT INTO mind_ideas (id, source_id, target_id, label, reason, created_at) VALUES (?, ?, ?, ?, ?, 1)', key, from, to, 'about', reason);
    idea('names', a, b, 'Both owe LAN money');
    idea('other', b, c, 'Both plan a garden');
    lumen.run("INSERT INTO mind_events (ts, kind, record_id, other_id, detail) VALUES (1, 'linked', ?, ?, 'friends of Lan')", a, b);
    expect((await lumen.plan(id)).suggestions).toBe(1);
    await lumen.erase(id);
    expect(lumen.app.db.query('SELECT id, reason FROM mind_ideas ORDER BY id').all()).toEqual([{ id: 'names', reason: '' }, { id: 'other', reason: 'Both plan a garden' }]);
    expect(lumen.app.db.query("SELECT detail FROM mind_events WHERE kind = 'linked'").get()).toEqual({ detail: null });
  });

  test('3: a reply about connections that was on its way is not kept', async () => {
    const lumen = start();
    await note(lumen, 'Alpha garden', 'Garden plan with roses');
    await note(lumen, 'Beta garden', 'Garden plan with tulips');
    const id = await note(lumen, `Secret ${WORD}`, 'Garden plan and debts');
    const { store, db } = lumen.app;
    store.setSetting('default.ask.provider', 'fake');
    let erase = true;
    const finder = new ConnectionFinder({
      store, relationships: new RelationshipStore(db, store.links), locale: () => 'en',
      generation: {
        describe: () => ({ id: 'fake', label: 'Fake', local: true, defaultModel: 'm', models: [] }),
        workspaceText: async () => {
          if (erase) await lumen.erase(id);
          const pairs = [[1, 2], [1, 3], [2, 3]];
          return { model: 'm', text: JSON.stringify(pairs.map(([from, to]) => ({ from, to, kind: 'connect', confidence: 'clear', label: 'same', reason: `Both are part of Secret ${WORD}` }))) };
        },
      } as never,
    });
    expect(await finder.once(new AbortController().signal)).toMatchObject({ found: 0 });
    expect(lumen.tables(WORD)).toEqual([]);
    expect(neighbours.has(db)).toBe(false);
    // The records that are left still wait, so the next request reads them.
    erase = false;
    expect(finder.backlog().length).toBe(2);
    expect(await finder.once(new AbortController().signal)).toMatchObject({ found: 1 });
    expect(neighbours.has(db)).toBe(true);
  });

  test('4: a fact that was accepted can still be undone when its subject is gone', async () => {
    const lumen = start();
    const subject = await note(lumen, 'Subject person');
    fact(lumen, subject);
    await lumen.call('POST', '/api/learning/items/f/accept', {});
    expect(lumen.app.db.query('SELECT count(*) AS n FROM record_relationships').get()).toEqual({ n: 1 });
    await lumen.erase(subject);
    expect(await lumen.call('POST', '/api/learning/items/f/undo', {})).toMatchObject({ status: 'undone' });
    expect(lumen.app.db.query('SELECT count(*) AS n FROM records WHERE deleted = 0').get()).toEqual({ n: 0 });
  });

  test('4: a chat plan can still be undone when a record it linked to is gone', async () => {
    const lumen = start();
    const { store, db } = lumen.app;
    const links = new RelationshipStore(db, store.links);
    const [old, made] = store.createRecords('default-notes', [{ title: 'Existing' }, { title: 'Made by plan' }]);
    const link = links.create({ sourceId: made!.id, targetId: old!.id, label: 'about', origin: 'suggestion', originRef: 'plan' }).relationship;
    const plan = {
      id: 'plan', draft: { records: [{ ref: 'n1', collectionId: 'default-notes', data: { title: 'Made by plan' } }], links: [{ from: 'n1', to: 'r1', label: 'about' }] },
      result: { records: [{ ref: 'n1', id: made!.id, updatedAt: made!.updatedAt }], links: [{ id: link.id, updatedAt: link.updatedAt }] },
    } as unknown as Plan;
    await lumen.erase(old!.id);
    expect(undoPlan(store, links, plan)).toMatchObject({ keptLinks: 0, keptRecords: 0 });
    expect(store.links.describe(made!.id)).toBeNull();
  });

  test('5: a copy that a killed backup left goes, and one still being written stays', async () => {
    const lumen = start();
    const id = await note(lumen, `Titled ${WORD}`);
    const backups = join(lumen.home.home, 'backups');
    const child = Bun.spawnSync([process.execPath, '-e', '']);
    const leave = (folder: string) => { mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, 'snapshot.db'), WORD); return folder; };
    const old = [join(backups, '.backup-abc123'), join(backups, `.backup-${child.pid}-abc123`), join(lumen.home.home, `.restore-${child.pid}-abc123`)].map(leave);
    const running = leave(join(backups, `.backup-${process.ppid}-abc123`));
    const mine = leave(join(backups, 'my-own-folder'));
    expect(await lumen.erase(id)).toEqual({ ok: true, finished: true, erased: { stamp: expect.any(String), records: [id], chats: [] } });
    expect(old.filter(existsSync)).toEqual([]);
    expect([existsSync(running), existsSync(mine)]).toEqual([true, true]);
    leave(old[0]!);
    lumen.close();
    start({ home: lumen.home.home, cleanup: () => {} });
    expect(existsSync(old[0]!)).toBe(false);
    clearLeftovers(join(lumen.home.home, 'nothing-here'));
  });

  test('6: records that name it are counted after an ordinary delete too', async () => {
    const lumen = start();
    const id = await note(lumen, `Plan ${WORD}`);
    await note(lumen, 'Diary', `See [[plan ${WORD}]] and [[Something else]]`);
    expect((await lumen.plan(id)).stays.mentions).toBe(1);
    await lumen.call('POST', '/api/records/delete', { ids: [id] });
    expect((await lumen.plan(id)).stays.mentions).toBe(1);
  });

  test('7: a Vietnamese name is found however its letters were saved', async () => {
    const lumen = start();
    const thread = crypto.randomUUID();
    lumen.run("INSERT INTO chat_threads VALUES (?, ?, '{\"kind\":\"all\"}', 0, NULL, NULL, 1, 1)", thread, 'Kể về nguyễn hạnh'.normalize('NFD'));
    const id = await note(lumen, 'Nguyễn Hạnh'.normalize('NFC'));
    expect((await lumen.plan(id)).chats.map((chat) => chat.id)).toEqual([thread]);
  });

  test('8: a damaged list of files does not stop the start, and what it named still goes', async () => {
    const lumen = start();
    const { hash } = await everywhere(lumen);
    const orphan = join(lumen.home.home, 'raw', 'a'.repeat(64));
    for (const damaged of ['{oops', '["../../etc"]', '{}']) {
      writeFileSync(orphan, WORD);
      lumen.app.store.setSetting('erase.pending', damaged);
      const again = new Eraser(lumen.home.home, lumen.app.store, new RawStore(lumen.home.home, lumen.app.store));
      expect(again.finish()).toBe(true);
      expect(existsSync(orphan)).toBe(false);
    }
    expect(existsSync(join(lumen.home.home, 'raw', hash))).toBe(true);
    expect(lumen.app.store.getSetting('erase.pending')).toBeNull();
    lumen.app.store.setSetting('erase.pending', '{oops');
    lumen.close();
    expect(start({ home: lumen.home.home, cleanup: () => {} }).app.store.getSetting('erase.pending')).toBeNull();
  });

  test('9: a folder being read meanwhile does not bring the hash of its text back', async () => {
    const lumen = start();
    const folder = temporaryHome();
    open.push(folder.cleanup);
    const notes = join(folder.home, 'notes');
    mkdirSync(notes);
    writeFileSync(join(notes, 'b.md'), `about ${WORD}`);
    await lumen.app.mind.sources.connect([notes]);
    const { signal } = new AbortController();
    await lumen.app.mind.sources.scan(signal, () => {});
    const { id } = lumen.app.db.query('SELECT record_id AS id FROM mind_files').get() as { id: string };
    writeFileSync(join(notes, 'b.md'), `about ${WORD}, longer`);
    const eraser = new Eraser(lumen.home.home, lumen.app.store, new RawStore(lumen.home.home, lumen.app.store));
    let done = false;
    await lumen.app.mind.sources.scan(signal, (current) => {
      if (done || !current.endsWith('b.md')) return;
      done = true;
      eraser.erase(id, { token: eraser.plan(id).token, chats: [], backup: false });
    });
    expect(done).toBe(true);
    expect(lumen.app.db.query('SELECT text_hash, state, reason FROM mind_files').get()).toEqual({ text_hash: null, state: 'skipped', reason: 'mind_deleted' });
  });

  test('suggestions saved on other records go when they may repeat it', async () => {
    const lumen = start();
    const id = await note(lumen, `Titled ${WORD}`);
    const names = ['names it', 'rests on it', 'linked to it', 'has nothing to do with it'];
    const [says, rests, linked, apart] = await Promise.all(names.map((name) => note(lumen, name)));
    await lumen.call('POST', '/api/relationships', { sourceId: linked, targetId: id, label: 'about' });
    const memory = new GuidanceMemory(lumen.app.store);
    const item = (why: string, basis: string[]) => ({ key: 'ai:task:0', section: 'next' as const, kind: 'task', text: 'Call them', why, basis });
    const advise = (on: string, why: string, basis: string[]) => memory.advise(on, { items: [item(why, basis)], questions: [], version: 'v', model: 'm', at: 1 });
    advise(says!, `Because TITLED ${WORD} says so`, [says!]);
    advise(rests!, 'Because of a debt', [id]);
    advise(linked!, 'Because of a debt', [linked!]);
    advise(apart!, 'Because of a garden', [apart!]);
    memory.write(apart!, { ...memory.read(apart!), answers: [{ key: 'ai:ask:1', yes: true, text: `Ask about Titled ${WORD}` }, { key: 'ai:ask:2', text: 'Ask about roses', basis: [apart!] }] });
    expect((await lumen.plan(id)).advice).toBe(4);
    await lumen.erase(id);
    expect([says!, rests!, linked!].map((record) => memory.read(record).advice)).toEqual([undefined, undefined, undefined]);
    expect(memory.read(apart!)).toMatchObject({ advice: { items: [{ why: 'Because of a garden' }] }, answers: [{ key: 'ai:ask:1', yes: true }, { key: 'ai:ask:2', text: 'Ask about roses' }] });
    expect(lumen.tables(WORD)).toEqual([]);
  });
});

describe('words kept in answers, unfinished files and days', () => {
  const again = (lumen: Lumen) => { lumen.close(); return start({ home: lumen.home.home, cleanup: () => {} }); };
  const debt = `How will the 9000 for ${WORD} be repaid?`;

  test('1: a suggestion that was answered loses its words when it rested on the record, and stays hidden', async () => {
    const lumen = start();
    const id = await note(lumen, 'Private matter');
    const [linked, rests, before, apart] = await Promise.all(['Linked', 'Rests on it', 'From an earlier version', 'Apart'].map((title) => note(lumen, title)));
    await lumen.call('POST', '/api/relationships', { sourceId: linked, targetId: id, label: 'about' });
    const memory = new GuidanceMemory(lumen.app.store);
    const answered = (on: string, basis: string[], yes?: true) => {
      memory.advise(on, { items: [{ key: 'ai:ask:0', section: 'next', kind: 'ask', text: debt, why: 'It is open.', basis }], questions: [], version: 'v', model: 'm', at: 1 });
      memory.answer(on, [{ key: 'ai:ask:0', ...(yes && { yes }) }]);
      // A later request replaced the suggestions, so only the answer is left.
      memory.advise(on, { items: [], questions: [], version: 'w', model: 'm', at: 2 });
    };
    answered(linked!, [linked!]);
    answered(rests!, [id], true);
    answered(apart!, [apart!]);
    memory.write(before!, { answers: [{ key: 'ai:ask:0', text: debt }] });
    expect((await lumen.plan(id)).advice).toBe(2);
    await lumen.erase(id);
    expect(memory.read(linked!).answers).toEqual([{ key: 'ai:ask:0' }]);
    expect(memory.read(rests!).answers).toEqual([{ key: 'ai:ask:0', yes: true }]);
    expect(memory.read(before!).answers).toEqual([{ key: 'ai:ask:0' }]);
    // What has nothing to do with it keeps its words.
    expect(memory.read(apart!).answers).toEqual([{ key: 'ai:ask:0', text: debt, basis: [apart!] }]);
  });

  test('2: a damaged list of dismissed steps does not stop the start', () => {
    for (const damaged of ['{oops', '{}', '[1]', 'null']) {
      const lumen = start();
      lumen.app.store.setSetting('mind.dismissed', damaged);
      expect(again(lumen).app.store.getSetting('mind.dismissed')).toBeNull();
    }
  });

  test('3: part of an original that a killed import left goes, and one still being written stays', async () => {
    const lumen = start();
    const raw = join(lumen.home.home, 'raw');
    const id = await note(lumen, 'Original');
    mkdirSync(raw, { recursive: true });
    const [old, fresh] = [0, 1].map(() => join(raw, `.${crypto.randomUUID()}.part`));
    for (const path of [old!, fresh!]) writeFileSync(path, WORD);
    utimesSync(old!, 1, 1);
    await lumen.erase(id);
    expect([old!, fresh!].map((path) => existsSync(path))).toEqual([false, true]);
    utimesSync(fresh!, 1, 1);
    again(lumen);
    expect(existsSync(fresh!)).toBe(false);
  });

  test('4: a day taken from the record is not kept in an answer', async () => {
    const lumen = start();
    const contact = lumen.app.store.createRecords('default-contacts', [{ name: 'Mai Tran' }, { name: 'Lan Vo' }]);
    const event = lumen.app.store.createRecords('default-events', [{ title: "Mai Tran's birthday", start_date: '2026-05-23', end_date: '2026-05-23' }])[0]!;
    const { facts } = await lumen.call<{ facts: { key: string; kind: string }[] }>('GET', `/api/records/${contact[0]!.id}/guidance`);
    const offer = facts.find(({ kind }) => kind === 'birth')!;
    expect(offer.key).toContain('05-23');
    await lumen.call('POST', `/api/records/${contact[0]!.id}/guidance/dismiss`, { keys: [offer.key] });
    const memory = new GuidanceMemory(lumen.app.store);
    memory.write(contact[1]!.id, { answers: [{ key: 'birth:--07-01' }, { key: 'ai:date:2026-05-23' }] });
    await lumen.erase(event.id);
    expect(memory.read(contact[0]!.id).answers).toEqual([]);
    expect(memory.read(contact[1]!.id).answers).toEqual([{ key: 'birth:--07-01' }]);
    expect(lumen.tables('05-23')).toEqual([]);
  });

  test('5: several accepted connections can still be undone when one end is gone', async () => {
    const lumen = start();
    const [a, b, c, d] = await Promise.all(['A1', 'B1', 'C1', 'D1'].map((title) => note(lumen, title)));
    const review = new ReviewService(lumen.app.store, new RelationshipStore(lumen.app.db, lumen.app.store.links));
    for (const [key, from, to] of [['i', a!, b!], ['j', c!, d!]] as const) {
      lumen.run("INSERT INTO mind_ideas (id, source_id, target_id, label, reason, created_at) VALUES (?, ?, ?, 'x', 'r', ?)", key, from, to, Date.now() + 5);
    }
    const { undo } = review.change({ action: 'apply', keys: ['i', 'j'] });
    await lumen.erase(b!);
    expect(review.change(undo!)).toEqual({ changed: 1 });
    expect(lumen.app.db.query("SELECT count(*) AS n FROM record_relationships WHERE status = 'active'").get()).toEqual({ n: 0 });
  });

  test('6: a name is found as a model quotes it', () => {
    const long = `${WORD} ${'long title words '.repeat(12)}end`;
    const found = (name: string, text: string, short = true) => namedIn([name], short)(text);
    expect(found(long, `Both cite ${long.slice(0, 160)}`)).toBe(true);
    expect(found(long, `Both cite ${long.slice(0, 119)}…`)).toBe(true);
    expect(found(`Secret  ${WORD}q`, `Both cite Secret ${WORD}q`)).toBe(true);
    expect(found('李明', '两者都提到李明的债务')).toBe(true);
    // A single letter is part of too many words, and Vietnamese or English words stand apart.
    expect(found('李', '两者都提到李明的债务')).toBe(false);
    expect(found('Lan', 'Both plan a trip')).toBe(false);
    expect(found('Lan', 'Both name Lan.')).toBe(true);
    expect(found('李明', '两者都提到李明的债务', false)).toBe(false);
  });
});

describe('kept by what was merged later', () => {
  test('every window hears what was deleted, by id and never by its words', async () => {
    const lumen = start();
    const erased = async () => (await lumen.call<MindStatus>('GET', '/api/mind/status')).erased;
    const [first, second] = [await note(lumen, `${WORD} plan`), await note(lumen, `${WORD} budget`)];
    const chat = crypto.randomUUID();
    lumen.run("INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, ?, '{\"kind\":\"all\"}', 1, 1)", chat, `About ${WORD} plan`);
    expect(await erased()).toEqual({ stamp: '', records: [], chats: [] });
    await lumen.erase(first, { chats: [chat] });
    const one = await erased();
    expect(one).toEqual({ stamp: expect.stringMatching(/./), records: [first], chats: [chat] });
    await lumen.erase(second);
    const two = await erased();
    expect(two).toMatchObject({ records: [first, second], chats: [chat] });
    expect(two.stamp).not.toBe(one.stamp);
    expect(JSON.stringify(two)).not.toContain(WORD);
  });

  test('numbers and themes in memory go with the record', async () => {
    const lumen = start();
    await Promise.all(['Alpha one', 'Beta two', 'Gamma three'].map((title) => note(lumen, title)));
    const id = await note(lumen, `${WORD} plan`, `${WORD} budget`);
    await note(lumen, 'Other', `${WORD} budget`);
    const event = lumen.app.store.createRecords('default-events', [{ title: 'Rent', start_date: '2026-05-23', end_date: '2026-05-23', repeat: 'DTSTART:20260523\nRRULE:FREQ=WEEKLY' }])[0]!;
    await lumen.call('GET', '/api/mind/overview');
    await lumen.call('GET', '/api/repeats?from=2026-05-01&to=2026-06-30');
    const themes = () => JSON.stringify(kept.get(lumen.app.db)?.values.get('themes') ?? null);
    expect(themes()).toContain(WORD);
    expect([...judged.keys()].some((word) => word.toLowerCase() === WORD)).toBe(true);
    expect([...rules.keys()].join()).toContain('20260523');
    await lumen.erase(id);
    expect(kept.has(lumen.app.db)).toBe(false);
    expect(judged.size).toBe(0);
    expect(rules.size).toBe(0);
    await lumen.erase(event.id);
  });

  test('words of a chat message kept with an answered offer go with the chat, or with the record they name', async () => {
    const lumen = start();
    const id = await note(lumen, WORD);
    const chats = new ChatStore(lumen.app.store, null as never);
    const [gone, stays, removed] = [`About ${WORD}`, 'Plants', 'Rent'].map((title) => {
      const chat = crypto.randomUUID();
      lumen.run("INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, ?, '{\"kind\":\"all\"}', 1, 1)", chat, title);
      return chat;
    });
    const keys = [`${gone}:on the lunar first with a secret`, `${stays}:every monday`, `${stays}:every full moon for ${WORD}`, `${removed}:every friday`, 'deleted-before:every day'];
    await lumen.call('POST', '/api/repeats/answers', { keys });
    const left = async () => (await lumen.call<{ keys: string[] }>('GET', '/api/repeats/answers')).keys;
    chats.remove(removed!);
    expect(await left()).toEqual(keys.slice(0, 3));
    lumen.app.store.setSetting('repeats.answers', JSON.stringify(keys));
    await lumen.erase(id, { chats: [gone!] });
    expect(await left()).toEqual([`${stays}:every monday`]);
    expect(lumen.tables('secret')).toEqual([]);
  });

  test('a damaged list of answered offers does not stop the erasing', async () => {
    const lumen = start();
    const id = await note(lumen, WORD);
    lumen.app.store.setSetting('repeats.answers', '{oops');
    await lumen.erase(id);
    expect(lumen.app.store.getSetting('repeats.answers')).toBeNull();
  });

  test('the names of the person go with their own contact, and stay when another one goes', async () => {
    const lumen = start();
    const [me, other] = lumen.app.store.createRecords('default-contacts', [{ name: 'Mai Tran' }, { name: 'Lan Vo' }]);
    await note(lumen, 'Plan', `Owner: ${WORD}`);
    type Me = { record: { id: string } | null; names: string[] };
    await lumen.call('PUT', '/api/mind/identity', { record: me!.id });
    await lumen.call('PUT', '/api/mind/identity', { names: [WORD] });
    lumen.app.mind.identity.check();
    expect(lumen.tables(WORD)).toContain('mind_ideas');
    await lumen.erase(other!.id);
    expect(await lumen.call<Me>('GET', '/api/mind/identity')).toMatchObject({ record: { id: me!.id }, names: [WORD] });
    await lumen.erase(me!.id);
    expect(await lumen.call<Me>('GET', '/api/mind/identity')).toMatchObject({ record: null, names: [], result: null });
    expect(lumen.tables(WORD).filter((name) => !name.startsWith('record'))).toEqual([]);
  });

  test('a thinking summary that quotes the record goes from later answers of any chat, and the answers stay', async () => {
    const lumen = start();
    const now = Date.now();
    const thread = crypto.randomUUID();
    lumen.run("INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, 'Plants', '{\"kind\":\"all\"}', ?, ?)", thread, now - 90_000, now);
    const turn = (seq: number, at: number, activity: string | null) =>
      lumen.run("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at, activity) VALUES (?, ?, ?, 'Q', ?, '[]', 'p', 'm', ?, ?)",
        `turn-${seq}`, thread, seq, `Answer ${seq}`, at, activity);
    const thought = (summary: string) => JSON.stringify({ mode: 'summary', steps: [], summary, reasoningTokens: 7 });
    // The chat is older than the record and went on after it.
    turn(1, now - 90_000, thought('Before the record'));
    const id = await note(lumen, 'Plan nobody names', `The ${WORD} costs 40`);
    turn(2, Date.now() + 5, thought(`It says the ${WORD} costs 40`));
    turn(3, Date.now() + 6, null);
    turn(4, Date.now() + 7, JSON.stringify({ mode: 'standard', steps: [] }));
    expect(await lumen.plan(id)).toMatchObject({ thoughts: 1, chats: [] });
    await lumen.erase(id);
    expect(lumen.tables(WORD)).toEqual([]);
    const rows = lumen.app.db.query('SELECT answer, activity FROM chat_turns ORDER BY seq').all() as { answer: string; activity: string | null }[];
    expect(rows.map((row) => [row.answer, JSON.parse(row.activity ?? 'null')])).toEqual([
      ['Answer 1', { mode: 'summary', steps: [], summary: 'Before the record', reasoningTokens: 7 }],
      ['Answer 2', { mode: 'summary', steps: [], reasoningTokens: 7 }], ['Answer 3', null], ['Answer 4', { mode: 'standard', steps: [] }]]);
  });
});
