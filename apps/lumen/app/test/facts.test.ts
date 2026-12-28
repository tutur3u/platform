import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { checkData } from '../src/db/preflight';
import { MIGRATIONS, openDatabase } from '../src/db/database';
import { backUpDatabase, listBackups, restoreUpgradeDatabase } from '../src/db/upgrade-backup';
import { LumenError } from '../src/errors';
import { factsForAsk } from '../src/facts/ask';
import { factDate } from '../src/facts/dates';
import { Facts } from '../src/facts/service';
import type { RecordFacts } from '../src/facts/types';
import { databasePath } from '../src/paths';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const BEFORE = 22;
const done: (() => void)[] = [];
afterEach(() => { for (const close of done.splice(0).reverse()) close(); });

function start(home = temporaryHome()) {
  done.push(home.cleanup);
  const app = openApp(home.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  let open = true;
  const close = () => { if (open) { open = false; app.close(); } };
  done.push(close);
  const call = async <T>(method: string, path: string, body?: unknown) => await dispatch(app.routes, new Request(`http://localhost${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })) as T;
  const refused = async (path: string, body: unknown) => {
    try { await call('POST', path, body); } catch (error) { if (error instanceof LumenError) return error.code; throw error; }
    return 'accepted';
  };
  const task = async (data: object = {}) => (await call<{ id: string }>('POST', '/api/collections/default-tasks/records', { data: { title: 'Opening', status: 'todo', ...data } })).id;
  const add = (id: string, body: object) => call<RecordFacts>('POST', `/api/records/${id}/facts`, body);
  const read = (id: string) => call<RecordFacts>('GET', `/api/records/${id}/facts`);
  const act = async (record: string, value: string, body: object) => {
    const fact = (await read(record)).facts.find((item) => item.value === value)!;
    return call<RecordFacts>('POST', `/api/facts/${fact.id}`, { seen: fact.updatedAt, ...body });
  };
  return { home, app, close, call, refused, task, add, read, act };
}
const short = ({ facts }: RecordFacts) => facts.map((fact) => [fact.state, fact.label, fact.value, fact.trueFrom, fact.trueUntil]);

describe('the change from format 22', () => {
  const dump = (db: Database) => Object.fromEntries((db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'fact%' ORDER BY name").all() as { name: string }[])
    .map(({ name }) => [name, db.query(`SELECT * FROM "${name}" ORDER BY rowid`).values()]));

  function old() {
    const home = temporaryHome();
    done.push(home.cleanup);
    const db = new Database(databasePath(home.home), { create: true });
    for (const sql of MIGRATIONS.slice(0, BEFORE)) db.exec(sql);
    db.run(`PRAGMA user_version = ${BEFORE}`);
    const fields = JSON.stringify([{ key: 'title', label: 'Title', type: 'text' }]);
    db.run("INSERT INTO collections (id, kind, name, fields, created_at, updated_at, updated_by) VALUES ('c', 'dataset', 'Invented', ?, 1, 1, 'd')", [fields]);
    for (let n = 0; n < 50; n += 1) db.run("INSERT INTO records (id, collection_id, data, created_at, updated_at, updated_by) VALUES (?, 'c', ?, 1, 1, 'd')", [`r${n}`, JSON.stringify({ title: `Invented ${n}` })]);
    db.run("UPDATE records SET data = '{\"title\":\"Changed\"}', updated_at = 2 WHERE id = 'r1'");
    const before = dump(db);
    db.close();
    return { home, before };
  }

  test('keeps every existing row and adds only empty tables', () => {
    const { home, before } = old();
    const db = openDatabase(databasePath(home.home));
    done.push(() => db.close());
    expect(db.query('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
    expect(dump(db)).toEqual(before);
    expect(db.query('SELECT (SELECT count(*) FROM facts) + (SELECT count(*) FROM fact_sources) AS n').get()).toEqual({ n: 0 });
    expect(db.query('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
  });

  test.each(Array.from({ length: BEFORE }, (_, index) => index + 1))('works from format %i, with the same records after it', (from) => {
    const home = temporaryHome();
    done.push(home.cleanup);
    const db = new Database(databasePath(home.home), { create: true });
    for (const sql of MIGRATIONS.slice(0, from)) db.exec(sql);
    db.run(`PRAGMA user_version = ${from}`);
    db.run("INSERT INTO collections (id, kind, name, fields, created_at, updated_at, updated_by) VALUES ('c', 'dataset', 'Invented', '[]', 1, 1, 'd')");
    db.transaction(() => { for (let n = 0; n < 20; n += 1) db.run("INSERT INTO records (id, collection_id, data, created_at, updated_at, updated_by) VALUES (?, 'c', ?, 1, 1, 'd')", [`r${n}`, JSON.stringify({ title: `Invented ${n}` })]); })();
    const rows = 'SELECT id, collection_id, data, created_at, updated_at, updated_by, deleted FROM records ORDER BY rowid';
    const before = db.query(rows).values();
    db.close();
    const path = databasePath(home.home);
    expect(checkData(path, true, false, handle => handle.query(rows).values())).toEqual(before);
    const upgraded = openDatabase(path, undefined, () => backUpDatabase(home.home));
    expect(upgraded.query(rows).values()).toEqual(before);
    expect(upgraded.query('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
    expect(upgraded.query('PRAGMA foreign_key_check').all()).toEqual([]);
    upgraded.close();
    const [copy] = listBackups(home.home);
    restoreUpgradeDatabase(home.home, join(home.home, 'backups', copy!.name));
    const restored = new Database(path, { readonly: true });
    try {
      expect(restored.query('PRAGMA user_version').get()).toEqual({ user_version: from });
      expect(restored.query(rows).values()).toEqual(before);
    } finally { restored.close(); }
  });

  test('two starts at the same moment: the second finds the work done', () => {
    const { home, before } = old();
    const path = databasePath(home.home);
    // The other one upgrades after this one looked at the format, and before it begins itself.
    const db = openDatabase(path, undefined, () => openDatabase(path).close());
    done.push(() => db.close());
    expect(db.query('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
    expect(dump(db)).toEqual(before);
  });

  test('makes a backup first, and that backup brings the old format back whole', () => {
    const { home, before } = old();
    start({ home: home.home, cleanup: () => {} }).close();
    const [backup] = listBackups(home.home);
    restoreUpgradeDatabase(home.home, join(home.home, 'backups', backup!.name));
    const db = new Database(databasePath(home.home));
    done.push(() => db.close());
    expect(db.query('PRAGMA user_version').get()).toEqual({ user_version: BEFORE });
    expect(dump(db)).toEqual(before);
    expect(db.query("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'fact%'").get()).toEqual({ n: 0 });
  });

  test('changes nothing when it fails half way', () => {
    const { home, before } = old();
    const blocked = new Database(databasePath(home.home));
    blocked.exec('CREATE TABLE fact_sources (id INTEGER)');
    blocked.close();
    expect(() => openDatabase(databasePath(home.home))).toThrow();
    const db = new Database(databasePath(home.home));
    done.push(() => db.close());
    expect(db.query('PRAGMA user_version').get()).toEqual({ user_version: BEFORE });
    expect(db.query("SELECT count(*) AS n FROM sqlite_master WHERE name = 'facts'").get()).toEqual({ n: 0 });
    expect(dump(db)).toEqual(before);
  });
});

describe('facts', () => {
  test('keep the old value with its dates, and never guess one', async () => {
    const { task, add, act } = start();
    const id = await task();
    const [first] = (await add(id, { label: 'Venue', value: 'Town hall', quote: 'We meet at the town hall' })).facts;
    expect(first).toMatchObject({ trueFrom: null, checkedAt: null, actor: 'user', sources: [{ kind: 'person', quote: 'We meet at the town hall' }] });
    expect(short(await act(id, 'Town hall', { action: 'update', value: 'Harbour library', from: '2026-03' }))).toEqual([
      ['current', 'Venue', 'Harbour library', '2026-03', null], ['past', 'Venue', 'Town hall', null, '2026-03']]);
    expect(short(await act(id, 'Harbour library', { action: 'end' }))).toContainEqual(['past', 'Venue', 'Harbour library', '2026-03', null]);
  });

  test('that follow a field change with the record, whoever saves it, and back', async () => {
    const { app, task, add, read, act } = start();
    const id = await task({ status: 'todo' });
    await add(id, { field: 'status', from: '2026-01-05' });
    app.store.updateRecord(id, { ...app.store.getRecord(id).data, status: 'in_progress' }, 'some-model');
    const { facts } = await read(id);
    expect(facts.map((fact) => [fact.state, fact.value, fact.trueFrom, fact.actor])).toEqual([['current', 'in_progress', null, 'model'], ['past', 'todo', '2026-01-05', 'user']]);
    await act(id, 'in_progress', { action: 'update', value: 'done', from: '2026-02-01' });
    expect(app.store.getRecord(id).data.status).toBe('done');
    expect(short(await read(id))[0]).toEqual(['current', (await read(id)).facts[0]!.label, 'done', '2026-02-01', null]);
    await act(id, 'done', { action: 'update', value: 'in_progress' });
    expect(app.store.getRecord(id).data).toMatchObject({ status: 'in_progress', done: false });
    await act(id, 'in_progress', { action: 'update', value: 'done' });
    // A task always has a status, so ending it is refused and nothing changes.
    await expect(act(id, 'done', { action: 'end' })).rejects.toMatchObject({ code: 'fact_needs_value' });
    expect((await read(id)).facts[0]!.state).toBe('current');
  });

  test('that follow a field empty it when they end', async () => {
    const { app, task, add, read, act } = start();
    const id = await task({ due_date: '2026-04-01' });
    await add(id, { field: 'due_date' });
    await act(id, '2026-04-01', { action: 'end' });
    expect(app.store.getRecord(id).data.due_date).toBeNull();
    expect((await read(id)).facts.map((fact) => fact.state)).toEqual(['past']);
  });

  test('that disagree are both kept until someone decides', async () => {
    const { app, task, add, read, act } = start();
    const id = await task();
    await add(id, { label: 'Phone', value: '111' });
    await add(id, { label: ' phone ', value: '222' });
    const { facts } = await read(id);
    expect(facts.map((fact) => fact.disagrees.length)).toEqual([1, 1]);
    expect(factsForAsk(app.db, id)).toMatchObject([{ fact: 'phone', state: 'not settled', value: '222' }, { fact: 'phone', state: 'not settled', value: '111' }]);
    expect(JSON.stringify(factsForAsk(app.db, id))).not.toMatch(/true now|unknown/);
    const of = (value: string) => facts.find((fact) => fact.value === value)!.id;
    const both = await act(id, '111', { action: 'beside', other: of('222') });
    expect(both.facts.map((fact) => [fact.state, fact.disagrees.length])).toEqual([['current', 0], ['current', 0]]);
    await add(id, { label: 'Phone', value: '333' });
    const third = (await read(id)).facts.find((fact) => fact.value === '333')!;
    expect(third.disagrees.length).toBe(2);
    expect(short(await act(id, '333', { action: 'keep', over: of('111') })).filter((fact) => fact[0] === 'refused').map((fact) => fact[2])).toEqual(['111']);
  });

  test('keeping a value over the one a field holds changes the field', async () => {
    const { app, task, add, act } = start();
    const id = await task({ status: 'todo' });
    const { facts: [followed] } = await add(id, { field: 'status' });
    await add(id, { label: followed!.label, value: 'done' });
    const { facts } = await act(id, 'done', { action: 'keep', over: followed!.id });
    expect(app.store.getRecord(id).data.status).toBe('done');
    expect(facts.map((fact) => [fact.state, fact.value, fact.field])).toEqual([['current', 'done', 'status'], ['refused', 'todo', 'status']]);
  });

  test('are worth checking after 90 days, or as the dataset says', async () => {
    const { app, call, task, add } = start();
    const id = await task();
    await add(id, { label: 'Venue', value: 'Town hall' });
    const later = new Facts(app.store, () => Date.now() + 91 * 86_400_000);
    expect(later.read(id).facts[0]!.due).toBe(true);
    const { facts: [fact] } = later.act(later.read(id).facts[0]!.id, { action: 'check', seen: later.read(id).facts[0]!.updatedAt });
    expect(fact!.due).toBe(false);
    // Undo puts back the day it was checked before, also when it never was.
    expect(later.act(fact!.id, { action: 'check', seen: fact!.updatedAt, undo: null }).facts[0]).toMatchObject({ checkedAt: null, due: true });
    expect(await call<object>('PUT', '/api/collections/default-tasks/fact-check', { days: 0 })).toEqual({ checkDays: 0 });
    expect(new Facts(app.store, () => Date.now() + 9_000 * 86_400_000).read(id).facts[0]!.due).toBe(false);
  });

  test('refuse a stale window, a wrong date and what is not theirs', async () => {
    const { task, add, read, act, refused, app } = start();
    const id = await task();
    const other = await task();
    const { facts: [fact] } = await add(id, { label: 'Venue', value: 'Town hall', from: '2026-05' });
    const { facts: [foreign] } = await add(other, { label: 'Venue', value: 'Elsewhere' });
    const path = `/api/facts/${fact!.id}`;
    const seen = fact!.updatedAt;
    expect(await refused(path, { action: 'update', value: 'X', seen: seen - 1 })).toBe('fact_changed');
    expect(await refused(path, { action: 'update', value: 'X', from: '2026-02-31', seen })).toBe('fact_date');
    expect(await refused(path, { action: 'end', until: '2026-04', seen })).toBe('fact_order');
    expect(await refused(path, { action: 'update', value: ' Town  hall ', seen })).toBe('fact_same');
    expect(await refused(path, { action: 'keep', over: foreign!.id, seen })).toBe('fact_changed');
    expect(await refused(path, { action: 'accept', seen })).toBe('invalid_request');
    expect(await refused(`/api/records/${id}/facts`, { label: 'Title', field: 'title' })).toBe('invalid_request');
    expect(await refused(`/api/records/${id}/facts`, { label: 'Only a name' })).toBe('invalid_request');
    expect(short(await read(id))).toEqual([['current', 'Venue', 'Town hall', '2026-05', null]]);
    await act(id, 'Town hall', { action: 'end' });
    expect(await refused(path, { action: 'check', seen: (await read(id)).facts[0]!.updatedAt })).toBe('fact_changed');
    app.store.deleteRecord(id);
    expect(await refused(path, { action: 'remove', seen })).toBe('not_found');
    expect(['2026', '2026-05', '2026-05-09'].map(factDate)).toEqual(['2026', '2026-05', '2026-05-09']);
  });
});
