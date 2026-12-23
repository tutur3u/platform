import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { buildAssets } from '../src/server/assets';
import { startServer } from '../src/server/server';
import { newSessionToken } from '../src/server/token';
import type { Directory, LocalProject } from '../src/workspaces/catalog';
import { memoryKeychain, temporaryHome } from './helpers';

const { home, cleanup } = temporaryHome();
const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
const token = newSessionToken();
let server: ReturnType<typeof startServer>;
let garden: LocalProject;
let root: string;
beforeAll(async () => {
  server = startServer({ port: 0, token, routes: app.routes, assets: await buildAssets(), rootProjectId: app.rootProjectId, startPath: app.startPath });
});
afterAll(() => { server.stop(true); app.close(); cleanup(); });

const call = async <T>(method: string, path: string, body?: object, project?: string) => {
  const response = await fetch(`http://127.0.0.1:${server.port}${path}`, { method, body: JSON.stringify(body),
    headers: { 'x-lumen-token': token, 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) } });
  if (!response.ok) throw new Error(`${path} ${response.status}`);
  return await response.json() as T;
};

/** The requests an update sends to see that the new version works, exactly as it sends them. */
async function healthy() {
  const get = (path: string, headers: Record<string, string>) => fetch(`http://127.0.0.1:${server.port}${path}`, { headers, redirect: 'error', signal: AbortSignal.timeout(20_000) });
  const meta = await get('/api/meta', { 'x-lumen-token': token });
  const list = await get('/api/collections', { 'x-lumen-token': token });
  const script = await get('/assets/app.js', {});
  expect([meta.ok, list.ok, script.ok, (await script.text()).length >= 100_000]).toEqual([true, true, true, true]);
  const { workspaces } = await (await get('/api/workspaces', { 'x-lumen-token': token })).json() as Directory;
  const projects = workspaces.flatMap((item) => item.projects);
  for (const { id } of projects) expect((await get('/api/collections', { 'x-lumen-token': token, 'x-lumen-project': id })).ok).toBe(true);
  return { version: (await meta.json() as { version: string }).version, datasets: (await list.json() as unknown[]).length, projects: projects.map(({ id }) => id) };
}

/** What an update counts before and after, so that no data is lost by it. */
function census() {
  const projects = join(home, 'projects');
  return [home, ...(existsSync(projects) ? readdirSync(projects) : []).map((name) => join(projects, name))].filter((folder) => existsSync(join(folder, 'lumen.db'))).map((folder) => {
    const db = new Database(join(folder, 'lumen.db'), { readonly: true });
    try { return [folder, db.query('SELECT count(*) AS n FROM records WHERE deleted=0').get(), db.query('PRAGMA user_version').get()]; } finally { db.close(); }
  });
}

test('an update sees a working Lumen and the same counts while the first project is deleted', async () => {
  root = (await call<Directory>('GET', '/api/workspaces')).root;
  garden = await call<LocalProject>('POST', '/api/workspaces', { name: 'Outside', project: 'Garden' });
  await call('POST', '/api/collections/default-notes/records', { data: { title: 'Harbour' } });
  await call('POST', '/api/collections/default-notes/records', { data: { title: 'Roses' } }, garden.id);
  const before = await healthy();
  const counted = census();
  expect(before.projects).toEqual([root, garden.id]);
  await call('POST', `/api/workspaces/${root}/delete`, { name: 'General' });
  expect(await healthy()).toEqual({ version: before.version, datasets: 0, projects: [garden.id] });
  expect(census()).toEqual(counted);
});

test('the main address leads to the project that is left, and to the first one again once it is back', async () => {
  const visit = async (path: string) => {
    const response = await fetch(`http://127.0.0.1:${server.port}${path}`, { redirect: 'manual' });
    return [response.status, response.headers.get('location')];
  };
  expect(await visit('/')).toEqual([302, `/project/${garden.id}`]);
  expect(await visit(`/project/${root}`)).toEqual([302, '/']);
  expect(await visit(`/project/${garden.id}`)).toEqual([200, null]);
  // The one a person had open last, not the first in the list.
  const pond = await call<LocalProject>('POST', '/api/workspaces', { name: 'Water', project: 'Pond' });
  await call('GET', '/api/workspaces?window=1', undefined, pond.id);
  expect(await visit('/')).toEqual([302, `/project/${pond.id}`]);
  const counted = census();
  await call('POST', `/api/deleted-projects/${root}/restore`, {});
  expect(census()).toEqual(counted);
  expect(await visit('/')).toEqual([200, null]);
  expect((await healthy()).datasets).toBeGreaterThan(0);
});
