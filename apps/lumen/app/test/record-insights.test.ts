import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { Eraser } from '../src/data/erase';
import { RawStore } from '../src/data/raw-store';
import type { RecordData } from '../src/domain/fields';
import { localDay } from '../src/guidance/facts';
import { insightHome } from '../src/guidance/insights';
import { GuidanceMemory } from '../src/guidance/memory';
import type { Apply, Guidance, Insight, Undo } from '../src/guidance/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let asked: number;
const open = () => {
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  (app.generation as unknown as { workspaceText: unknown }).workspaceText = async () => { asked += 1; return { text: '{}', model: 'test' }; };
};
beforeEach(() => { data = temporaryHome(); asked = 0; open(); });
afterEach(() => { expect(asked).toBe(0); app.close(); data.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const day = (offset: number) => { const date = new Date(); date.setDate(date.getDate() + offset); return localDay(date.getTime()); };
const moment = (offset: number) => { const date = new Date(); date.setHours(12, 0, 0, 0); date.setDate(date.getDate() + offset); return Math.min(date.getTime(), Date.now()); };
type Ref = { id: string };
const read = (record: Ref) => call<Guidance>('GET', `/api/records/${record.id}/guidance`);
const insights = async (record: Ref) => (await read(record)).insights;
const kinds = async (record: Ref) => (await insights(record)).map(({ kind, record: other }) => other ? `${kind} ${other.title}` : kind);
const only = async (record: Ref) => { const [first, ...rest] = await insights(record); expect(rest).toEqual([]); return first!; };
const dismiss = (record: Ref, keys: string[], restore?: boolean) => call('POST', `/api/records/${record.id}/guidance/dismiss`, { keys, restore });
const apply = async (record: Ref, body: Apply) => (await call<{ undo: Undo | null }>('POST', `/api/records/${record.id}/guidance/apply`, body)).undo!;
const fields = (due: boolean) => [
  { key: 'name', label: 'Name', type: 'text' }, { key: 'status', label: 'Status', type: 'choice', options: ['planned', 'active', 'waiting', 'on_hold', 'done'] },
  { key: 'venue', label: 'Venue', type: 'text' }, ...(due ? [{ key: 'due', label: 'Due', type: 'date' }] : []),
];
const projects = () => app.store.createCollection({ name: 'Projects', fields: fields(true) }).id;

/** A record as it was written over time: how many days ago, and what changed. */
function told(collection: string, ...steps: [number, RecordData, ('user' | 'model' | 'import')?][]) {
  const [[ago, first, actor], ...later] = steps as [[number, RecordData, 'user' | 'model' | 'import' | undefined], ...typeof steps];
  const [record] = app.store.createRecords(collection, [first], actor);
  const stamp = (offset: number) => app.db.query('UPDATE record_versions SET ts = ? WHERE id = (SELECT max(id) FROM record_versions WHERE record_id = ?)').run(moment(offset), record!.id);
  stamp(-ago);
  for (const [days, change, by] of later) { app.store.updateRecord(record!.id, { ...app.store.getRecord(record!.id).data, ...change }, by === 'model' ? 'mcp' : undefined, by); stamp(-days); }
  app.db.query('UPDATE records SET created_at = ?, updated_at = ? WHERE id = ?').run(moment(-ago), moment(-(later.at(-1)?.[0] ?? ago)), record!.id);
  return record!;
}
/** Links made as long ago as the days say, so that linking is no news. */
async function link(to: Ref, others: Ref[], ago = 200) {
  for (const other of others) await call('POST', '/api/relationships', { sourceId: other.id, targetId: to.id });
  app.db.query('UPDATE link_versions SET ts = ? WHERE target_id = ?').run(moment(-ago), to.id);
}
const task = (title: string, more: RecordData = {}, ago = 100) => told('default-tasks', [ago, { title, ...more }]);

test('a due date that was put off again and again is counted, here and on what it is linked to', async () => {
  const shelves = told('default-tasks', [60, { title: 'Order shelves', due_date: day(-40) }], [41, { due_date: day(-20) }], [21, { due_date: day(-5) }], [6, { due_date: day(9) }]);
  const insight = await only(shelves);
  expect(insight).toMatchObject({ kind: 'moved', n: 3, days: 49, date: day(9), record: null, field: 'due_date' });
  expect(insight.evidence.map(({ from, to, at }) => [from, to, localDay(at!)])).toEqual([[day(-5), day(9), day(-6)], [day(-20), day(-5), day(-21)], [day(-40), day(-20), day(-41)]]);
  const plan = told(projects(), [90, { name: 'Harbour library', status: 'planned' }]);
  await link(plan, [shelves]);
  expect(await only(plan)).toMatchObject({ kind: 'moved', n: 3, record: { title: 'Order shelves' }, evidence: [{ record: { id: shelves.id } }, {}, {}] });
});

test('one move, moves to an earlier day, several on one day, a repeating or finished task and a move of today are no news', async () => {
  const t = 'default-tasks';
  const cases = [
    told(t, [60, { title: 'Once', due_date: day(-40) }], [41, { due_date: day(20) }]),
    told(t, [60, { title: 'Back and forth', due_date: day(30) }], [41, { due_date: day(40) }], [30, { due_date: day(20) }], [20, { due_date: day(25) }]),
    told(t, [60, { title: 'Trying dates', due_date: day(20) }], [41, { due_date: day(21) }], [41, { due_date: day(22) }], [41, { due_date: day(23) }]),
    told(t, [60, { title: 'Water plants', due_date: day(-40), repeat: 'FREQ=WEEKLY' }], [41, { due_date: day(-20) }], [21, { due_date: day(9) }]),
    told(t, [60, { title: 'Finished', due_date: day(-40) }], [41, { due_date: day(-20) }], [21, { due_date: day(9), done: true }]),
    told(t, [60, { title: 'Just now', due_date: day(-40) }], [41, { due_date: day(-20) }], [0, { due_date: day(9) }]),
  ];
  for (const record of cases) expect([record.data.title, await kinds(record)]).toEqual([record.data.title!, []]);
});

test('waiting is counted from the day the status was set, and says when it may be longer', async () => {
  const id = projects();
  const permit = told(id, [50, { name: 'Permit', status: 'planned' }], [23, { status: 'waiting' }], [4, { venue: 'Quay seven' }]);
  expect(await only(permit)).toMatchObject({ kind: 'waiting', n: 23, value: 'waiting', evidence: [{ record: null, at: moment(-23) }] });
  expect((await only(permit)).least).toBeUndefined();
  // Older versions were removed, so nobody knows since when.
  app.db.query('DELETE FROM record_versions WHERE record_id = ? AND ts <= ?').run(permit.id, moment(-23));
  app.db.query('UPDATE record_versions SET ts = ? WHERE record_id = ?').run(moment(-20), permit.id);
  expect(await only(permit)).toMatchObject({ kind: 'waiting', n: 20, least: true });
  for (const step of [[13, { status: 'waiting' }], [30, { status: 'on_hold' }], [30, { status: 'waiting', due: day(40) }]] as [number, RecordData][])
    expect(await kinds(told(id, [50, { name: 'Other', status: 'planned' }], step))).toEqual([]);
});

test('tasks due after the record they belong to are named, but only where it is more than one of two linked things', async () => {
  const plan = told(projects(), [20, { name: 'Opening', status: 'planned', due: day(10) }]);
  const [paint, print] = [task('Paint the hall', { due_date: day(16) }), task('Print invitations', { due_date: day(3) })];
  await link(plan, [paint]);
  expect(await kinds(plan)).toEqual([]);
  await link(plan, [print, task('Late but done', { due_date: day(30), done: true })]);
  const insight = await only(plan);
  expect(insight).toMatchObject({ kind: 'order', n: 1, date: day(10), evidence: [{ record: { title: 'Paint the hall' }, date: day(16) }] });
  // A task is not late because of the record it belongs to.
  expect(await kinds(paint)).toEqual([]);
  app.store.updateRecord(plan.id, { ...app.store.getRecord(plan.id).data, due: day(16) });
  expect(await kinds(plan)).toEqual([]);
});

test('a record whose linked tasks are all done can be finished, and that can be taken back', async () => {
  const plan = told(projects(), [20, { name: 'Opening', status: 'active' }]);
  await link(plan, [task('Paint', { done: true }), task('Print', { done: true })]);
  const insight = await only(plan);
  expect(insight).toMatchObject({ kind: 'wrapped', n: 2, value: 'active', finish: 'done' });
  expect(insight.evidence.map(({ record }) => record!.title).sort()).toEqual(['Paint', 'Print']);
  const undo = await apply(plan, { do: 'set', record: plan.id, field: insight.field!, value: insight.finish!, keys: [insight.state] });
  expect(await read(plan)).toMatchObject({ finished: true, insights: [], away: [] });
  await call('POST', `/api/records/${plan.id}/guidance/undo`, undo);
  expect(await kinds(plan)).toEqual(['wrapped']);
  await link(plan, [task('Thank everyone')]);
  expect(await kinds(plan)).toEqual([]);
});

test('silence is measured against what was usual, and a day ahead is a plan', async () => {
  const id = projects();
  const quiet = told(id, [80, { name: 'Tide clock', status: 'active' }], [75, { venue: 'A' }], [70, { venue: 'B' }], [65, { venue: 'C' }]);
  const note = told('default-notes', [62, { title: 'Clockmaker called' }]);
  await link(quiet, [note]);
  expect(await only(quiet)).toMatchObject({ kind: 'quiet', n: 62, days: 5, evidence: [{ record: { title: 'Clockmaker called' }, at: moment(-62) }] });
  // Something changes here every 25 days, so 40 days are nothing special.
  expect(await kinds(told(id, [115, { name: 'Slow', status: 'active' }], [90, { venue: 'A' }], [65, { venue: 'B' }], [40, { venue: 'C' }]))).toEqual([]);
  expect(await kinds(told(id, [80, { name: 'Only a plan', status: 'planned' }]))).toEqual([]);
  // Without a rhythm nobody knows whether silence is unusual.
  expect(await kinds(told(id, [80, { name: 'Written once', status: 'active' }]))).toEqual([]);
  await link(quiet, [task('Next season', { due_date: day(50) })]);
  expect(await kinds(quiet)).toEqual([]);
});

test('people and notes are never silent, unfinished or put off, whatever their status says', async () => {
  const people = app.store.createCollection({ name: 'Members', fields: fields(false) }).id;
  const steps: [number, RecordData][] = [[80, { name: 'Lena Hoffmann', status: 'active' }], [75, { venue: 'A' }], [70, { venue: 'B' }], [65, { venue: 'C' }]];
  const lena = told(people, ...steps);
  expect(await kinds(lena)).toEqual([]);
  await link(lena, [task('Call', { done: true }), task('Write', { done: true })]);
  expect(await kinds(lena)).toEqual([]);
  // The same story in a dataset of things to be done by a day.
  expect(await kinds(told(projects(), ...steps))).toEqual(['quiet']);
});

test('an event to come that was put off is counted, one that is over is not', async () => {
  const on = (offset: number) => ({ start_date: day(offset), end_date: day(offset) });
  const event = (last: number) => told('default-events', [60, { title: 'Reading night', ...on(-40) }], [41, on(-20)], [21, on(last)]);
  expect(await only(event(6))).toMatchObject({ kind: 'moved', n: 2, days: 46, date: day(6), field: 'start_date' });
  expect(await kinds(event(-5))).toEqual([]);
});

test('a change by a program is told with both values, the person’s own change is not', async () => {
  const id = projects();
  const plan = told(id, [20, { name: 'Opening', status: 'planned', due: day(10) }], [2, { due: day(25) }, 'model']);
  expect(await only(plan)).toMatchObject({ kind: 'changed', field: 'due', n: 2, evidence: [{ from: day(10), to: day(25), by: 'app', at: moment(-2) }] });
  expect(await kinds(told(id, [20, { name: 'Mine', status: 'planned', due: day(10) }], [2, { due: day(25) }]))).toEqual([]);
  expect(await kinds(told(id, [20, { name: 'Old news', status: 'planned', due: day(10) }], [9, { due: day(25) }, 'model']))).toEqual([]);
  // Nobody but programs ever set this one.
  expect(await kinds(told(id, [20, { name: 'Synced', status: 'planned', due: day(10) }, 'model'], [2, { due: day(25) }, 'model']))).toEqual([]);
  // Changed again since, so the value a program wrote is gone.
  expect(await kinds(told(id, [20, { name: 'Corrected', status: 'planned', due: day(10) }], [3, { due: day(25) }, 'model'], [1, { due: day(12) }]))).toEqual([]);
});

const twoVenues = async (plan: Ref) => {
  await call('POST', `/api/records/${plan.id}/facts`, { label: 'Venue', value: 'Harbour library' });
  return call<{ facts: { id: string }[] }>('POST', `/api/records/${plan.id}/facts`, { label: 'venue', value: 'Quay seven' });
};

test('two values that are both true now contradict each other, one that is still ahead does not', async () => {
  const plan = told(projects(), [20, { name: 'Opening', status: 'planned' }]);
  await call('POST', `/api/records/${plan.id}/facts`, { label: 'Speaker', value: 'Lena' });
  await call('POST', `/api/records/${plan.id}/facts`, { label: 'Speaker', value: 'Kofi', from: day(30) });
  expect(await kinds(plan)).toEqual([]);
  await twoVenues(plan);
  const insight = await only(plan);
  expect(insight).toMatchObject({ kind: 'clash', n: 2 });
  expect(insight.evidence.map(({ value }) => value).sort()).toEqual(['Harbour library', 'Quay seven']);
  // Nothing of the text is in what is kept.
  expect(insight.key).toMatch(new RegExp(`^insight:clash:${plan.id}:[0-9a-f]{16}$`));
});

test('dismissed for good stays away on every record, through a restart, more changes and many other answers', async () => {
  const shelves = told('default-tasks', [60, { title: 'Order shelves', due_date: day(-40) }], [41, { due_date: day(-20) }], [21, { due_date: day(5) }]);
  const plan = told(projects(), [90, { name: 'Harbour library', status: 'planned' }]);
  await link(plan, [shelves]);
  const { key } = await only(plan);
  await dismiss(plan, [key]);
  expect([await kinds(plan), await kinds(shelves), (await read(plan)).away]).toEqual([[], [], [key]]);
  await dismiss(shelves, Array.from({ length: 50 }, (_, n) => `x${n}`));
  for (let n = 1; n < 5; n += 1) await dismiss(shelves, Array.from({ length: 50 }, (_, at) => `x${n}-${at}`));
  app.close(); open();
  app.store.updateRecord(shelves.id, { ...app.store.getRecord(shelves.id).data, due_date: day(50) });
  app.db.query('UPDATE record_versions SET ts = ? WHERE id = (SELECT max(id) FROM record_versions)').run(moment(-1));
  expect([await kinds(plan), await kinds(shelves)]).toEqual([[], []]);
  await dismiss(plan, [key], true);
  expect([await kinds(plan), await kinds(shelves), (await read(plan)).away]).toEqual([['moved Order shelves'], ['moved'], []]);
});

test('a task made of an insight hides it until there is more to say, and taking it back shows it again', async () => {
  const shelves = told('default-tasks', [60, { title: 'Order shelves', due_date: day(-40) }], [41, { due_date: day(-20) }], [21, { due_date: day(5) }]);
  const insight = await only(shelves);
  const made = await apply(shelves, { do: 'task', title: 'Decide about the shelves', keys: [insight.state] });
  expect(await read(shelves)).toMatchObject({ insights: [], away: [] });
  await call('POST', `/api/records/${shelves.id}/guidance/undo`, made);
  expect(await kinds(shelves)).toEqual(['moved']);
  await apply(shelves, { do: 'task', title: 'Decide about the shelves', keys: [insight.state] });
  app.store.updateRecord(shelves.id, { ...app.store.getRecord(shelves.id).data, due_date: day(50) });
  app.db.query('UPDATE record_versions SET ts = ? WHERE id = (SELECT max(id) FROM record_versions WHERE record_id = ?)').run(moment(-1), shelves.id);
  expect(await only(shelves)).toMatchObject({ kind: 'moved', n: 3 });
});

test('there are never many: one for each linked record and no long list of one kind, the most pressing first', async () => {
  const id = projects();
  const plan = told(id, [200, { name: 'Harbour library', status: 'active' }]);
  const late = Array.from({ length: 5 }, (_, n) => told('default-tasks', [60, { title: `Task ${n}`, due_date: day(-40) }], [41, { due_date: day(-20) }], [21, { due_date: day(-5 + n) }]));
  await link(plan, [...late, told(id, [50, { name: 'Permit', status: 'waiting', due: day(-50) }], [40, { due: day(-20) }], [22, { due: day(2) }])]);
  await twoVenues(plan);
  expect(await kinds(plan)).toEqual(['clash', 'waiting Permit', 'moved Task 0', 'moved Task 1']);
});

test('nothing of a record that was deleted, or deleted for good, stays in an insight or in what was dismissed', async () => {
  const plan = told(projects(), [20, { name: 'Opening', status: 'planned', due: day(10) }]);
  const [paint, print] = [task('Paint the hall', { due_date: day(16) }), task('Print invitations', { due_date: day(3) })];
  const shelves = told('default-tasks', [60, { title: 'Order shelves', due_date: day(-40) }], [41, { due_date: day(-20) }], [21, { due_date: day(5) }]);
  await link(plan, [paint, print, shelves]);
  const all = await insights(plan);
  expect(all.map(({ kind }) => kind)).toEqual(['order', 'moved']);
  await apply(plan, { do: 'task', title: 'Bring the dates in line', keys: [all[0]!.state] });
  await dismiss(plan, [all[1]!.key]);
  const memory = new GuidanceMemory(app.store);
  expect(memory.read(plan.id).answers).toHaveLength(1);
  expect(memory.read(shelves.id).answers).toHaveLength(1);
  app.store.deleteRecord(shelves.id);
  expect(await read(plan)).toMatchObject({ insights: [], away: [] });
  const eraser = new Eraser(data.home, app.store, new RawStore(data.home, app.store));
  for (const { id } of [paint, shelves]) {
    eraser.erase(id, { token: eraser.plan(id).token, chats: [], backup: false });
    const left = app.db.query("SELECT key, value FROM meta WHERE key GLOB 'setting.guidance.*'").all();
    expect(JSON.stringify(left)).not.toContain(id);
  }
  expect(memory.read(plan.id).answers).toEqual([]);
  expect(JSON.stringify(await read(plan))).not.toMatch(/Paint the hall|Order shelves/);
});

test('an answer for a record that is not there is refused and nothing is kept', async () => {
  const plan = told(projects(), [20, { name: 'Opening', status: 'planned' }]);
  await expect(dismiss(plan, ['kept-before', 'insight:moved:no-such-record'])).rejects.toMatchObject({ code: 'not_found' });
  expect(new GuidanceMemory(app.store).read(plan.id).answers).toEqual([]);
  expect([insightHome('insight:moved:a-b@3'), insightHome('insight:clash:a-b:0f'), insightHome('insight:quiet:a-b'), insightHome('overdue:a-b:2026-01-01')]).toEqual(['a-b', 'a-b', 'a-b', undefined]);
});

test('an empty or finished record and words in a text say nothing', async () => {
  const id = projects();
  expect(await kinds(told('default-notes', [90, { title: 'Blank', body: 'status: waiting, blocked, overdue, put off three times' }]))).toEqual([]);
  const over = told(id, [90, { name: 'Over', status: 'waiting', due: day(-60) }], [60, { due: day(-40) }], [40, { due: day(-20) }], [30, { status: 'done' }]);
  await twoVenues(over);
  expect(await read(over)).toMatchObject({ finished: true, insights: [], away: [] } satisfies Partial<Record<keyof Guidance, boolean | Insight[] | string[]>>);
});
