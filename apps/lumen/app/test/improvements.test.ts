import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ErasePlan } from '../src/data/erase-types';
import { RelationshipStore } from '../src/db/relationships';
import { LumenError } from '../src/errors';
import { newRun } from '../src/mind/improvements';
import type { Improved, ImprovedLink, ImprovementRun, ImproveSummary, MindEvent, MindStatus, Source } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

type Seen = { n: number; title: string };
type Asked = { provider: string; charged?: (cost: number | null, about: number | null) => void };
let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let asked: Asked[];
let pairs: [string, string, object?][];
let cost: [number | null, number | null];
let now: number;

/** Stands in for a model: it links the titles in `pairs` whenever both are in the request, and says what that cost. */
function open() {
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: async (url) =>
    Response.json({ models: new URL(url instanceof Request ? url.url : url).pathname === '/api/tags' ? [{ name: 'small' }] : [] }) });
  Object.assign(app.mind, { now: () => now });
  Object.assign(app.generation, { workspaceText: async (request: Asked & { system: string; prompt: string }) => {
    asked.push(request);
    request.charged?.(...cost);
    if (!request.system.includes('suggestions')) return { text: '{"summary": "A harbour.", "steps": []}', model: 'gemini-test' };
    const records = request.prompt.slice(request.prompt.indexOf('\nRecords:\n') + 10).split('\n').map((line) => JSON.parse(line) as Seen);
    const n = (title: string) => records.find((record) => record.title === title)?.n;
    return { model: 'gemini-test', text: JSON.stringify({ suggestions: pairs.flatMap(([a, b, extra]) => n(a) && n(b)
      ? [{ kind: 'connect', from: n(a), to: n(b), label: 'is part of', reason: `${a} names ${b}.`, confidence: 'clear', ...extra }] : []) }) };
  } });
}
beforeEach(() => {
  data = temporaryHome();
  [asked, pairs, cost, now] = [[], [], [0, 0], Date.now()];
  open();
  app.store.setSetting('default.ask.provider', 'google');
  app.store.setSetting('default.ask.model', 'gemini-test');
});
afterEach(() => { app.close(); data.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const refused = async (work: Promise<unknown>) => { try { await work; } catch (error) { if (error instanceof LumenError) return error.code; throw error; } return 'accepted'; };
const notes = (...titles: string[]) => app.store.createRecords('default-notes', titles.map((title) => ({ title, body: `About ${title}.` }))).map(({ id }) => id);
const runs = async (before?: number) => (await call<{ runs: ImprovementRun[]; more: boolean }>('GET', `/api/improve/runs${before ? `?before=${before}` : ''}`));
const active = () => (app.db.query("SELECT count(*) AS n FROM record_relationships WHERE status = 'active'").get() as { n: number }).n;
const undoLink = ({ id, link, revision }: ImprovedLink) => call('POST', `/api/improve/links/${id}/undo`, { link, seen: revision });
const undoRun = (id: string) => call<Improved>('POST', `/api/improve/runs/${id}/undo`);
const erase = async (id: string) => call('POST', `/api/records/${id}/erase`, { token: (await call<ErasePlan>('GET', `/api/records/${id}/erase`)).token, confirm: true });
const passes = async () => { await app.mind.run(true); await app.mind.run(true); await app.mind.run(true); };

/** One run in which Lumen made three links by itself. */
async function linked() {
  const ids = notes('Crane', 'Harbour', 'Ferry', 'Tides');
  pairs = [['Crane', 'Harbour'], ['Ferry', 'Harbour'], ['Tides', 'Harbour']];
  await call('PUT', '/api/mind/settings', { ai: true, autonomy: 'clear' });
  await passes();
  const run = (await runs()).runs.find((item) => item.total)!;
  expect(run).toMatchObject({ total: 3, undoable: 3 });
  const [crane, harbour, ferry, tides] = ids as [string, string, string, string];
  return { run, crane, harbour, ferry, tides, of: (title: string) => run.links.find((link) => link.record!.title === title)! };
}

test('nothing changes for someone who changed nothing: no model reads, links wait for a yes, and a day costs at most one dollar', async () => {
  notes('Crane', 'Harbour');
  await passes();
  expect(asked).toEqual([]);
  expect(app.mind.settings()).toMatchObject({ ai: false, autonomy: 'ask', aiDailyUsd: 1 });
  expect(await runs()).toEqual({ runs: [], more: false });
  pairs = [['Crane', 'Harbour']];
  await call('PUT', '/api/mind/settings', { ai: true });
  await passes();
  expect(active()).toBe(0);
  expect(await call<ImproveSummary>('GET', '/api/improve')).toMatchObject({ waiting: { connect: 1, duplicate: 0, verify: 0, facts: 0 }, facts: [], factRecords: 0 });
});

test('what was added and not saved yet waits too, until it is answered', async () => {
  const waiting = async () => (await call<ImproveSummary>('GET', '/api/improve')).waiting;
  const { input: { id } } = await call<{ input: { id: string } }>('POST', '/api/data/raw', { source: 'text', name: 'Tides', value: 'High water at noon.', collectionId: 'default-notes' });
  const inputs = (await waiting()).inputs;
  const answer = (state: string) => app.db.query("INSERT INTO raw_reviews SELECT ?, ?, NULL, ?, '{}', '[]', '{}', 0, '', NULL, 0, 1").run(crypto.randomUUID(), id, state);
  answer('review');
  expect((await waiting()).inputs).toBe(1);
  answer('discarded');
  expect((await waiting()).inputs).toBe(0);
  expect(inputs).toBe(0);
});

test('a run says which model read what, and which links it made from which records and why', async () => {
  const { run, of } = await linked();
  expect(run.id).toStartWith('run-');
  expect(run.steps).toContainEqual({ kind: 'suggested', count: expect.any(Number), detail: 'gemini-test' });
  expect(of('Crane')).toMatchObject({ state: 'made', record: { title: 'Crane' }, other: { title: 'Harbour' }, label: 'is part of', reason: 'Crane names Harbour.' });
  expect((await call<{ links: ImprovedLink[] }>('GET', `/api/improve/runs/${run.id}`)).links).toEqual(run.links);
});

test('one link is taken back as it was seen, is not made or suggested again, and can also be one the person renamed', async () => {
  const { of } = await linked();
  await undoLink(of('Crane'));
  expect(active()).toBe(2);
  expect(await refused(undoLink(of('Crane')))).toBe('learning_stale');
  const { relationship_id: id } = app.db.query('SELECT relationship_id FROM mind_events WHERE id = ?').get(of('Ferry').id) as { relationship_id: string };
  await call('PATCH', `/api/relationships/${id}`, { label: 'lands at' });
  // It looks different now, so the button of the old page does nothing.
  expect(await refused(undoLink(of('Ferry')))).toBe('learning_stale');
  const again = (await runs()).runs.find((run) => run.total)!.links;
  expect(again.map((link) => [link.record!.title, link.state])).toEqual(expect.arrayContaining([['Crane', 'undone'], ['Ferry', 'changed'], ['Tides', 'made']]));
  await undoLink(again.find((link) => link.state === 'changed')!);
  expect(active()).toBe(1);
  await call('PUT', '/api/mind/settings', { autonomy: 'all' });
  await passes();
  expect(active()).toBe(1);
  expect((await call<ImproveSummary>('GET', '/api/improve')).waiting.connect).toBe(0);
});

test('undoing a run keeps what the person changed, says how many went and stayed, and works when records were deleted', async () => {
  const { run, of, ferry } = await linked();
  const { relationship_id: id } = app.db.query('SELECT relationship_id FROM mind_events WHERE id = ?').get(of('Crane').id) as { relationship_id: string };
  await call('PATCH', `/api/relationships/${id}`, { label: 'stands in' });
  const { undo } = await call<{ undo: object[] }>('POST', '/api/records/delete', { ids: [ferry], withUndo: true });
  expect((await runs()).runs.find((item) => item.id === run.id)!.links.find((link) => link.id === of('Ferry').id)).toEqual({ id: of('Ferry').id, state: 'gone', record: null, other: null, label: '', reason: null, link: null, revision: 0 });
  expect(await undoRun(run.id)).toEqual({ undone: 1, kept: 1, gone: 1 });
  // The record comes back without the link.
  await call('POST', '/api/records/undo-delete', { items: undo });
  expect(app.db.query("SELECT label FROM record_relationships WHERE status = 'active'").all()).toEqual([{ label: 'stands in' }]);
  expect(await undoRun(run.id)).toEqual({ undone: 0, kept: 1, gone: 0 });
  await passes();
  expect(active()).toBe(1);
  // Each one taken back is on the timeline.
  expect((await call<{ events: MindEvent[] }>('GET', '/api/mind/timeline?kind=unlinked')).events).toHaveLength(1);
});

test('a renamed link of a deleted record is the person\'s and stays with it', async () => {
  const { run, of, crane } = await linked();
  const { relationship_id: id } = app.db.query('SELECT relationship_id FROM mind_events WHERE id = ?').get(of('Crane').id) as { relationship_id: string };
  await call('PATCH', `/api/relationships/${id}`, { label: 'stands in' });
  await call('POST', '/api/records/delete', { ids: [crane] });
  expect(await undoRun(run.id)).toEqual({ undone: 2, kept: 1, gone: 0 });
  expect(app.db.query('SELECT status FROM record_relationships WHERE id = ?').get(id)).toEqual({ status: 'active' });
});

test('a link follows its record into another dataset, and undoing the run takes it back there', async () => {
  const { run, crane } = await linked();
  const { id: to } = app.store.createCollection({ name: 'Machines', fields: [{ key: 'name', label: 'Name', type: 'text', required: true }] });
  await call('POST', `/api/collections/${to}/convert`, { ids: [crane], mapping: { name: 'title' }, move: true });
  const moved = (await runs()).runs.find((item) => item.id === run.id)!.links.find((link) => link.record?.title === 'Crane')!;
  expect(moved).toMatchObject({ record: { collectionId: to }, other: { title: 'Harbour' }, reason: 'Crane names Harbour.' });
  const { undone, gone } = await undoRun(run.id);
  expect([undone, gone]).toEqual([3, 0]);
  expect(active()).toBe(0);
});

/** Links Lumen made, some changed by the person, whose records then move to other datasets. */
async function moving() {
  const all = await linked();
  const made = (id: string) => app.store.createCollection({ name: id, fields: [{ key: 'name', label: 'Name', type: 'text', required: true }] }).id;
  const datasets = [made('Machines'), made('Places')];
  const relation = (title: string) => (app.db.query('SELECT relationship_id AS id FROM mind_events WHERE id = ?').get(all.of(title).id) as { id: string }).id;
  const move = async (id: string, to = 0, field = 'title') => {
    const { records: [record], undo } = await call<{ records: { id: string }[]; undo: object }>('POST', `/api/collections/${datasets[to]}/convert`, { ids: [id], mapping: { name: field }, move: true });
    return { id: record!.id, undo };
  };
  const now = async () => (await runs()).runs.find((item) => item.id === all.run.id)!;
  const link = async (title: string) => (await now()).links.find((item) => item.id === all.of(title).id)!;
  const rename = (id: string, label = 'stands in') => call('PATCH', `/api/relationships/${id}`, { label });
  const labels = () => (app.db.query(`SELECT r.label FROM record_relationships r JOIN records a ON a.id = r.source_id AND a.deleted = 0 JOIN records b ON b.id = r.target_id AND b.deleted = 0
    WHERE r.status = 'active' ORDER BY r.label`).all() as { label: string }[]).map((row) => row.label);
  return { ...all, relation, move, now, link, rename, labels };
}

for (const older of [false, true]) test(`a link the person changed is still theirs after a move${older ? ' made by an earlier build' : ''}`, async () => {
  const { run, crane, relation, move, now, link, rename, labels } = await moving();
  await rename(relation('Crane'));
  await move(crane);
  if (older) app.db.query('UPDATE record_relationships SET updated_at = created_at WHERE id != ? AND label = ?').run(relation('Crane'), 'stands in');
  expect(await link('Crane')).toMatchObject({ state: 'changed', label: 'stands in', record: { title: 'Crane' } });
  expect((await now()).undoable).toBe(2);
  expect(await undoRun(run.id)).toEqual({ undone: 2, kept: 1, gone: 0 });
  expect(labels()).toEqual(['stands in']);
});

test('a link the person removed and brought back is still theirs after the other record moved', async () => {
  const { run, harbour, relation, move, now, link, labels } = await moving();
  await call('DELETE', `/api/relationships/${relation('Crane')}`);
  await call('POST', `/api/relationships/${relation('Crane')}/restore`);
  await move(harbour);
  expect((await link('Crane')).state).toBe('changed');
  expect((await link('Ferry')).state).toBe('made');
  expect((await now()).undoable).toBe(2);
  expect(await undoRun(run.id)).toEqual({ undone: 2, kept: 1, gone: 0 });
  expect(labels()).toEqual(['is part of']);
});

test('a link renamed between two moves is still theirs, also when an earlier build made the moves', async () => {
  const { run, crane, relation, move, now, link, rename, labels } = await moving();
  const first = await move(crane);
  const { id } = app.db.query("SELECT id FROM record_relationships WHERE source_id = ? AND status = 'active'").get(first.id) as { id: string };
  await rename(id);
  expect((await link('Crane')).state).toBe('changed');
  await move(first.id, 1, 'name');
  for (const older of [false, true]) {
    if (older) app.db.query('UPDATE record_relationships SET updated_at = created_at WHERE id NOT IN (?, ?) AND label = ?').run(id, relation('Crane'), 'stands in');
    expect((await link('Crane')).state).toBe('changed');
    expect((await now()).undoable).toBe(2);
  }
  expect(await undoRun(run.id)).toEqual({ undone: 2, kept: 1, gone: 0 });
  expect(labels()).toEqual(['stands in']);
});

test('a link renamed on a moved record stays when the move is taken back and done again, and Undo takes only the link it names', async () => {
  const { run, crane, relation, move, now, link, rename, labels } = await moving();
  const first = await move(crane);
  const { id } = app.db.query("SELECT id FROM record_relationships WHERE source_id = ? AND status = 'active'").get(first.id) as { id: string };
  await rename(id);
  await call('POST', '/api/records/undo-convert', first.undo);
  expect(labels()).toEqual(['is part of', 'is part of', 'is part of', 'stands in']);
  const second = await move(crane);
  expect(await link('Crane')).toMatchObject({ state: 'changed', label: 'is part of' });
  expect((await now()).undoable).toBe(2);
  await undoLink(await link('Crane'));
  expect(labels()).toEqual(['is part of', 'is part of', 'stands in']);
  expect(await link('Crane')).toMatchObject({ state: 'undone', label: 'is part of' });
  // Lumen's own row went too, the person's stays.
  await call('POST', '/api/records/undo-convert', second.undo);
  expect(labels()).toEqual(['is part of', 'is part of', 'stands in']);
  expect(app.db.query('SELECT status FROM record_relationships WHERE id = ?').get(relation('Crane'))).toEqual({ status: 'removed' });
  expect(await undoRun(run.id)).toMatchObject({ undone: 2, gone: 0 });
  expect(labels()).toEqual(['stands in']);
});

test('a link renamed on a moved record stays after the move was taken back and that record deleted for good', async () => {
  const { run, crane, move, link, rename, labels } = await moving();
  const first = await move(crane);
  await rename((app.db.query("SELECT id FROM record_relationships WHERE source_id = ? AND status = 'active'").get(first.id) as { id: string }).id);
  await call('POST', '/api/records/undo-convert', first.undo);
  await erase(first.id);
  await move(crane);
  // Nothing but its name says that it is the person's.
  expect((await link('Crane')).state).toBe('changed');
  expect(await undoRun(run.id)).toEqual({ undone: 2, kept: 1, gone: 0 });
  expect(labels()).toContain('stands in');
});

test('Undo on a page that is out of date takes no link the page did not name', async () => {
  const { crane, move, link, rename, labels } = await moving();
  const first = await move(crane);
  const carried = (record: string, label: string) => (app.db.query("SELECT id FROM record_relationships WHERE source_id = ? AND label = ? AND status = 'active'").get(record, label) as { id: string }).id;
  await rename(carried(first.id, 'is part of'));
  await call('POST', '/api/records/undo-convert', first.undo);
  const second = await move(crane);
  const old = await link('Crane');
  // In another window. Both copies of the move have the same revision.
  await rename(carried(second.id, 'is part of'), 'near');
  const before = labels();
  expect(await refused(undoLink(old))).toBe('learning_stale');
  expect(labels()).toEqual(before);
  expect(labels()).toEqual(['is part of', 'is part of', 'near', 'stands in']);
});

test('a link Lumen makes again after a move belongs to the later run, and undoing the first run leaves it', async () => {
  const { run, crane, harbour, move, link, now } = await moving();
  await undoLink(await link('Crane'));
  const first = await move(crane);
  // As a later pass does it.
  const again = newRun();
  const made = new RelationshipStore(app.db, app.store.links).create({ sourceId: first.id, targetId: harbour, label: 'is part of', origin: 'suggestion', originRef: 'autopilot' }).relationship;
  app.mind.timeline.add({ kind: 'linked', sourceId: again, recordId: first.id, otherId: harbour, relationshipId: made.id });
  const second = await move(first.id, 1, 'name');
  expect((await link('Crane')).state).toBe('undone');
  expect((await now()).undoable).toBe(2);
  expect(await undoRun(run.id)).toEqual({ undone: 2, kept: 0, gone: 0 });
  expect(active()).toBe(2);
  // One undone before does not count as a link to a deleted record, however often it is asked.
  await call('POST', '/api/records/delete', { ids: [second.id] });
  for (let i = 0; i < 2; i += 1) expect(await undoRun(run.id)).toEqual({ undone: 0, kept: 0, gone: 0 });
  expect(await undoRun(again)).toEqual({ undone: 0, kept: 0, gone: 1 });
  // Of two links between the same records nobody can tell whose the row out of sight is, so it stays.
  expect(active()).toBe(1);
});

test('a link undone before a move says so after it, and one undone after a move stays away when the move is taken back', async () => {
  const { run, crane, ferry, relation, move, link, rename, labels } = await moving();
  await undoLink(await link('Crane'));
  await move(crane);
  expect(await link('Crane')).toMatchObject({ state: 'undone', record: { title: 'Crane' }, other: { title: 'Harbour' }, label: 'is part of' });
  await rename(relation('Ferry'), 'lands at');
  const { undo } = await move(ferry);
  await undoLink(await link('Ferry'));
  expect((await link('Ferry')).state).toBe('undone');
  await call('POST', '/api/records/undo-convert', undo);
  expect(labels()).toEqual(['is part of']);
  expect(await undoRun(run.id)).toEqual({ undone: 1, kept: 0, gone: 0 });
});

test('taking a move back, bringing a record back and its time line do not notice that a carried link was changed before', async () => {
  const { crane, tides, harbour, relation, move, rename, labels } = await moving();
  await rename(relation('Crane'));
  const rows = () => app.db.query('SELECT * FROM record_relationships ORDER BY rowid').all();
  const before = rows();
  const { id, undo } = await move(crane);
  // The new record's time line has the link once, from the moment of the move, and no change of its own.
  const versions = (record: string) => app.db.query("SELECT ts, active, label FROM link_versions WHERE source_id = ? AND field GLOB '~*' ORDER BY id").all(record) as { ts: number; active: number; label: string }[];
  const [carried] = app.db.query('SELECT created_at FROM record_relationships WHERE source_id = ?').all(id) as { created_at: number }[];
  expect(versions(id)).toEqual([{ ts: carried!.created_at, active: 1, label: 'stands in' }]);
  const { entries } = await call<{ entries: { type: string; added?: boolean; via?: string }[] }>('GET', `/api/records/${id}/timeline`);
  expect(entries.filter((entry) => entry.type === 'link')).toMatchObject([{ added: true, via: 'suggestion' }]);
  // Work on the other end does not count as a change of the moved record either.
  app.store.updateRecord(harbour, { title: 'Harbour', body: 'More.' });
  await call('POST', '/api/records/undo-convert', undo);
  expect(rows().slice(0, before.length)).toEqual(before);
  expect(rows()).toHaveLength(before.length + 1);
  expect(labels()).toEqual(['is part of', 'is part of', 'stands in']);
  expect(versions(crane).at(-1)).toMatchObject({ active: 1, label: 'stands in' });
  // The second of two moves goes back too. The first then counts as changed, as before, whatever its links are.
  const one = await move(crane);
  const two = await move(one.id, 1, 'name');
  await call('POST', '/api/records/undo-convert', two.undo);
  expect(labels()).toEqual(['is part of', 'is part of', 'stands in']);
  expect(await refused(call('POST', '/api/records/undo-convert', one.undo))).toBe('record_changed');
  // A changed link made on the new record since goes back too, as before.
  const third = await move(tides);
  const { id: fresh } = app.db.query("SELECT id FROM record_relationships WHERE source_id = ? AND status = 'active'").get(third.id) as { id: string };
  await rename(fresh, 'rises in');
  await call('POST', '/api/records/undo-convert', third.undo);
  expect(labels()).toContain('rises in');
});

test('what was deleted for good is in no run, reason or count, and undoing the run still works', async () => {
  const { run, crane, of } = await linked();
  await erase(crane);
  const text = JSON.stringify([await runs(), await call('GET', '/api/improve'), await call('GET', `/api/improve/runs/${run.id}`)]);
  expect(text).not.toContain('Crane');
  expect(text).not.toContain(crane);
  for (const { name } of app.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
    expect([name, JSON.stringify(app.db.query(`SELECT * FROM "${name}"`).all()).includes('Crane')]).toEqual([name, false]);
  const seen = (await runs()).runs.find((item) => item.id === run.id)?.links.find((link) => link.id === of('Crane').id);
  expect(seen?.state ?? 'gone').toBe('gone');
  expect((await undoRun(run.id)).undone).toBe(2);
  expect(active()).toBe(0);
});

test('links made before runs were kept are listed by day and can be undone', async () => {
  const { of } = await linked();
  app.db.query("UPDATE mind_events SET source_id = NULL WHERE kind = 'linked'").run();
  const day = (await runs()).runs.find((item) => item.total)!;
  expect(day.id).toMatch(/^day-\d{4}-\d{2}-\d{2}$/);
  expect(day.links.find((link) => link.id === of('Crane').id)).toMatchObject({ state: 'made', reason: 'Crane names Harbour.' });
  expect(await undoRun(day.id)).toEqual({ undone: 3, kept: 0, gone: 0 });
});

test('a run is not taken for a source: the timeline, the sources and their clean-up are as in builds 53 and 56', async () => {
  const { run } = await linked();
  const folder = 'folder-1';
  app.db.query("INSERT INTO mind_sources (id, kind, path, name, created_at) VALUES (?, 'folder', '/invented', 'Plans', 1)").run(folder);
  app.db.query("INSERT INTO mind_events (ts, kind, source_id, count) VALUES (?, 'added', ?, 2)").run(now, folder);
  app.db.query("INSERT INTO mind_events (ts, kind, source_id, detail) VALUES (?, 'error', ?, 'mind_folder')").run(now, folder);
  // events.ts and the page that draws these lines are the same files in both builds.
  const { events } = await call<{ events: MindEvent[] }>('GET', '/api/mind/timeline?limit=200');
  const own = events.filter((event) => ['linked', 'suggested', 'understood'].includes(event.kind));
  expect(own.length).toBeGreaterThan(3);
  for (const event of own) expect([event.source, event.sourceId]).toEqual([null, null]);
  expect(own.filter((event) => event.undoable)).toHaveLength(3);
  expect(JSON.stringify(events)).not.toContain('run-');
  expect(events.find((event) => event.kind === 'added')).toMatchObject({ source: 'Plans', sourceId: folder });
  expect((await call<{ sources: Source[] }>('GET', '/api/mind/sources')).sources.map((source) => source.id)).toEqual([folder]);
  expect(JSON.stringify(await call('GET', '/api/explorer/summary'))).not.toContain('run-');
  // What went wrong with a folder belongs to the folder, not to a run.
  expect(JSON.stringify(await runs())).not.toContain('mind_folder');
  await call('DELETE', `/api/mind/sources/${folder}`);
  expect((await runs()).runs.find((item) => item.id === run.id)).toEqual((await runs()).runs.find((item) => item.total)!);
  // Undo in Activity works on the same link, and the run says so.
  const first = own.find((event) => event.undoable)!;
  await call('POST', `/api/mind/timeline/${first.id}/undo`);
  expect((await runs()).runs.find((item) => item.id === run.id)).toMatchObject({ total: 3, undoable: 2 });
});

test('many runs are given in pages without gaps, and a long run shows its first links', async () => {
  const add = (run: string, n = 1) => { for (let i = 0; i < n; i += 1) app.mind.timeline.add({ kind: 'linked', sourceId: run }); };
  const ids = Array.from({ length: 25 }, () => newRun());
  for (const id of ids) add(id);
  add(ids[3]!, 24);
  const first = await runs();
  expect(first).toMatchObject({ more: true, runs: { length: 20 } });
  const second = await runs(first.runs.at(-1)!.last);
  expect(second).toMatchObject({ more: false, runs: { length: 5 } });
  expect(new Set([...first.runs, ...second.runs].map((run) => run.id))).toEqual(new Set(ids));
  expect(first.runs[0]).toMatchObject({ id: ids[3], total: 25, undoable: 0, links: { length: 20 } });
  expect((await call<{ links: ImprovedLink[] }>('GET', `/api/improve/runs/${ids[3]}`)).links).toHaveLength(25);
});

test('a wrong address or body changes nothing', async () => {
  const { run, of } = await linked();
  for (const id of ['none', 'folder-1', "run-' OR 1=1 --", 'day-2026-1-1', `run-${'x'.repeat(80)}`]) {
    expect(await refused(undoRun(encodeURIComponent(id)))).toBe('not_found');
    expect(await refused(call('GET', `/api/improve/runs/${encodeURIComponent(id)}`))).toBe('not_found');
  }
  expect(await undoRun(newRun())).toEqual({ undone: 0, kept: 0, gone: 0 });
  for (const body of [{}, { seen: 1 }, { link: 'x' }, { link: 'x', seen: 'x' }, { link: 'x', seen: -1 }, { link: 'x', seen: 1, more: true }]) expect(await refused(call('POST', `/api/improve/links/${of('Crane').id}/undo`, body))).toBe('invalid_request');
  expect(await refused(call('POST', '/api/improve/links/x/undo', { link: 'x', seen: 1 }))).toBe('invalid_request');
  const other = app.db.query("SELECT id FROM mind_events WHERE kind = 'suggested'").get() as { id: number };
  expect(await refused(call('POST', `/api/improve/links/${other.id}/undo`, { link: 'x', seen: 1 }))).toBe('not_found');
  expect((await runs(-5)).runs).toEqual([]);
  expect((await runs()).runs.find((item) => item.id === run.id)).toMatchObject({ undoable: 3 });
  for (const aiDailyUsd of [0, -1, 1e9, '5', true]) expect(await refused(call('PUT', '/api/mind/settings', { aiDailyUsd }))).toBe('invalid_request');
  expect(app.mind.settings().aiDailyUsd).toBe(1);
});

test('the cost limit ends the day for a cloud model, says so, and one change or a new day goes on', async () => {
  notes('Crane', 'Harbour', 'Ferry', 'Tides');
  cost = [0.6, 0.6];
  await call('PUT', '/api/mind/settings', { ai: true, aiDaily: 50 });
  const ai = async () => (await call<MindStatus>('GET', '/api/mind/status')).ai;
  await passes();
  expect(asked).toHaveLength(2);
  expect(await ai()).toMatchObject({ spent: 1.2, unpriced: 0, costReached: true, state: 'waiting', usedToday: 2 });
  const more = async () => { const before = asked.length; notes(...Array.from({ length: 5 }, () => crypto.randomUUID())); await passes(); return asked.length - before; };
  expect(await more()).toBe(0);
  await call('PUT', '/api/mind/settings', { aiDailyUsd: 2 });
  expect(await more()).toBeGreaterThan(0);
  expect(await ai()).toMatchObject({ costReached: true });
  await call('PUT', '/api/mind/settings', { aiDailyUsd: null });
  expect(await ai()).toMatchObject({ costReached: false, state: 'ready' });
  expect(await more()).toBeGreaterThan(0);
  await call('PUT', '/api/mind/settings', { aiDailyUsd: 0.5 });
  expect(await more()).toBe(0);
  // It is still known after a restart, and a new day starts at nothing.
  app.close();
  open();
  expect(await ai()).toMatchObject({ costReached: true });
  now += 86_400_000;
  expect(await ai()).toMatchObject({ spent: 0, costReached: false, usedToday: 0 });
  expect(await more()).toBeGreaterThan(0);
});

test('a cloud request that waited while the limit was reached is not sent and does not count', async () => {
  notes('Crane', 'Harbour', 'Ferry', 'Tides');
  await call('PUT', '/api/mind/settings', { ai: true, aiDaily: 50 });
  const real = app.generation.workspaceText;
  let refusedAt = 0;
  // Stands where the service asks `still` right before sending, after something else used up the day.
  Object.assign(app.generation, { workspaceText: async (request: Asked & { still?: () => void }, ...rest: unknown[]) => {
    app.mind.spent(1, 1);
    try { request.still?.(); } catch (error) { refusedAt += 1; throw error; }
    return (real as unknown as (...values: unknown[]) => unknown).call(app.generation, request, ...rest);
  } });
  await app.mind.run(true);
  expect([refusedAt, asked.length]).toEqual([1, 0]);
  expect(app.mind.status().ai).toMatchObject({ usedToday: 0, spent: 1, costReached: true, lastError: null });
  expect((await runs()).runs).toEqual([]);
  // Connections have a check of their own.
  await call('PUT', '/api/mind/settings', { aiDailyUsd: null });
  await expect(app.mind.finder.once(new AbortController().signal, false, undefined, () => { throw new LumenError('generation_busy', 409); })).rejects.toMatchObject({ code: 'generation_busy' });
  expect(asked).toHaveLength(0);
});

test('a model on this computer goes on after the cost limit', async () => {
  notes('Crane', 'Harbour', 'Ferry', 'Tides');
  cost = [5, 5];
  await call('PUT', '/api/mind/settings', { ai: true, aiDaily: 50 });
  await app.mind.run(true);
  expect(app.mind.status().ai).toMatchObject({ costReached: true, state: 'waiting' });
  app.store.setSetting('default.ask.provider', 'ollama');
  app.store.setSetting('default.ask.model', 'small');
  cost = [0, 0];
  const before = asked.length;
  notes('A', 'B', 'C', 'D', 'E');
  await passes();
  expect(asked.slice(before).map((request) => request.provider)).toContain('ollama');
  expect(app.mind.status().ai.state).toBe('ready');
});

test('a request without a known price is counted and said, its usual price counts, and damaged values never mean no limit', async () => {
  app.mind.spent(null, null);
  app.mind.spent(null, 0.4);
  expect(app.mind.status().ai).toMatchObject({ spent: 0.4, unpriced: 1, costReached: false });
  app.store.setSetting('mind.spent', '{"day":');
  expect(app.mind.status().ai).toMatchObject({ spent: 0, unpriced: 0 });
  app.store.setSetting('mind.spent', JSON.stringify({ day: 'x', usd: 'many' }));
  app.mind.spent(1, 1);
  expect(app.mind.status().ai).toMatchObject({ spent: 1, costReached: true });
  for (const damaged of ['', 'NaN', '-3', 'Infinity', '1e9']) {
    app.store.setSetting('mind.aiDailyUsd', damaged);
    expect(app.mind.settings().aiDailyUsd).toBe(1);
  }
});
