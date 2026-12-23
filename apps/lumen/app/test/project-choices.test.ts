import { afterEach, expect, test } from 'bun:test';
import { renameSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { dispatch } from '../src/server/router';
import type { Directory, LocalProject } from '../src/workspaces/catalog';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const clean of cleanups.splice(0).reverse()) clean(); });

function open() {
  const data = temporaryHome();
  const options = { keychain: memoryKeychain(), logsPath: ':memory:' };
  let app = openApp(data.home, options);
  cleanups.push(data.cleanup, () => app.close());
  const post = <T>(path: string, body: object) => dispatch(app.routes, new Request('http://localhost/api/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })) as Promise<T>;
  const list = (project?: string, query = '') => dispatch(app.routes, new Request('http://localhost/api/workspaces' + query, { headers: project ? { 'x-lumen-project': project } : {} })) as Promise<Directory>;
  return {
    post, list, use: (project: string) => list(project, '?window=1'), app: () => app,
    add: (name: string) => post<LocalProject>('workspaces', { name: `${name} space`, project: name }),
    remove: (id: string, name: string) => post(`workspaces/${id}/delete`, { name }),
    folder: (id: string) => join(data.home, 'projects', id),
    set: (key: string, value: string) => app.db.query("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(`setting.projects.${key}`, value),
    reopen: () => { app.close(); app = openApp(data.home, options); },
  };
}

test('Lumen opens the first project until another one, or the one used last, is chosen', async () => {
  const s = open();
  const { root } = await s.list();
  const [garden, pond] = [await s.add('Garden'), await s.add('Pond')];
  const now = async () => { const { start, opens } = await s.list(); return [start, opens]; };
  await s.use(pond.id);
  expect(await now()).toEqual([undefined, root]);
  await s.post('workspaces/start', { project: garden.id });
  s.reopen();
  expect(await now()).toEqual([garden.id, garden.id]);
  await s.post('workspaces/start', { project: 'last' });
  expect(await now()).toEqual(['last', pond.id]);
  await s.post('workspaces/start', { project: root });
  expect(await now()).toEqual([undefined, root]);
  for (const project of ['first', '', null, 1, garden.workspaceId, crypto.randomUUID()]) await expect(s.post('workspaces/start', { project })).rejects.toThrow('workspace_missing');
  expect(await now()).toEqual([undefined, root]);
});

test('a chosen project that is deleted or lost does not stop Lumen from opening, and counts again once it is back', async () => {
  const s = open();
  const { root } = await s.list();
  const [garden, pond] = [await s.add('Garden'), await s.add('Pond')];
  await s.use(pond.id);
  await s.post('workspaces/start', { project: garden.id });
  await s.remove(garden.id, 'Garden');
  expect(await s.list()).toMatchObject({ opens: root });
  expect((await s.list()).start).toBeUndefined();
  await s.post(`deleted-projects/${garden.id}/restore`, {});
  expect(await s.list()).toMatchObject({ start: garden.id, opens: garden.id });
  // While the first project is deleted, its address leads to the chosen one, and to the one used last when that is lost.
  await s.remove(root, 'General');
  expect([(await s.list()).opens, s.app().startPath()]).toEqual([garden.id, `/project/${garden.id}`]);
  renameSync(s.folder(garden.id), `${s.folder(garden.id)}-lost`);
  expect([(await s.list()).opens, s.app().startPath()]).toEqual([pond.id, `/project/${pond.id}`]);
});

test('a workspace keeps its icon and color through a delete, and wrong or damaged ones show as none', async () => {
  const s = open();
  const garden = await s.add('Garden');
  const look = async () => { const { icon, color } = (await s.list()).workspaces.find((ws) => ws.id === garden.workspaceId)!; return [icon, color]; };
  const choose = (body: object, id = garden.workspaceId) => s.post(`workspaces/${id}/look`, body);
  await choose({ icon: 'Leaf', color: 'green' });
  expect(await look()).toEqual(['Leaf', 'green']);
  await s.remove(garden.workspaceId, 'Garden space');
  await s.post(`deleted-projects/${garden.id}/restore`, {});
  s.reopen();
  expect(await look()).toEqual(['Leaf', 'green']);
  await expect(choose({ icon: '<b>', color: 'green' })).rejects.toThrow('invalid_icon');
  await expect(choose({ icon: 'Leaf', color: 'url(x)' })).rejects.toThrow('invalid_request');
  // Only a workspace has a look, not a project.
  await expect(choose({ icon: 'Leaf' }, garden.id)).rejects.toThrow('workspace_missing');
  expect(await look()).toEqual(['Leaf', 'green']);
  await choose({ icon: null, color: 'blue' });
  expect(await look()).toEqual([undefined, 'blue']);
  for (const wrong of ['{broken', '[]', 'null', JSON.stringify({ [garden.workspaceId]: { icon: 7, color: 'red' } }), JSON.stringify({ [garden.workspaceId]: null })]) {
    s.set('looks', wrong);
    expect([wrong, await look()]).toEqual([wrong, [undefined, undefined]]);
  }
  await choose({});
  expect(s.app().db.query("SELECT value FROM meta WHERE key = 'setting.projects.looks'").get()).toBeNull();
});
