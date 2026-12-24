import { afterEach, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { AuditEvent } from '../src/audit/store';
import { bindProject, parseAccess } from '../src/mcp/project';
import type { Fetch } from '../src/net/pinned-fetch';
import { dispatch } from '../src/server/router';
import type { Directory, LocalProject } from '../src/workspaces/catalog';
import { type DeletedProject, KEEP_DAYS } from '../src/workspaces/trash';
import { memoryKeychain, temporaryHome } from './helpers';

const NOTES = 'collections/default-notes/records';
const MARK = 'setting.projects.first';
const cleanups: (() => void)[] = [];
afterEach(() => { for (const clean of cleanups.splice(0).reverse()) clean(); });

/** Every row of a data folder, without the list of projects, its marks and the audit, which are Lumen's own. */
function content(home: string) {
  const db = new Database(join(home, 'lumen.db'), { readonly: true });
  try {
    const tables = db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'audit_%' AND name NOT LIKE 'local_%' ORDER BY name").all() as { name: string }[];
    return Object.fromEntries(tables.map(({ name }) => [name, JSON.stringify(db.query(`SELECT * FROM "${name}"${name === 'meta' ? " WHERE key NOT LIKE 'setting.projects.%' ORDER BY key" : ''}`).values())]));
  } finally { db.close(); }
}

async function scope(localFetch?: Fetch, autopilot = false) {
  const temporary = temporaryHome();
  const options = { keychain: memoryKeychain(), logsPath: ':memory:', localFetch, autopilot, fetch: async () => { throw new Error('No live calls'); } };
  let app = openApp(temporary.home, options);
  cleanups.push(temporary.cleanup, () => app.close());
  const request = <R = unknown>(project: string | undefined, path: string, body?: object, method = body ? 'POST' : 'GET') =>
    dispatch(app.routes, new Request('http://localhost/api/' + path, {
      method, body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) },
    })) as Promise<R>;
  const { root, workspaces: [personal] } = await request<Directory>(undefined, 'workspaces');
  await request(undefined, NOTES, { data: { title: 'Harbour secret' } });
  const s = {
    home: temporary.home, options, request, root, personal: personal!.id, app: () => app, db: () => app.db,
    add: (name: string, workspaceId?: string) => request<LocalProject>(undefined, 'workspaces', workspaceId ? { workspaceId, name } : { name: `${name} space`, project: name }),
    names: async () => (await request<Directory>(undefined, 'workspaces')).workspaces.map((ws) => `${ws.name}: ${ws.projects.map((item) => item.name).join(' ')}`),
    deleted: async () => (await request<{ projects: DeletedProject[] }>(undefined, 'deleted-projects')).projects,
    remove: (id: string, name = 'General') => request<{ ids: string[] }>(undefined, `workspaces/${id}/delete`, { name }),
    restore: (id: string) => request<LocalProject>(undefined, `deleted-projects/${id}/restore`, {}),
    folder: (id: string) => join(temporary.home, 'projects', id),
    reopen: () => { app.close(); app = openApp(temporary.home, options); },
  };
  return s;
}

test('the first project is deleted by a mark alone, and comes back whole, also after a restart', async () => {
  const s = await scope();
  const garden = await s.add('Garden');
  const before = content(s.home);
  await expect(s.remove(s.root, 'wrong')).rejects.toThrow('workspace_confirm');
  expect(await s.remove(s.root)).toEqual({ ids: [s.root] });
  for (const again of [false, true]) {
    if (again) s.reopen();
    expect(await s.names()).toEqual(['Garden space: Garden']);
    expect(await s.deleted()).toMatchObject([{ id: s.root, name: 'General', workspace: 'Personal', first: true }]);
    expect(s.app().startPath()).toBe(`/project/${garden.id}`);
    await expect(s.request(undefined, NOTES)).rejects.toThrow('workspace_deleted');
    // Its folder is Lumen's own, so it must never wait among those whose folders are erased.
    expect(s.db().query("SELECT value FROM meta WHERE key = 'setting.projects.deleted'").get()).toBeNull();
    // An older Lumen does not know the mark. It still finds the project in the list, as the first row.
    expect(s.db().query('SELECT id FROM local_projects ORDER BY rowid LIMIT 1').get()).toEqual({ id: s.root });
    expect(content(s.home)).toEqual(before);
  }
  expect(await s.restore(s.root)).toEqual({ id: s.root, name: 'General', workspaceId: s.personal });
  expect(await s.names()).toEqual(['Personal: General', 'Garden space: Garden']);
  expect(await s.request(undefined, NOTES)).toMatchObject({ total: 1, records: [{ data: { title: 'Harbour secret' } }] });
  expect([await s.deleted(), s.app().startPath()]).toEqual([[], undefined]);
  await expect(s.restore(s.root)).rejects.toThrow('workspace_missing');
  // Once more, now that it opened like any other project.
  await s.remove(s.root);
  await expect(s.request(s.root, NOTES)).rejects.toThrow('workspace_deleted');
});

test('the only project stays, also when the folders of the others are gone', async () => {
  const s = await scope();
  for (const id of [s.root, s.personal]) await expect(s.remove(id, id === s.root ? 'General' : 'Personal')).rejects.toThrow('workspace_last');
  const garden = await s.add('Garden');
  const pond = await s.add('Pond', garden.workspaceId);
  for (const id of [garden.id, pond.id]) renameSync(s.folder(id), `${s.folder(id)}-lost`);
  const list = await s.names();
  await expect(s.remove(s.root)).rejects.toThrow('workspace_last');
  expect([await s.names(), await s.deleted()]).toEqual([list, []]);
  renameSync(`${s.folder(pond.id)}-lost`, s.folder(pond.id));
  await s.remove(s.root);
  expect(s.app().startPath()).toBe(`/project/${pond.id}`);
  // What is left cannot go either, and nothing changes when that is tried.
  await expect(s.remove(garden.workspaceId, 'Garden space')).rejects.toThrow('workspace_last');
  expect(await s.names()).toEqual(['Garden space: Garden Pond']);
  // The last one that opens is lost while Lumen runs: the first project is there again, with everything.
  renameSync(s.folder(pond.id), `${s.folder(pond.id)}-lost`);
  expect(await s.names()).toEqual(['Personal: General', 'Garden space: Garden Pond']);
  expect(await s.request(undefined, NOTES)).toMatchObject({ total: 1 });
  expect(s.app().startPath()).toBeUndefined();
});

test('a mark that is damaged or names another project hides nothing', async () => {
  const s = await scope();
  const garden = await s.add('Garden');
  await s.remove(s.root);
  const good = (s.db().query('SELECT value FROM meta WHERE key = ?').get(MARK) as { value: string }).value;
  const set = (value: string) => { s.db().query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(MARK, value); };
  for (const wrong of ['', '{broken', 'null', '[]', '7', '"x"', good.replaceAll(s.root, garden.id), good.replace('"deletedAt":', '"was":'), good.replace(/"deletedAt":\d+/, '"deletedAt":"soon"'), good.replace('"name":"General"', '"name":1')]) {
    set(wrong);
    expect([wrong, await s.names()]).toEqual([wrong, ['Personal: General', 'Garden space: Garden']]);
    expect(await s.request(undefined, NOTES)).toMatchObject({ total: 1 });
    expect(await s.deleted()).toEqual([]);
  }
  set(good);
  expect(await s.names()).toEqual(['Garden space: Garden']);
});

test('it is never erased, by nobody and by no clean-up', async () => {
  const s = await scope();
  await s.add('Garden');
  const before = content(s.home);
  await s.remove(s.root);
  s.db().query('UPDATE meta SET value = json_set(value, ?, ?) WHERE key = ?').run('$.deletedAt', Date.now() - 10 * KEEP_DAYS * 86_400_000, MARK);
  await expect(s.request(undefined, `deleted-projects/${s.root}`, undefined, 'DELETE')).rejects.toThrow('workspace_missing');
  s.reopen();
  await Bun.sleep(100);
  expect((await s.deleted()).map(({ id }) => id)).toEqual([s.root]);
  expect(content(s.home)).toEqual(before);
  await s.restore(s.root);
  expect(await s.request(undefined, NOTES)).toMatchObject({ total: 1 });
});

test('its names are free while it is away, and it takes a number when they are used', async () => {
  const s = await scope();
  const garden = await s.add('Garden');
  await s.remove(s.root);
  // Its workspace went with it, so both names can be used again, in every way a name is given.
  await s.request(undefined, `workspaces/${garden.workspaceId}`, { name: 'Personal' }, 'PATCH');
  await s.request(undefined, `workspaces/${garden.id}`, { name: 'General' }, 'PATCH');
  expect(await s.names()).toEqual(['Personal: General']);
  expect(await s.restore(s.root)).toMatchObject({ id: s.root, name: 'General' });
  expect((await s.names()).sort()).toEqual(['Personal 2: General', 'Personal: General']);
  // In a workspace that stays, its own name can be taken by a new one, by a moved one and by one that comes back.
  const [next, other] = [await s.add('Next', s.personal), await s.add('Other')];
  await s.remove(s.root);
  const again = await s.add('general', s.personal);
  await s.remove(again.id, 'general');
  await s.request(undefined, `workspaces/${other.id}`, { name: 'General' }, 'PATCH');
  await s.request(undefined, `workspaces/${other.id}/move`, { before: next.id, workspaceId: s.personal });
  expect(await s.restore(again.id)).toMatchObject({ name: 'general 2' });
  expect(await s.restore(s.root)).toMatchObject({ workspaceId: s.personal });
  const names = (await s.request<Directory>(undefined, 'workspaces')).workspaces.find((ws) => ws.id === s.personal)!.projects.map((item) => item.name.toLowerCase());
  expect(new Set(names).size).toBe(4);
});

test('a whole workspace goes with the first project in it, and each comes back alone', async () => {
  const s = await scope();
  await s.add('Garden');
  const pond = await s.add('Pond', s.personal);
  expect((await s.remove(s.personal, 'Personal')).ids.sort()).toEqual([s.root, pond.id].sort());
  expect(await s.names()).toEqual(['Garden space: Garden']);
  expect((await s.deleted()).map(({ id, first }) => [id, first])).toEqual([[s.root, true], [pond.id, undefined]]);
  await s.restore(pond.id);
  expect(await s.names()).toEqual(['Personal: Pond', 'Garden space: Garden']);
  await s.restore(s.root);
  expect(await s.names()).toEqual(['Personal: General Pond', 'Garden space: Garden']);
});

test('an old tab is refused everywhere and never reaches another project', async () => {
  const s = await scope();
  const garden = await s.add('Garden');
  await s.request(garden.id, NOTES, { data: { title: 'Roses' } });
  await s.remove(s.root);
  const [first, other] = [content(s.home), content(s.folder(garden.id))];
  // Not part of any project: a pack always opens as a new project of its own, and the default for AI is asked for all of them, and so is where background AI is off.
  const shared = /^\/api\/(preferences|held|workspaces|deleted-projects|desktop|samples|ai-main|ai-off)\b/;
  let asked = 0;
  for (const route of s.app().routes.filter((item) => !shared.test(item.path))) {
    for (const project of [undefined, s.root]) {
      const open = !project && route.method === 'GET' && (route.path === '/api/meta' || route.path === '/api/collections');
      const answer = await s.request(project, route.path.slice(5).replace(/:\w+/g, 'default-notes'), route.method === 'GET' || route.method === 'DELETE' ? undefined : {}, route.method).then(() => 'answered', (error: { code?: string }) => error.code);
      expect([route.method, route.path, project === undefined, answer]).toEqual([route.method, route.path, project === undefined, open ? 'answered' : 'workspace_deleted']);
      asked++;
    }
  }
  expect(asked).toBeGreaterThan(100);
  expect(await s.request<unknown>(undefined, 'collections')).toEqual([]);
  expect(JSON.stringify(await s.request(undefined, 'meta'))).not.toMatch(/Harbour|General|Roses/);
  expect([content(s.home), content(s.folder(garden.id))]).toEqual([first, other]);
  expect(await s.request(garden.id, NOTES)).toMatchObject({ total: 1 });
});

test('an answer that runs is ended by the delete, and nothing is sent to a model after it', async () => {
  let sent = 0;
  let ended = false;
  const waiting = Promise.withResolvers<void>();
  const s = await scope(async (url, init) => {
    const { pathname } = new URL(String(url));
    if (pathname !== '/api/chat') return Response.json({});
    sent++;
    waiting.resolve();
    return new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => { ended = true; reject(init!.signal!.reason); }, { once: true }));
  });
  await s.add('Garden');
  const { records: [record] } = await s.request<{ records: { id: string }[] }>(undefined, NOTES);
  const question = { recordIds: [record!.id], question: 'What is it?', provider: 'ollama', model: 'test' };
  const answer = s.request(undefined, 'collections/default-notes/ask', question).then(() => 'answered', (error: { code?: string }) => error.code);
  await waiting.promise;
  const { generation } = s.app();
  await s.remove(s.root);
  expect([await answer, ended, sent]).toEqual(['workspace_deleted', true, 1]);
  // Work that holds the old service is refused as well, not only a request.
  await expect(generation.ask({ collectionId: 'default-notes', locale: 'en', ...question })).rejects.toThrow('workspace_deleted');
  const make = { collectionId: 'default-notes', provider: 'ollama', model: 'test', instruction: 'More', count: 1 };
  await expect(generation.run(make)).rejects.toThrow('workspace_deleted');
  await expect(generation.stream(make)).rejects.toThrow('workspace_deleted');
  await expect(generation.workspaceText({ provider: 'ollama', model: 'test', system: 'x', prompt: 'x', operation: 'process' })).rejects.toThrow('workspace_deleted');
  await expect(s.request(undefined, 'collections/default-notes/ask', question)).rejects.toThrow('workspace_deleted');
  expect(sent).toBe(1);
});

test('its background work does not start after a restart, and starts again once it is back', async () => {
  const sent: string[] = [];
  const s = await scope(async (_url, init) => {
    const { input = [] } = JSON.parse(String(init?.body ?? '{}')) as { input?: string[] };
    sent.push(...input);
    return Response.json({ embeddings: input.map(() => [1, 2]) });
  }, true);
  await s.add('Garden');
  await s.remove(s.root);
  for (const [key, value] of [['embeddings.provider', 'ollama'], ['embeddings.model', 'tiny-embed']] as const) s.app().store.setSetting(key, value);
  s.reopen();
  await Bun.sleep(400);
  expect(sent).toEqual([]);
  await s.restore(s.root);
  await s.request(undefined, NOTES);
  for (let i = 0; i < 400 && !sent.length; i++) await Bun.sleep(10);
  expect(sent.join()).toContain('Harbour secret');
});

test('a connected program that names no project, or this one, is refused', async () => {
  const s = await scope();
  const garden = await s.add('Garden');
  const use = (...args: string[]) => bindProject(s.home, parseAccess(args), (action) => action(), s.options)(new AbortController().signal, async ({ project }) => project.name);
  expect([await use(), await use('--project', garden.id)]).toEqual(['General', 'Garden']);
  await s.remove(s.root);
  for (const args of [[], ['--project', s.root]]) await expect(use(...args)).rejects.toThrow('workspace_deleted');
  expect(await use('--project', garden.id)).toBe('Garden');
});

test('the history says that it was deleted and restored, with ids only', async () => {
  const s = await scope();
  await s.add('Garden');
  await s.remove(s.root);
  await s.restore(s.root);
  const { events } = await s.request<{ events: AuditEvent[] }>(undefined, 'audit');
  expect(events.filter((event) => event.entity === s.root).map(({ action, outcome }) => [action, outcome]).reverse()).toEqual([
    ['POST /api/workspaces/:id/delete', 'accepted'], ['POST /api/deleted-projects/:id/restore', 'accepted']]);
  expect(existsSync(s.folder(s.root))).toBe(false);
  expect(readdirSync(join(s.home, 'projects'))).toHaveLength(1);
});

test('the commands that use the first project are refused, and work again once it is back', async () => {
  const s = await scope();
  await s.add('Garden');
  await s.remove(s.root);
  s.app().close();
  const run = (...args: string[]) => {
    const { exitCode, stdout, stderr } = Bun.spawnSync([process.execPath, 'src/cli.ts', ...args], { cwd: join(import.meta.dir, '..'), stdout: 'pipe', stderr: 'pipe',
      env: { HOME: join(s.home, 'home'), LUMEN_HOME: s.home, PATH: process.env.PATH ?? '', LUMEN_KEYCHAIN: 'off' } });
    return [exitCode, stdout.toString() + stderr.toString()] as const;
  };
  for (const args of [['collections'], ['export', 'default-notes'], ['keys', 'delete', 'openai']]) {
    const [code, said] = run(...args);
    expect([args[0], code, said.includes('which is in Recently deleted'), /Harbour|Garden/.test(said)]).toEqual([args[0], 1, true, false]);
  }
  s.reopen();
  await s.restore(s.root);
  s.app().close();
  expect(run('export', 'default-notes')).toEqual([0, expect.stringContaining('Harbour secret')]);
  s.reopen();
  // Each command is its own program, which takes longer on a busy computer.
}, 30_000);

test('once the first project is shown again and used, it does not vanish when another one opens again', async () => {
  const s = await scope();
  const garden = await s.add('Garden');
  const mark = () => s.db().query('SELECT value FROM meta WHERE key = ?').get(MARK);
  const lose = () => renameSync(s.folder(garden.id), `${s.folder(garden.id)}-lost`);
  const find = () => renameSync(`${s.folder(garden.id)}-lost`, s.folder(garden.id));
  await s.remove(s.root);
  // Nobody used it, and an update only looked whether Lumen works: it is still deleted.
  lose();
  expect(await s.names()).toEqual(['Personal: General', 'Garden space: Garden']);
  for (const path of ['meta', 'collections']) await s.request(undefined, path);
  find();
  expect(await s.names()).toEqual(['Garden space: Garden']);
  // Someone works in it.
  lose();
  await s.request(undefined, NOTES, { data: { title: 'Written meanwhile' } });
  expect(mark()).toBeNull();
  find();
  expect(await s.names()).toEqual(['Personal: General', 'Garden space: Garden']);
  expect(await s.request(undefined, NOTES)).toMatchObject({ total: 2 });
  // Someone only changes the list in which it stands, in any way.
  for (const change of [() => s.add('Pond'), () => s.request(undefined, `workspaces/${s.personal}`, { name: 'Home' }, 'PATCH'), () => s.request(undefined, `workspaces/${s.root}/move`, { before: null })]) {
    await s.remove(s.root);
    const others = (await s.request<Directory>(undefined, 'workspaces')).workspaces.flatMap((ws) => ws.projects);
    for (const { id } of others) renameSync(s.folder(id), `${s.folder(id)}-lost`);
    await change();
    for (const { id } of others) renameSync(`${s.folder(id)}-lost`, s.folder(id));
    expect([mark(), (await s.names()).join().includes('General')]).toEqual([null, true]);
  }
});

test('an old tab does not change the settings of the deleted project, and other windows keep theirs', async () => {
  const s = await scope();
  const garden = await s.add('Garden');
  const change = (values: object, project?: string) => s.request(project, 'preferences', values, 'PATCH');
  const saved = () => s.request<Record<string, string>>(undefined, 'preferences');
  await change({ 'lumen.graph.layout': 'old', 'lumen.theme': 'light' });
  await s.remove(s.root);
  const own = `project.${garden.id}.lumen.graph.layout`;
  // Another window knows the first project's settings too, so its own ones must not fail because of them.
  expect(await change({ 'lumen.graph.layout': 'new', [`project.${s.root}.lumen.provider`]: 'openai', 'lumen.theme': 'dark', [own]: 'mine' }, garden.id)).toEqual({ ok: true });
  expect(await saved()).toEqual({ 'lumen.graph.layout': 'old', 'lumen.theme': 'dark', [own]: 'mine' });
  const { events } = await s.request<{ events: AuditEvent[] }>(undefined, 'workspaces/history');
  expect(events.filter((event) => event.action === 'PATCH /api/preferences').map((event) => event.entity).sort()).toEqual(['lumen.graph.layout', 'lumen.theme', 'lumen.theme', own].sort());
  await s.restore(s.root);
  await change({ 'lumen.graph.layout': 'new' });
  expect(await saved()).toMatchObject({ 'lumen.graph.layout': 'new' });
});

test('its workspace keeps a new name and its place when the last other project is moved out', async () => {
  const s = await scope();
  const garden = await s.add('Garden');
  const pond = await s.add('Pond', s.personal);
  await s.remove(s.root);
  await s.request(undefined, `workspaces/${s.personal}`, { name: 'Home' }, 'PATCH');
  await s.request(undefined, `workspaces/${pond.id}/move`, { before: null, workspaceId: garden.workspaceId });
  expect(await s.names()).toEqual(['Home: ', 'Garden space: Garden Pond']);
  expect(await s.deleted()).toMatchObject([{ name: 'General', workspace: 'Home' }]);
  // Left empty, it can be deleted like any other, and comes back with the project.
  expect(await s.remove(s.personal, 'Home')).toEqual({ ids: [] });
  expect(await s.names()).toEqual(['Garden space: Garden Pond']);
  s.reopen();
  await s.restore(s.root);
  expect(await s.names()).toEqual(['Home: General', 'Garden space: Garden Pond']);
});

test('a name given in an older Lumen meanwhile stays, and a mark of the first kind still works', async () => {
  const s = await scope();
  const garden = await s.add('Garden');
  await s.remove(s.root);
  s.db().query('UPDATE local_projects SET name = ? WHERE id = ?').run('Renamed', s.root);
  expect(await s.deleted()).toMatchObject([{ name: 'Renamed', workspace: 'Personal' }]);
  // That name is lent out as well, and comes back.
  await s.request(undefined, `workspaces/${garden.workspaceId}`, { name: 'Personal' }, 'PATCH');
  await s.request(undefined, `workspaces/${garden.id}`, { name: 'Renamed' }, 'PATCH');
  await s.request(undefined, `workspaces/${garden.workspaceId}`, { name: 'Garden space' }, 'PATCH');
  await s.restore(s.root);
  expect((await s.names()).sort()).toEqual(['Garden space: Renamed', 'Personal: Renamed']);
  // Build 53 wrote neither what happens to the workspace nor which names were lent.
  await s.remove(s.root, 'Renamed');
  s.db().query("UPDATE meta SET value = json_remove(value, '$.workspaceToo', '$.lent') WHERE key = ?").run(MARK);
  s.db().query('UPDATE local_projects SET name = ? WHERE id = ?').run('Renamed 2', s.root);
  expect([await s.names(), (await s.deleted())[0]!.name]).toEqual([['Garden space: Renamed'], 'Renamed']);
  expect(await s.restore(s.root)).toMatchObject({ name: 'Renamed' });
});

test('the history of all projects can be read while the first one is deleted, without its other lines', async () => {
  const s = await scope();
  const garden = await s.add('Garden');
  await s.remove(s.root);
  const { events } = await s.request<{ events: AuditEvent[] }>(garden.id, 'workspaces/history');
  expect(events.map(({ action, entity }) => [action, entity])).toEqual([['POST /api/workspaces/:id/delete', s.root], ['POST /api/workspaces', null]]);
  // A record was made there too. That line belongs to the project, not to the list.
  expect(s.db().query("SELECT count(*) AS n FROM audit_events WHERE action LIKE '%records%'").get()).toEqual({ n: 1 });
  expect(await s.request(garden.id, 'workspaces/history?q=nothing-like-this')).toMatchObject({ events: [] });
  expect(await s.request(garden.id, 'workspaces/history/verify')).toMatchObject({ valid: true });
});
