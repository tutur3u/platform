import { afterEach, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { dispatch } from '../src/server/router';
import { beside, type Move, moved, placeOf, step } from '../src/ui/lib/project-order';
import type { Directory, LocalProject } from '../src/workspaces/catalog';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const clean of cleanups.splice(0).reverse()) clean(); });

function open() {
  const data = temporaryHome();
  const options = { keychain: memoryKeychain(), logsPath: ':memory:' };
  let app = openApp(data.home, options);
  cleanups.push(data.cleanup, () => app.close());
  const request = <T>(method: string, path: string, body?: object, project?: string) => dispatch(app.routes, new Request('http://localhost/api/' + path, {
    method, headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) }, ...(body && { body: JSON.stringify(body) }) })) as Promise<T>;
  const list = (project?: string) => request<Directory>('GET', 'workspaces', undefined, project);
  const show = (project?: string) => request<Directory>('GET', 'workspaces?window=1', undefined, project);
  return {
    request, list, show, db: () => app.db, folder: (id: string) => join(data.home, 'projects', id),
    add: (name: string, workspaceId?: string) => request<LocalProject>('POST', 'workspaces', workspaceId ? { name, workspaceId } : { name: `${name} space`, project: name }),
    move: ({ id, ...body }: Move) => request('POST', `workspaces/${id}/move`, body),
    names: async () => (await list()).workspaces.map((ws) => `${ws.name}: ${ws.projects.map((item) => item.name).join(' ')}`),
    note: async (title: string, project?: string) => { await request('POST', 'collections/default-notes/records', { data: { title } }, project); },
    reopen: () => { app.close(); app = openApp(data.home, options); },
  };
}

test('workspaces and projects keep the order they were put in, and new ones come last', async () => {
  const s = open();
  const { root, workspaces: [personal] } = await s.list();
  const a = await s.add('A', personal!.id);
  const b = await s.add('B', personal!.id);
  const c = await s.add('C');
  expect(await s.names()).toEqual(['Personal: General A B', 'C space: C']);
  await s.move({ id: b.id, before: root });
  await s.move({ id: c.workspaceId, before: personal!.id });
  expect(await s.names()).toEqual(['C space: C', 'Personal: B General A']);
  s.reopen();
  const d = await s.add('D', personal!.id);
  await s.add('E');
  expect(await s.names()).toEqual(['C space: C', 'Personal: B General A D', 'E space: E']);
  await s.move({ id: b.id, before: null });
  expect(await s.names()).toEqual(['C space: C', 'Personal: General A D B', 'E space: E']);
  // The first project stays the one at the main address, wherever it stands. A deleted one comes back to its place.
  expect((await s.list()).root).toBe(root);
  await s.request('POST', `workspaces/${a.id}/delete`, { name: 'A' });
  await s.request('POST', `deleted-projects/${a.id}/restore`, {});
  expect(await s.names()).toEqual(['C space: C', 'Personal: General A D B', 'E space: E']);
  // A damaged order is no order, and what cannot be meant changes nothing.
  for (const wrong of [{ id: a.id, before: a.id }, { id: a.id, before: 1 }, { id: personal!.id, before: null, workspaceId: c.workspaceId }]) await expect(s.move(wrong as Move)).rejects.toThrow('invalid_request');
  for (const gone of [{ id: crypto.randomUUID(), before: null }, { id: a.id, before: c.id }, { id: a.id, before: null, workspaceId: d.id }]) await expect(s.move(gone)).rejects.toThrow('workspace_missing');
  expect(await s.names()).toEqual(['C space: C', 'Personal: General A D B', 'E space: E']);
  s.db().run("UPDATE meta SET value = '{broken' WHERE key = 'setting.projects.order'");
  expect(await s.names()).toEqual(['Personal: General B D A', 'C space: C', 'E space: E']);
});

test('a project goes to another workspace with everything in it, and a workspace left empty can be deleted', async () => {
  const s = open();
  const { root, workspaces: [personal] } = await s.list();
  const bridge = await s.add('Bridge');
  await s.note('Harbour bridge', bridge.id);
  await s.move({ id: bridge.id, before: root, workspaceId: personal!.id });
  expect(await s.names()).toEqual(['Personal: Bridge General', 'Bridge space: ']);
  expect(await s.request('GET', 'collections/default-notes/records', undefined, bridge.id)).toMatchObject({ total: 1 });
  await s.add('bridge', bridge.workspaceId);
  await expect(s.move({ id: bridge.id, before: null, workspaceId: bridge.workspaceId })).rejects.toThrow('workspace_duplicate');
  expect((await s.names())[0]).toBe('Personal: Bridge General');
  // The first project can leave its workspace too, and then that one is like any other.
  await s.move({ id: bridge.id, before: null, workspaceId: (await s.add('C')).workspaceId });
  await s.move({ id: root, before: null, workspaceId: bridge.workspaceId });
  expect(await s.names()).toEqual(['Personal: ', 'Bridge space: bridge General', 'C space: C Bridge']);
  expect(await s.request('POST', `workspaces/${personal!.id}/delete`, {})).toEqual({ ids: [] });
  s.reopen();
  expect(await s.names()).toEqual(['Bridge space: bridge General', 'C space: C Bridge']);
  expect((await s.list()).root).toBe(root);
});

test('the list says how many records a project has and when it was open, and reads a file again only after it changed', async () => {
  const s = open();
  const { root } = await s.list();
  const [a, b] = [await s.add('A'), await s.add('B')];
  const of = async (id: string, project?: string) => (await s.list(project)).workspaces.flatMap((ws) => ws.projects).find((item) => item.id === id)!;
  await s.note('One');
  await s.note('One', a.id);
  await s.note('Two', a.id);
  expect((await of(root)).used).toBeUndefined();
  await s.show();
  expect(await of(root)).toMatchObject({ records: 1, used: expect.any(Number) });
  expect(await of(a.id)).toMatchObject({ records: 2 });
  // Never open: no number, and no file made only to count.
  expect(await of(b.id)).toEqual({ id: b.id, name: 'B', workspaceId: b.workspaceId });
  expect('used' in await of(a.id)).toBe(false);
  // A program that asks for the list is not a person who opens the project.
  expect((await of(a.id, a.id)).used).toBeUndefined();
  await s.show(a.id);
  expect((await of(a.id)).used).toBeGreaterThan(Date.now() - 60_000);
  s.reopen();
  await s.list();
  // The number is remembered: with a wrong one put in its place, an unchanged file is not opened to correct it.
  const saved = () => JSON.parse((s.db().query("SELECT value FROM meta WHERE key = 'setting.projects.notes'").get() as { value: string }).value) as Record<string, { records: number }>;
  const wrong = saved();
  wrong[a.id]!.records = 70;
  s.db().query("UPDATE meta SET value = ? WHERE key = 'setting.projects.notes'").run(JSON.stringify(wrong));
  expect((await of(a.id)).records).toBe(70);
  const other = new Database(join(s.folder(a.id), 'lumen.db'));
  other.run('UPDATE records SET deleted = 1 WHERE id = (SELECT id FROM records WHERE deleted = 0 LIMIT 1)');
  other.close();
  expect((await of(a.id)).records).toBe(1);
  // Nothing about a deleted project stays in these notes.
  await s.request('POST', `workspaces/${a.id}/delete`, { name: 'A' });
  await s.list();
  expect(Object.keys(saved())).not.toContain(a.id);
});

test('the list still comes when its notes cannot be saved, and nothing is written when nothing changed', async () => {
  const s = open();
  const { root } = await s.list();
  await s.show();
  const changes = () => (s.db().query('SELECT total_changes() AS n').get() as { n: number }).n;
  const before = changes();
  await s.show();
  await s.list();
  expect(changes()).toBe(before);
  await s.note('One');
  s.db().run('PRAGMA query_only = 1');
  try {
    expect((await s.show()).workspaces).toMatchObject([{ name: 'Personal', projects: [{ id: root, records: 1 }] }]);
  } finally { s.db().run('PRAGMA query_only = 0'); }
});

test('the page moves a row the way Lumen saves it', async () => {
  const s = open();
  const { root, workspaces: [personal] } = await s.list();
  const a = await s.add('A', personal!.id);
  const b = await s.add('B', personal!.id);
  const c = await s.add('C');
  const places = (list: Directory) => list.workspaces.map((ws) => [ws.id, ws.projects.map((item) => [item.id, item.workspaceId])]);
  const list = () => s.list();
  for (const plan of [
    (now: Directory) => step(now, a.id, 1), (now: Directory) => step(now, a.id, -1), (now: Directory) => step(now, c.workspaceId, -1),
    (now: Directory) => beside(now, b.id, root, false), (now: Directory) => beside(now, b.id, a.id, true), (now: Directory) => beside(now, root, c.id, false),
    (now: Directory) => beside(now, personal!.id, c.workspaceId, false), (now: Directory) => ({ id: root, before: null, workspaceId: personal!.id }),
  ]) {
    const before = await list();
    const change = plan(before)!;
    await s.move(change);
    expect(places(moved(before, change))).toEqual(places(await list()));
  }
  const now = await list();
  const ends = now.workspaces[0]!.projects;
  expect([step(now, ends[0]!.id, -1), step(now, ends.at(-1)!.id, 1), step(now, 'gone', 1)]).toEqual([undefined, undefined, undefined]);
  expect(placeOf(now, ends[0]!.id)).toEqual({ n: 1, total: ends.length });
  expect(moved(now, { id: ends[0]!.id, before: ends[1]?.id ?? null })).toBe(now);
});
