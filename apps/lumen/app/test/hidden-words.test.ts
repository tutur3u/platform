import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { ChangeWriter } from '../src/chat-changes/write';
import { HistoryStore } from '../src/data/history';
import { RelationshipStore } from '../src/db/relationships';
import { LumenError } from '../src/errors';
import { Facts } from '../src/facts/service';
import { bindProject, parseAccess } from '../src/mcp/project';
import { Protocol } from '../src/mcp/protocol';
import { toolset } from '../src/mcp/tools';
import { createPlanRecords } from '../src/plans/write';
import { Ideas } from '../src/review/ideas';
import { readRecords } from '../src/review/records';
import { ReviewService } from '../src/review/service';
import { asWritten, hasHidden, hiddenAnew } from '../src/secrets/hidden';
import { dispatch } from '../src/server/router';
import { ApiError } from '../src/ui/api';
import { enData } from '../src/ui/i18n/en-data';
import { enRecord as en } from '../src/ui/i18n/en-record';
import { viData } from '../src/ui/i18n/vi-data';
import { viRecord as vi } from '../src/ui/i18n/vi-record';
import { putAllBack, putBack } from '../src/ui/lib/put-back';
import { closeAll, open, WIRE } from './fixtures/answer-wire';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); closeAll(); });
/** Invented, and put together so that it stands nowhere as one word. */
const KEY = `sk${'-'}${'Zq7Xw2'.repeat(5)}`;
const BODY = `The lamp is in the hal.\nIts key is ${KEY}.\nMara keeps it.`;
const READ = BODY.replace(`${KEY}.`, '[redacted]');
const PLAIN = 'A sentence that says "[redacted]" by itself.';

type App = ReturnType<typeof openApp>;
type Saved = { id: string; data: Record<string, unknown>; updatedAt: number };
const call = <T>(app: App, method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const refused = async (work: () => unknown) => { try { await work(); } catch (error) { return (error as LumenError).code; } return 'saved'; };

function start() {
  const temp = temporaryHome();
  const options = { keychain: memoryKeychain(), logsPath: ':memory:', fetch: async () => { throw new Error('no'); }, localFetch: async () => { throw new Error('no'); } } as never;
  const app = openApp(temp.home, options);
  cleanups.push(() => { app.close(); temp.cleanup(); });
  const access = parseAccess(['--allow-write']);
  const tools = toolset(access, bindProject(temp.home, access, (action) => action(), options));
  const replies: { id: number; result: { isError?: boolean; content: { text: string }[] } }[] = [];
  const protocol = new Protocol(tools, async (message) => { replies.push(message as never); });
  const mcp = async (name: string, input: object = {}) => {
    const id = replies.length;
    await protocol.receive({ jsonrpc: '2.0', method: 'tools/call', id, params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} }, name: `lumen_${name}`, arguments: input } });
    await protocol.drain();
    return JSON.parse(replies[id]!.result.content[0]!.text);
  };
  const note = (body: string, title = 'Lamp') => asWritten(() => app.store.createRecords('default-notes', [{ title, body }]))[0]!.id;
  const body = (id: string) => app.store.getRecord(id).data.body;
  return { app, mcp, note, body, history: new HistoryStore(app.store) };
}
/** As an older version of the text left it. */
const older = (app: App, id: string, body: string) => asWritten(() => app.store.updateRecord(id, { ...app.store.getRecord(id).data, body }));

describe('what counts as hidden words that are new', () => {
  test('only those at a place where the stored text has none', () => {
    expect(hiddenAnew(READ, BODY)).toBe(true);
    expect(hiddenAnew(READ, '')).toBe(true);
    expect(hiddenAnew(READ, READ)).toBe(false);
    // Something added at the end or the start, cut away there, or edited somewhere else.
    expect(hiddenAnew(`${READ}\nNew: a bulb.`, READ)).toBe(false);
    expect(hiddenAnew(`New: a bulb. ${READ}`, READ)).toBe(false);
    expect(hiddenAnew('Its key is [redacted]', READ)).toBe(false);
    expect(hiddenAnew(READ.replace('lamp', 'big lamp'), READ)).toBe(false);
    // Other words right beside them make it another place: nobody can tell whether it is the same one.
    expect(hiddenAnew(READ.replace('hal.', 'hall.'), READ)).toBe(true);
    expect(hiddenAnew('Another key is [redacted]', READ)).toBe(true);
    expect(hiddenAnew('Its key is [redacted], in the hall', READ)).toBe(true);
    // One stands there already, and a second one takes a real value.
    const two = `${PLAIN}\n${BODY}`;
    expect(hiddenAnew(`${PLAIN}\n${READ}`, two)).toBe(true);
    expect(hiddenAnew('key [redacted] key [redacted] key', 'key [redacted] key')).toBe(true);
    // Capitals, spaces, Markdown's slashes and separately stored accents.
    for (const mark of ['[REDACTED]', '[ redacted ]', '\\[redacted\\]']) expect([mark, hasHidden(mark), hiddenAnew(READ.replace('[redacted]', mark), READ)]).toEqual([mark, true, false]);
    expect(hiddenAnew('Mật khẩu [redacted] nhé'.normalize('NFD'), 'Mật khẩu [redacted] nhé')).toBe(false);
    // A value of nothing but the words can stand for a whole text.
    expect(hiddenAnew('[redacted]', 'An old [redacted] and a new one')).toBe(true);
    expect(hasHidden('The word redacted, and [another].')).toBe(false);
  });

  test('a text with the words and with a key keeps only the same place, and none that could be the key', () => {
    const own = 'The very old key was [redacted] until the month of May.';
    const both = `${own}\nThe key of today is ${KEY} since the month of June.`;
    const [first, second] = both.replace(KEY, '[redacted]').split('\n') as [string, string];
    // The line with the key was taken out as a whole, and the other one stays.
    for (const next of [`${first}\nThe key`, `${first} Good.`]) expect([next, hiddenAnew(next, both)]).toEqual([next, false]);
    for (const next of [second, `${first}\n${second}`, '[redacted]']) expect([next, hiddenAnew(next, both)]).toEqual([next, true]);
    for (const [before, next] of [[`${KEY}\n[redacted]`, '[redacted]'], [`Old key: [redacted]\nKey: ${KEY}`, 'Key: [redacted]'], [`API key: [redacted]\nAPI key: ${KEY}`, 'API key: [redacted]'],
      [`[redacted] (old)\n${KEY}`, '[redacted]'], [`Lamp key [redacted] end\nDoor key ${KEY} end`, 'Door key [redacted] end']] as const) expect([next, hiddenAnew(next, before)]).toEqual([next, true]);
    // The same words on both sides of the two: nobody can tell which one is left.
    const twice = (value: string) => `Here is the key of the lamp: ${value} and it is for the hall.`;
    expect(hiddenAnew(twice('[redacted]'), `${twice('[redacted]')}\n${twice(KEY)}`)).toBe(true);
    // Words after the name of a header are the person's own.
    expect(hiddenAnew('x-api-key: [redacted] for the lamp, and more', 'x-api-key: [redacted] for the lamp')).toBe(false);
  });

  test('a long text is looked at in a moment', () => {
    const long = '[redacted] a '.repeat(8_000);
    const from = performance.now();
    hiddenAnew(`${long}b`, long);
    expect(performance.now() - from).toBeLessThan(2_000);
  });
});

describe('a program over MCP', () => {
  test('cannot write a record back that it read, and hears why', async () => {
    const { app, mcp, note, body } = start();
    const id = note(BODY);
    const read = await mcp('record', { recordId: id });
    expect(read.data.body).toBe(READ);
    const reply = await mcp('record_update', { recordId: id, updatedAt: read.updatedAt, data: { body: read.data.body.replace('hal.', 'hall.') } });
    expect(reply).toEqual({ error: 'text_hidden', reason: en['error.text_hidden'] });
    expect(body(id)).toBe(BODY);
    // Other fields of the same record, and a text that had the words all along.
    expect((await mcp('record_update', { recordId: id, updatedAt: read.updatedAt, data: { title: 'Lamp two' } })).data.title).toBe('Lamp two');
    expect(body(id)).toBe(BODY);
    older(app, id, PLAIN);
    const plain = await mcp('record', { recordId: id });
    expect((await mcp('record_update', { recordId: id, updatedAt: plain.updatedAt, data: { body: `${plain.data.body} And more.` } })).data.body).toBe(`${PLAIN} And more.`);
    const both = `Old key: [redacted]\nKey: ${KEY}`;
    older(app, id, both);
    const mixed = await mcp('record', { recordId: id });
    expect((await mcp('record_update', { recordId: id, updatedAt: mixed.updatedAt, data: { body: 'Key: [redacted]' } })).error).toBe('text_hidden');
    expect(body(id)).toBe(both);
  });

  test('cannot do it with a saved memory either, nor put the words into anything new', async () => {
    const { app, mcp } = start();
    const { revision } = await mcp('studio');
    const { entry } = await mcp('studio_create', { kind: 'memory', title: 'Lamp', body: 'The lamp is in the hal.', revision });
    app.db.query('UPDATE studio_entries SET body = ? WHERE id = ?').run(BODY, entry.id);
    const read = await mcp('studio_entry', { entryId: entry.id });
    const { error } = await mcp('studio_update', { kind: 'memory', title: 'Lamp', entryId: entry.id, revision: read.revision, body: read.entry.body.replace('hal.', 'hall.') });
    expect(error).toBe('text_hidden');
    expect((app.db.query('SELECT body FROM studio_entries WHERE id = ?').get(entry.id) as { body: string }).body).toBe(BODY);
    for (const [name, input] of [['studio_create', { kind: 'memory', title: 'Copy', body: READ, revision: read.revision }], ['record_create', { collectionId: 'default-notes', data: { title: 'Copy', body: READ } }], ['collection_create', { name: 'Key [redacted]', fields: [{ key: 'a', label: 'A', type: 'text' }] }]] as const) expect([name, (await mcp(name, input)).error]).toEqual([name, 'text_hidden']);
    // One that has the words and a key: in doubt it stays as it is, because it has no history.
    const both = `API key: [redacted]\nAPI key: ${KEY}`;
    app.db.query('UPDATE studio_entries SET body = ? WHERE id = ?').run(both, entry.id);
    expect((await mcp('studio_update', { kind: 'memory', title: 'Lamp', entryId: entry.id, revision: read.revision, body: 'API key: [redacted]' })).error).toBe('text_hidden');
    expect((app.db.query('SELECT body FROM studio_entries WHERE id = ?').get(entry.id) as { body: string }).body).toBe(both);
    app.db.query('UPDATE studio_entries SET body = ? WHERE id = ?').run(PLAIN, entry.id);
    expect((await mcp('studio_update', { kind: 'memory', title: 'Lamp', entryId: entry.id, revision: read.revision, body: `${PLAIN} And more.` })).entry.body).toBe(`${PLAIN} And more.`);
  });
});

describe('a person', () => {
  test('may type the words, import a list with them, and copy, move and export what has them', async () => {
    const { app, note, body } = start();
    const id = note(BODY);
    const made = await call<Saved>(app, 'POST', '/api/collections/default-notes/records', { data: { title: 'Mine', body: PLAIN } });
    await call(app, 'PUT', `/api/records/${id}`, { changes: { body: READ }, base: { body: BODY } });
    expect([made.data.body, body(id)]).toEqual([PLAIN, READ]);
    const rows = await call<Saved[]>(app, 'POST', '/api/collections/default-notes/records/bulk', { items: [{ title: 'Row', body: PLAIN }], source: 'import' });
    const copies = await call<Saved[]>(app, 'POST', '/api/records/duplicate', { ids: [made.id] });
    expect([rows[0]!.data.body, copies[0]!.data.body]).toEqual([PLAIN, PLAIN]);
    const moved = await call<{ records: Saved[]; undo: object }>(app, 'POST', '/api/collections/default-tasks/convert', { ids: [made.id], mapping: { title: 'title', details: 'body' }, move: true });
    expect(moved.records[0]!.data.details).toBe(PLAIN);
    expect((await call<Saved[]>(app, 'POST', '/api/records/undo-convert', moved.undo))[0]!.data.body).toBe(PLAIN);
    expect((await call<{ content: string }>(app, 'GET', '/api/collections/default-notes/export?format=json')).content).toContain('[redacted]');
    const profile = await call<object>(app, 'PUT', '/api/mind/profile/me', { name: 'Robin', about: PLAIN });
    expect(JSON.stringify(profile)).toContain('by itself');
  });

  test('is not taken for a model that rewrites a text, or that made one up', async () => {
    const { app, note, body } = start();
    const id = note(BODY);
    expect(await refused(() => call(app, 'PUT', `/api/records/${id}`, { changes: { body: READ }, base: { body: BODY }, source: 'generate', model: 'm' }))).toBe('text_hidden');
    expect(await refused(() => call(app, 'POST', '/api/collections/default-notes/records/bulk', { items: [{ title: 'New', body: READ }], source: 'generate', model: 'm' }))).toBe('text_hidden');
    expect(body(id)).toBe(BODY);
  });
});

test('a file in a folder says what it says, also in its next version', async () => {
  const { app } = start();
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'lumen-hidden-')));
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  const scan = () => app.mind.sources.scan(new AbortController().signal, () => {});
  const texts = () => (app.db.query("SELECT json_extract(data, '$.text') AS text FROM records WHERE collection_id = 'mind-library' AND deleted = 0").all() as { text: string }[]).map(({ text }) => text.trim());
  writeFileSync(join(folder, 'lamp.txt'), 'The lamp is in the hall.');
  await app.mind.sources.connect([folder]);
  await scan();
  expect(texts()).toEqual(['The lamp is in the hall.']);
  // A key in a file is hidden when the file is read, as before.
  writeFileSync(join(folder, 'lamp.txt'), `${BODY} It is new, and longer.`);
  await scan();
  expect(texts()).toEqual([`${READ} It is new, and longer.`]);
});

describe('an import that a model filled in', () => {
  const copying = () => Response.json(WIRE.openai!.whole(JSON.stringify({ fields: { title: 'Lamp', body: READ } })));
  const start = async (over: boolean, value = `${BODY}\nNew.`) => {
    const { app } = await open('openai', copying);
    const [mine] = app.store.createRecords('default-notes', [{ title: 'My lamp', body: BODY }]);
    const reply = await call<{ input: { id: string }; processingError?: string }>(app, 'POST', '/api/data/raw', { collectionId: 'default-notes', source: 'text', value, name: 'Lamp', prepare: true, review: false, provider: 'openai', model: WIRE.openai!.model, ...(over && { recordId: mine!.id }) });
    const { reviews } = await call<{ reviews: { id: string; state: string }[] }>(app, 'GET', `/api/data/raw/${reply.input.id}`);
    const bodies = () => app.store.listRecords('default-notes').records.map(({ data }) => data.body).filter((body) => String(body).startsWith('The lamp'));
    return { app, reply, reviews, bodies, mine: mine!.id };
  };

  test('waits for the person and says why, and a new record is then theirs to add', async () => {
    const { app, reply, reviews, bodies } = await start(false);
    expect([reply.processingError, reviews.map(({ state }) => state), bodies()]).toEqual(['data_hidden_draft', ['review'], [BODY]]);
    await call(app, 'POST', `/api/data/reviews/${reviews[0]!.id}/accept`, {});
    expect(bodies().toSorted()).toEqual([BODY, READ].toSorted());
  });

  test('never goes over a record that is there, until the words are taken out', async () => {
    const { app, reply, reviews, bodies, mine } = await start(true);
    expect([reply.processingError, bodies()]).toEqual(['data_hidden_draft', [BODY]]);
    const accept = (body: object) => call(app, 'POST', `/api/data/reviews/${reviews[0]!.id}/accept`, body);
    expect(await refused(() => accept({}))).toBe('data_hidden_over');
    expect(bodies()).toEqual([BODY]);
    await accept({ data: { title: 'Lamp', body: BODY.replace('hal.', 'hall.') } });
    expect(app.store.getRecord(mine).data.body).toBe(BODY.replace('hal.', 'hall.'));
  });

  test('is saved as a new record when its own text says the words, and still replaces nothing in one that is there', async () => {
    const { reply, bodies } = await start(false, `${READ}\nNew.`);
    expect([reply.processingError, bodies().toSorted()]).toEqual([undefined, [BODY, READ].toSorted()]);
    const over = await start(true, `${READ}\nNew.`);
    expect([over.reply.processingError, over.reviews.map(({ state }) => state), over.bodies()]).toEqual(['data_hidden_draft', ['review'], [BODY]]);
    expect(await refused(() => call(over.app, 'POST', `/api/data/reviews/${over.reviews[0]!.id}/accept`, {}))).toBe('data_hidden_over');
    expect(over.bodies()).toEqual([BODY]);
    // The words elsewhere in the text do not stand for its key, and a new record waits as well.
    const mixed = await start(false, `${BODY}\nThe old one was [redacted] in May.`);
    expect([mixed.reply.processingError, mixed.bodies()]).toEqual(['data_hidden_draft', [BODY]]);
  });

  test('without a model replaces nothing either, and fills a field that is empty', async () => {
    const { app } = await open('openai', copying);
    const [full, empty] = app.store.createRecords('default-notes', [{ title: 'Lamp', body: BODY }, { title: 'Lamp', body: null }]);
    const go = (recordId: string, text = READ) => call<{ processingError?: string }>(app, 'POST', '/api/data/raw', { collectionId: 'default-notes', source: 'text', value: JSON.stringify({ title: 'Lamp', body: text }), name: 'Lamp', prepare: true, review: false, provider: 'sample', recordId });
    expect([(await go(full!.id)).processingError, app.store.getRecord(full!.id).data.body]).toEqual(['data_hidden_draft', BODY]);
    // Another text, because the same one is not added twice.
    const second = await go(empty!.id, `${READ} So it is.`);
    expect([second.processingError, hasHidden(String(app.store.getRecord(empty!.id).data.body))]).toEqual([undefined, true]);
  });
});

describe('a chat', () => {
  test('cannot save the words with a card that changes or adds a record, or with a plan', async () => {
    const { app, note, body } = start();
    const relationships = new RelationshipStore(app.db, app.store.links);
    const writer = new ChangeWriter(app.store, relationships);
    const id = note(BODY);
    const notes = () => app.store.getCollection('default-notes').count;
    const card = (ops: Parameters<typeof writer.apply>[0]) => refused(() => app.db.transaction(() => writer.apply(ops, 'item', 'turn'))());
    expect(await card([{ op: 'set', recordId: id, fields: [{ key: 'body', before: BODY, after: READ }] }])).toBe('text_hidden');
    expect(await card([{ op: 'create', collectionId: 'default-notes', data: { title: 'Copy', body: READ } }])).toBe('text_hidden');
    const draft = { records: [{ ref: 'n1', collectionId: 'default-notes', data: { title: 'Copy', body: READ } }], links: [] };
    expect(await refused(() => createPlanRecords(app.store, relationships, { model: 'm' } as never, draft as never, { existing: [], datasets: [], titles: [] } as never))).toBe('text_hidden');
    expect([body(id), notes()]).toEqual([BODY, 1]);
  });
});

describe('facts', () => {
  test('a suggested value with the words is not taken over, and a person may still say them', async () => {
    const { app } = start();
    const contact = app.store.createRecords('default-contacts', [{ name: 'Mara', phone: `Door ${KEY}` }])[0]!.id;
    const facts = new Facts(app.store);
    const [fact] = facts.add(contact, { field: 'phone' }).facts;
    app.db.query(`INSERT INTO facts (id, record_id, field, label, value, learned_at, state, replaces, actor, model, updated_at) VALUES ('s', ?, 'phone', 'Phone', 'Door [redacted]', 5, 'suggested', ?, 'model', 'm', 5)`).run(contact, fact!.id);
    const answer = (say: string) => facts.answer('s', { answer: say, seen: 5, fact: fact!.updatedAt });
    for (const say of ['accept', 'both']) expect([say, await refused(() => answer(say))]).toEqual([say, 'text_hidden']);
    expect(app.store.getRecord(contact).data.phone).toBe(`Door ${KEY}`);
    facts.act(fact!.id, { action: 'update', seen: fact!.updatedAt, value: 'Says [redacted]' });
    expect(app.store.getRecord(contact).data.phone).toBe('Says [redacted]');
  });

  test('two records become one only without the words in place of a value', async () => {
    const { app, note, body } = start();
    const [a, b] = [note(BODY), note(PLAIN, 'Lamp ')];
    const { records } = readRecords(app.store);
    new Ideas(app.store).add({ kind: 'duplicate', confidence: 'clear', source: a, target: b, label: 'same as', reason: 'Both are lamps.', hashes: [records.get(a)!.hash, records.get(b)!.hash] });
    const review = new ReviewService(app.store, new RelationshipStore(app.db, app.store.links));
    const [pair] = review.report().items;
    const keep = pair!.left.id === a ? 'left' : 'right';
    expect(await refused(() => review.change({ action: 'consolidate', keys: [pair!.key], keep, copy: ['body'] }))).toBe('text_hidden');
    expect(body(a)).toBe(BODY);
  });
});

describe('going back', () => {
  test('an older value is in the history and comes back whole, and the activity has no Undo for it', async () => {
    const { app, note, body, history } = start();
    const id = note(BODY);
    older(app, id, READ);
    const [now, before] = history.list(id).versions;
    await call(app, 'POST', `/api/records/${id}/history/restore`, { id: before!.id, expect: now!.id });
    expect(body(id)).toBe(BODY);
    const { events } = await call<{ events: { undoable: boolean }[] }>(app, 'GET', '/api/mind/timeline?whole=1&limit=200');
    expect(events.some(({ undoable }) => undoable)).toBe(false);
  });

  test('to a version with the words asks first where there is a real value now', async () => {
    const { app, note, body, history } = start();
    const id = note(READ);
    older(app, id, BODY);
    const [now, before] = history.list(id).versions;
    const back = (sure = '') => call(app, 'POST', `/api/records/${id}/history/restore${sure}`, { id: before!.id, expect: now!.id });
    expect(await refused(() => back())).toBe('restore_hidden');
    expect(body(id)).toBe(BODY);
    await back('?hidden=yes');
    expect(body(id)).toBe(READ);
    // Nothing is asked where nothing is lost: an empty field, the same words, or a record that was deleted.
    app.store.updateRecord(id, { title: 'Lamp', body: null });
    const [empty, full] = history.list(id).versions;
    await call(app, 'POST', `/api/records/${id}/history/restore`, { id: full!.id, expect: empty!.id });
    expect(body(id)).toBe(READ);
    const gone = await call<{ undo: object }>(app, 'POST', '/api/records/delete', { ids: [id], withUndo: true });
    await call(app, 'POST', '/api/records/undo-delete', { items: gone.undo });
    expect(body(id)).toBe(READ);
  });

  test('the Undo of a chat change and of a filled profile ask too', async () => {
    const { app, note, body } = start();
    const writer = new ChangeWriter(app.store, new RelationshipStore(app.db, app.store.links));
    const id = note(READ);
    const { made } = app.db.transaction(() => writer.apply([{ op: 'set', recordId: id, fields: [{ key: 'body', before: READ, after: 'The key is in the drawer.' }] }], 'item', 'turn'))();
    expect(await refused(() => app.db.transaction(() => writer.undo(made))())).toBe('restore_hidden');
    expect(body(id)).toBe('The key is in the drawer.');
    asWritten(() => app.db.transaction(() => writer.undo(made))());
    expect(body(id)).toBe(READ);
    app.mind.profiles.save('me', { name: 'Robin' });
    await call(app, 'POST', '/api/profile/fill/accept', { items: [{ field: 'goals', text: 'Fix the lamp', before: '' }] });
    app.store.setSetting('profile.fill.previous', app.store.getSetting('profile.fill.previous')!.replace('"before":""', `"before":${JSON.stringify(READ)}`));
    expect(await refused(() => call(app, 'POST', '/api/profile/fill/undo', { fields: ['goals'] }))).toBe('restore_hidden');
    await call(app, 'POST', '/api/profile/fill/undo?hidden=yes', { fields: ['goals'] });
    expect(app.mind.profiles.get('me').goals).toBe(READ);
  });

  test('the window asks once, and does nothing after a no', async () => {
    const paths: string[] = [];
    const real = globalThis.fetch;
    cleanups.push(() => { globalThis.fetch = real; });
    globalThis.fetch = (async (path: string) => { paths.push(path); return path.endsWith('?hidden=yes') ? Response.json({ ok: true }) : Response.json({ error: 'restore_hidden' }, { status: 409 }); }) as never;
    const go = (yes: boolean) => putBack<{ ok: true }>(((key: string) => key) as never, '/back', { id: 1 }, async () => yes);
    expect(await go(true)).toEqual({ ok: true });
    expect(paths).toEqual(['/back', '/back?hidden=yes']);
    const no = await go(false).catch((error) => error);
    expect([no instanceof ApiError, no.code, paths.length]).toEqual([true, 'restore_kept', 3]);
  });

  test('what goes back in several requests is looked at first, asked about once, and a no changes nothing', async () => {
    const paths: string[] = [];
    const real = globalThis.fetch;
    cleanups.push(() => { globalThis.fetch = real; });
    globalThis.fetch = (async (path: string, { body }: { body: string }) => { paths.push(`${path} ${body}`); return Response.json(path.endsWith('/look') ? { asks: body === '2' } : { ok: true }); }) as never;
    const go = (parts: number[], yes: boolean) => { let asked = 0; paths.length = 0; return putAllBack(((key: string) => key) as never, '/back', parts, async () => { asked += 1; return yes; }).then(() => 'done', (error) => error.code).then((end) => [end, asked, ...paths]); };
    expect(await go([1, 2, 3], false)).toEqual(['restore_kept', 1, '/back/look 1', '/back/look 2']);
    expect(await go([1, 2, 3], true)).toEqual(['done', 1, '/back/look 1', '/back/look 2', '/back?hidden=yes 1', '/back?hidden=yes 2', '/back?hidden=yes 3']);
    expect(await go([1, 3], false)).toEqual(['done', 0, '/back/look 1', '/back/look 3', '/back 1', '/back 3']);
  });
});

test('every reason is said in both languages', () => {
  for (const key of ['restore.hidden', 'restore.anyway', 'error.restore_hidden', 'error.restore_kept', 'error.text_hidden'] as const) expect([key, Boolean(en[key] && vi[key]) && en[key] !== vi[key]]).toEqual([key, true]);
  for (const key of ['data.hiddenDraft', 'data.hiddenOver', 'error.data_hidden_draft', 'error.data_hidden_over'] as const) expect([key, Boolean(enData[key] && viData[key]) && enData[key] !== viData[key]]).toEqual([key, true]);
});
