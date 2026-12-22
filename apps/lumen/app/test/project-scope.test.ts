import { expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { dispatch } from '../src/server/router';
import type { Directory, LocalProject } from '../src/workspaces/catalog';
import { memoryKeychain, temporaryHome } from './helpers';

function scope() {
  const temporary = temporaryHome();
  const options = { keychain: memoryKeychain(), logsPath: ':memory:' };
  let app = openApp(temporary.home, options);
  const request = <T>(project: string | undefined, path: string, body?: object, method = body ? 'POST' : 'GET') =>
    dispatch(app.routes, new Request('http://localhost/api/' + path, {
      method, body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(project !== undefined ? { 'x-lumen-project': project } : {}) },
    })) as Promise<T>;
  return {
    request,
    reopen: () => { app.close(); app = openApp(temporary.home, options); },
    close: () => { app.close(); temporary.cleanup(); },
  };
}

test('existing records stay in the original project and different tabs keep independent state across restart', async () => {
  const { request, reopen, close } = scope();
  try {
    const notes = 'collections/default-notes/records';
    const initial = await request<Directory>(undefined, 'workspaces');
    const home = initial.current;
    const first = await request<{ id: string }>(undefined, notes, { data: { title: 'Original notebook' } });
    const work = await request<LocalProject>(undefined, 'workspaces', { name: 'Research', project: 'North' });
    const sibling = await request<LocalProject>(work.id, 'workspaces', { workspaceId: work.workspaceId, name: 'South' });
    const [north, south] = await Promise.all([work.id, sibling.id].map((project, i) =>
      request<{ id: string }>(project, notes, { data: { title: i ? 'Forest' : 'Harbor' } })));
    const chat = await request<{ id: string }>(work.id, 'chat', { title: 'Private draft' });
    const studio = await request<{ revision: string }>(work.id, 'studio');
    await request(work.id, 'studio/entries', { revision: studio.revision, kind: 'memory', title: 'Units', body: 'Use metres.' });
    await request(home, 'workspaces/' + work.id, { name: 'Northern region' }, 'PATCH');
    reopen();
    const directory = await request<Directory>(work.id, 'workspaces');
    expect(directory.current).toBe(work.id);
    expect(directory.workspaces[1]?.projects.map((entry) => entry.name)).toEqual(['Northern region', 'South']);
    expect(await request(home, 'records/' + first.id)).toMatchObject({ data: { title: 'Original notebook' } });
    expect(await request(work.id, 'records/' + north!.id)).toMatchObject({ data: { title: 'Harbor' } });
    expect(await request(sibling.id, 'records/' + south!.id)).toMatchObject({ data: { title: 'Forest' } });
    await expect(request(work.id, 'records/' + first.id)).rejects.toThrow();
    await expect(request(sibling.id, 'chat/' + chat.id)).rejects.toThrow();
    expect(await request(sibling.id, 'studio')).toMatchObject({ entries: [] });
    expect(await request(work.id, 'studio')).toMatchObject({ entries: [{ title: 'Units' }] });
    const backup = await request<{ content: string }>(sibling.id, 'data/export');
    expect(backup.content).toContain('Forest');
    expect(backup.content).not.toMatch(/Harbor|Original notebook|Private draft|Use metres/);
  } finally { close(); }
});

test('missing project targets never silently route writes to the original folder', async () => {
  const { request, close } = scope();
  try {
    for (const project of ['', '..', crypto.randomUUID()]) {
      await expect(request(project, 'collections/default-notes/records', { data: { title: 'Wrong target' } })).rejects.toThrow('workspace_missing');
    }
    expect(await request(undefined, 'collections/default-notes/records')).toMatchObject({ total: 0 });
    const { workspaces } = await request<Directory>(undefined, 'workspaces');
    await expect(request(undefined, 'workspaces', { name: '  ', project: 'New' })).rejects.toThrow();
    await expect(request(undefined, 'workspaces', { workspaceId: workspaces[0]!.id, name: 'general' })).rejects.toThrow('workspace_duplicate');
    expect((await request<Directory>(undefined, 'workspaces')).workspaces).toEqual(workspaces);
  } finally { close(); }
});
