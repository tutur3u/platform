import { afterEach, expect, test } from 'bun:test';
import { chmodSync, renameSync, rmSync } from 'node:fs';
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
    note: (project: string) => dispatch(app.routes, new Request('http://localhost/api/collections/default-notes/records', { method: 'POST', headers: { 'content-type': 'application/json', 'x-lumen-project': project }, body: JSON.stringify({ data: { title: 'One' } }) })),
    /** Its folder stays, and its database is gone at the next start. */
    lose: (id: string) => { app.close(); for (const end of ['', '-wal', '-shm']) rmSync(join(data.home, 'projects', id, `lumen.db${end}`), { force: true }); app = openApp(data.home, options); },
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

test('a project that lost its database does not keep a person from the others, whether it was chosen or used last', async () => {
  const s = open();
  const { root } = await s.list();
  const [garden, pond, unopened] = [await s.add('Garden'), await s.add('Pond'), await s.add('Unopened')];
  for (const { id } of [pond, garden]) await s.note(id);
  s.set('notes', JSON.stringify({ [garden.id]: { used: 3 }, [pond.id]: { used: 2 }, [root]: { used: 1 } }));
  s.reopen();
  const choose = async (project: string) => { await s.post('workspaces/start', { project }); return (await s.list()).opens; };
  expect([await choose(garden.id), await choose('last')]).toEqual([garden.id, garden.id]);
  s.lose(garden.id);
  expect([await choose(garden.id), await choose('last')]).toEqual([root, pond.id]);
  await expect(s.note(garden.id)).rejects.toThrow('project_database_missing');
  // The choice stays, and the project is still in the list.
  await choose(garden.id);
  const list = await s.list();
  expect([list.start, list.workspaces.flatMap(({ projects }) => projects.map(({ id }) => id)).includes(garden.id)]).toEqual([garden.id, true]);
  // One that was made and never opened has no database yet, and still counts.
  expect(await choose(unopened.id)).toBe(unopened.id);
  // While the first project is deleted, its address leads to one that opens.
  await choose(garden.id);
  await s.remove(root, 'General');
  expect([(await s.list()).opens, s.app().startPath()]).toEqual([pond.id, `/project/${pond.id}`]);
  // With no other one that opens, it leads nowhere else, and never to itself. The first project stays marked as deleted and can be restored there.
  await s.remove(unopened.id, 'Unopened');
  s.lose(pond.id);
  expect([(await s.list()).opens, s.app().startPath()]).toEqual([root, undefined]);
  expect(s.app().db.query("SELECT 1 FROM meta WHERE key = 'setting.projects.first'").get()).not.toBeNull();
});

test('the list says which project should have opened with Lumen and why it could not', async () => {
  const s = open();
  const { root } = await s.list();
  const [garden, pond] = [await s.add('Garden'), await s.add('Pond')];
  for (const { id } of [garden, pond]) await s.note(id);
  s.reopen();
  const now = async () => { const { opens, missed } = await s.list(); return [opens, missed]; };
  await s.post('workspaces/start', { project: garden.id });
  expect(await now()).toEqual([garden.id, undefined]);
  // Its files are there but cannot be looked at for the moment.
  chmodSync(s.folder(garden.id), 0o000);
  try { expect(await now()).toEqual([root, { id: garden.id, why: 'unreadable' }]); } finally { chmodSync(s.folder(garden.id), 0o700); }
  expect(await now()).toEqual([garden.id, undefined]);
  renameSync(s.folder(garden.id), `${s.folder(garden.id)}-lost`);
  expect(await now()).toEqual([root, { id: garden.id, why: 'folder' }]);
  renameSync(`${s.folder(garden.id)}-lost`, s.folder(garden.id));
  s.lose(garden.id);
  expect(await now()).toEqual([root, { id: garden.id, why: 'database' }]);
  // With the one used last it is the same, but nobody misses a project that was never open.
  await s.post('workspaces/start', { project: 'last' });
  s.set('notes', '{}');
  expect((await now())[1]).toBeUndefined();
  s.set('notes', JSON.stringify({ [garden.id]: { used: 3 }, [pond.id]: { used: 2 }, [root]: { used: 1 } }));
  expect(await now()).toEqual([pond.id, { id: garden.id, why: 'database' }]);
  // A person who deleted the chosen project knows why another one opens.
  await s.post('workspaces/start', { project: pond.id });
  await s.remove(pond.id, 'Pond');
  expect(await now()).toEqual([root, undefined]);
  // While the first project is deleted, its address leads on, and the reason goes along.
  await s.post(`deleted-projects/${pond.id}/restore`, {});
  await s.post('workspaces/start', { project: garden.id });
  await s.remove(root, 'General');
  expect([await now(), s.app().startPath()]).toEqual([[pond.id, { id: garden.id, why: 'database' }], `/project/${pond.id}`]);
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
