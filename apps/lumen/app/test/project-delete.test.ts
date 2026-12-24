import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { AuditEvent } from '../src/audit/store';
import { MAX_CHANGES } from '../src/preference-key';
import { dispatch } from '../src/server/router';
import type { Directory, LocalProject } from '../src/workspaces/catalog';
import { KEEP_DAYS, type DeletedProject } from '../src/workspaces/trash';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

const notes = 'collections/default-notes/records';
function scope() {
  const temporary = temporaryHome();
  const keychain = memoryKeychain();
  const options = { keychain, logsPath: ':memory:' };
  let app = openApp(temporary.home, options);
  const request = <T>(project: string | undefined, path: string, body?: object, method = body ? 'POST' : 'GET') =>
    dispatch(app.routes, new Request('http://localhost/api/' + path, {
      method, body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) },
    })) as Promise<T>;
  const make = async (name: string, workspaceId?: string) => {
    const project = await request<LocalProject>(undefined, 'workspaces', workspaceId ? { workspaceId, name } : { name: `${name} space`, project: name });
    await request(project.id, notes, { data: { title: `Inside ${name}` } });
    return project;
  };
  return {
    home: temporary.home, keychain, request, make,
    directory: () => request<Directory>(undefined, 'workspaces'),
    deleted: async () => (await request<{ projects: DeletedProject[] }>(undefined, 'deleted-projects')).projects,
    remove: (id: string, name?: string) => request<{ ids: string[] }>(undefined, `workspaces/${id}/delete`, { name }),
    erase: (id: string) => request(undefined, `deleted-projects/${id}`, undefined, 'DELETE'),
    restore: (id: string) => request<LocalProject>(undefined, `deleted-projects/${id}/restore`, {}),
    folder: (id: string) => join(temporary.home, 'projects', id),
    db: () => app.db,
    logs: () => app.logger.list().entries,
    refuseLines: (when: string) => app.db.run(`CREATE TRIGGER refuse BEFORE INSERT ON audit_events WHEN ${when} BEGIN SELECT RAISE(ABORT, 'refused'); END`),
    lines: () => (app.db.query('SELECT actor, action, entity, outcome FROM audit_events ORDER BY id').all() as AuditEvent[]).map((e) => `${e.actor} ${e.action} ${e.entity} ${e.outcome}`),
    reopen: () => { app.close(); app = openApp(temporary.home, options); },
    close: () => { app.close(); temporary.cleanup(); },
  };
}

test('a deleted project leaves the list and stops, keeps its files, and comes back whole', async () => {
  const s = scope();
  try {
    const north = await s.make('North');
    const south = await s.make('South', north.workspaceId);
    expect(await s.request<object>(undefined, `workspaces/${north.id}/contents`)).toEqual({ records: 1, chats: 0, memories: 0 });
    await expect(s.remove(north.id)).rejects.toThrow('workspace_confirm');
    await expect(s.remove(north.id, 'north')).rejects.toThrow('workspace_confirm');
    expect((await s.remove(north.id, 'North')).ids).toEqual([north.id]);
    await expect(s.request(north.id, notes)).rejects.toThrow('workspace_missing');
    expect(await s.request(south.id, notes)).toMatchObject({ total: 1 });
    expect(existsSync(s.folder(north.id))).toBe(true);
    s.reopen();
    expect(await s.deleted()).toMatchObject([{ id: north.id, name: 'North' }]);
    await s.request(undefined, 'workspaces', { workspaceId: north.workspaceId, name: 'north' });
    expect(await s.restore(north.id)).toMatchObject({ id: north.id, name: 'North 2' });
    expect(await s.request(north.id, notes)).toMatchObject({ total: 1, records: [{ data: { title: 'Inside North' } }] });
    expect(await s.deleted()).toEqual([]);
  } finally { s.close(); }
});

test('the only project and its workspace cannot be deleted, and the first one cannot be erased', async () => {
  const s = scope();
  try {
    const { root, workspaces } = await s.directory();
    for (const id of [root, workspaces[0]!.id]) await expect(s.remove(id, id === root ? 'General' : 'Personal')).rejects.toThrow('workspace_last');
    for (const id of [root, 'x..', crypto.randomUUID()]) await expect(s.erase(id)).rejects.toThrow('workspace_missing');
    expect((await s.directory()).workspaces).toEqual(workspaces);
    expect(existsSync(join(s.home, 'lumen.db'))).toBe(true);
  } finally { s.close(); }
});

test('a whole workspace goes and one of its projects can come back alone', async () => {
  const s = scope();
  try {
    const a = await s.make('A');
    const b = await s.make('B', a.workspaceId);
    expect((await s.remove(a.workspaceId, 'A space')).ids.sort()).toEqual([a.id, b.id].sort());
    expect((await s.directory()).workspaces).toHaveLength(1);
    await s.restore(b.id);
    expect((await s.directory()).workspaces[1]).toMatchObject({ id: a.workspaceId, name: 'A space', projects: [{ id: b.id }] });
  } finally { s.close(); }
});

/** A key for this project alone. Otherwise it is saved for every project. */
async function ownKey(s: ReturnType<typeof scope>, id: string, value: string) {
  await s.request(id, 'ai-scope', { key: 'openai', own: true }, 'PUT');
  await s.request(id, 'keys/openai', { value }, 'PUT');
}

test('erasing a project leaves the key that every project uses', async () => {
  const s = scope();
  try {
    const a = await s.make('A');
    const key = canaryKey();
    await s.request(a.id, 'keys/openai', { value: key }, 'PUT');
    await s.remove(a.id, 'A');
    await s.erase(a.id);
    expect([...s.keychain.entries.values()]).toEqual([key]);
  } finally { s.close(); }
});

test('erasing removes that folder and its saved keys, and nothing else', async () => {
  const s = scope();
  try {
    const a = await s.make('A');
    const b = await s.make('B');
    for (const [id, value] of [[a.id, canaryKey()], [b.id, canaryKey()]] as const) await ownKey(s, id, value);
    expect(s.keychain.entries.size).toBe(2);
    await expect(s.erase(a.id)).rejects.toThrow('workspace_missing');
    await s.remove(a.id, 'A');
    expect(s.keychain.entries.size).toBe(2);
    await s.erase(a.id);
    expect(s.keychain.entries.size).toBe(1);
    expect(readdirSync(join(s.home, 'projects'))).toEqual([b.id]);
    expect(await s.request(b.id, notes)).toMatchObject({ total: 1 });
    await expect(s.restore(a.id)).rejects.toThrow('workspace_missing');
  } finally { s.close(); }
});

test('keys that cannot be removed keep the project where it is', async () => {
  const s = scope();
  try {
    const a = await s.make('A');
    await ownKey(s, a.id, canaryKey());
    await s.remove(a.id, 'A');
    const { delete: works } = s.keychain;
    s.keychain.delete = async () => { throw new Error('locked'); };
    await expect(s.erase(a.id)).rejects.toThrow('workspace_keys');
    expect(existsSync(s.folder(a.id))).toBe(true);
    expect(await s.deleted()).toHaveLength(1);
    s.keychain.delete = works;
  } finally { s.close(); }
});

test('a link in place of the project folder is refused', async () => {
  const s = scope();
  try {
    const a = await s.make('A');
    await s.remove(a.id, 'A');
    const outside = join(realpathSync(s.home), 'outside');
    renameSync(s.folder(a.id), outside);
    symlinkSync(outside, s.folder(a.id));
    await expect(s.erase(a.id)).rejects.toThrow('workspace_missing');
    expect(existsSync(join(outside, 'lumen.db'))).toBe(true);
  } finally { s.close(); }
});

test('a restart finishes an interrupted erase, and old ones are erased only after the wait', async () => {
  const s = scope();
  try {
    const a = await s.make('A');
    const b = await s.make('B');
    await s.remove(a.id, 'A');
    await s.remove(b.id, 'B');
    // Stopped between moving the folder aside and forgetting the project.
    renameSync(s.folder(a.id), join(s.home, 'projects', `.erasing-${a.id}`));
    mkdirSync(join(s.home, 'projects', 'mine'));
    writeFileSync(join(s.home, 'projects', 'mine', 'keep'), '');
    s.reopen();
    await Bun.sleep(20);
    expect(readdirSync(join(s.home, 'projects')).sort()).toEqual([b.id, 'mine'].sort());
    expect((await s.deleted()).map((item) => item.id)).toEqual([b.id]);
    const old = (await s.deleted()).map((item) => ({ ...item, deletedAt: item.deletedAt - KEEP_DAYS * 86_400_000 }));
    s.db().query("UPDATE meta SET value = ? WHERE key = 'setting.projects.deleted'").run(JSON.stringify(old));
    s.reopen();
    for (let i = 0; i < 50 && existsSync(s.folder(b.id)); i++) await Bun.sleep(20);
    expect(readdirSync(join(s.home, 'projects'))).toEqual(['mine']);
    expect(await s.deleted()).toEqual([]);
  } finally { s.close(); }
});

test('the first project records every change to projects, with ids only, and keeps it after they are gone', async () => {
  const s = scope();
  const log = async (project?: string) => (await s.request<{ events: AuditEvent[] }>(project, 'audit')).events
    .filter((event) => /workspaces|deleted-projects|projects\./.test(event.action)).reverse().map(({ actor, action, entity, outcome }) => [actor, action, entity, outcome]);
  try {
    const a = await s.make('Private plan');
    const b = await s.make('Second plan', a.workspaceId);
    await s.request(a.id, `workspaces/${a.id}`, { name: 'Hidden plan' }, 'PATCH');
    await expect(s.remove(a.id, 'wrong words')).rejects.toThrow('workspace_confirm');
    await s.remove(a.id, 'Hidden plan');
    await s.restore(a.id);
    await s.remove(a.workspaceId, 'Private plan space');
    await s.erase(a.id);
    const remove = 'POST /api/workspaces/:id/delete';
    const expected = [
      ['user', 'POST /api/workspaces', null, 'accepted'], ['user', 'POST /api/workspaces', null, 'accepted'],
      ['user', 'PATCH /api/workspaces/:id', a.id, 'accepted'], ['user', remove, a.id, 'workspace_confirm'], ['user', remove, a.id, 'accepted'],
      ['user', 'POST /api/deleted-projects/:id/restore', a.id, 'accepted'],
      ['user', remove, b.id, 'accepted'], ['user', remove, a.id, 'accepted'], ['user', remove, a.workspaceId, 'accepted'],
      ['user', 'DELETE /api/deleted-projects/:id', a.id, 'accepted'],
    ];
    expect((await log()).map((row) => row.join(' ')).sort()).toEqual(expected.map((row) => row.join(' ')).sort());
    const old = (await s.deleted()).map((item) => ({ ...item, deletedAt: item.deletedAt - KEEP_DAYS * 86_400_000 }));
    s.db().query("UPDATE meta SET value = ? WHERE key = 'setting.projects.deleted'").run(JSON.stringify(old));
    s.reopen();
    for (let i = 0; i < 50 && (await log()).length === expected.length; i++) await Bun.sleep(20);
    expect((await log()).at(-1)).toEqual(['system', 'projects.erased', b.id, 'accepted']);
    expect(await s.request<object>(undefined, 'audit/verify')).toMatchObject({ valid: true });
    expect(JSON.stringify(s.db().query('SELECT * FROM audit_events').all())).not.toMatch(/plan|wrong words/i);
  } finally { s.close(); }
});

test('an erase that did not happen is not recorded as done', async () => {
  const s = scope();
  try {
    const a = await s.make('A');
    await expect(s.erase(a.id)).rejects.toThrow('workspace_missing');
    const { events } = await s.request<{ events: AuditEvent[] }>(undefined, 'audit');
    expect(events[0]).toMatchObject({ action: 'DELETE /api/deleted-projects/:id', entity: a.id, outcome: 'workspace_missing' });
  } finally { s.close(); }
});

test('a preference is recorded by its name when it changes, never with its value, and not when a page only remembers a place', async () => {
  const s = scope();
  const change = (values: object) => s.request(undefined, 'preferences', values, 'PATCH');
  const names = async (project?: string) => (await s.request<{ events: AuditEvent[] }>(project, 'audit')).events
    .filter((event) => event.action === 'PATCH /api/preferences').reverse().map(({ entity, outcome }) => [entity, outcome]);
  try {
    const a = await s.make('A');
    const own = `project.${a.id}.lumen.provider`;
    const secret = canaryKey();
    await change({ 'lumen.theme': 'dark', [own]: 'value-nobody-should-see', 'lumen.lastChat': 'chat-1', [`project.${a.id}.lumen.lastChat`]: 'chat-2' });
    await change({ 'lumen.theme': 'dark' });
    await change({ 'lumen.theme': 'light' });
    await expect(change({ [secret]: 'x', 'lumen.theme': 'system' })).rejects.toThrow('invalid_request');
    expect(await names()).toEqual([['lumen.theme', 'accepted'], [own, 'accepted'], ['lumen.theme', 'accepted'], [null, 'invalid_request']]);
    expect(await names(a.id)).toEqual([]);
    const stored = JSON.stringify(s.db().query('SELECT * FROM audit_events').all());
    for (const text of ['value-nobody-should-see', 'chat-1', 'chat-2', secret]) expect(stored).not.toContain(text);
  } finally { s.close(); }
});

test('a delete that worked is never recorded as failed when a line cannot be written', async () => {
  const s = scope();
  const remove = 'POST /api/workspaces/:id/delete';
  try {
    const a = await s.make('A');
    const b = await s.make('B', a.workspaceId);
    const c = await s.make('C');
    s.refuseLines(`NEW.entity = '${a.id}'`);
    expect((await s.remove(a.workspaceId, 'A space')).ids.sort()).toEqual([a.id, b.id].sort());
    expect(s.lines().filter((line) => line.includes(remove))).toEqual([`user ${remove} ${b.id} accepted`, `user ${remove} ${a.workspaceId} accepted`]);
    expect(s.logs().filter((entry) => entry.event === 'audit_not_written').map((entry) => entry.data)).toMatchObject([{ action: remove, id: a.id }]);
    s.db().run('DROP TRIGGER refuse');
    // The line of the request itself: the request reports it, and nothing says the delete failed.
    s.refuseLines("NEW.outcome = 'accepted'");
    await expect(s.remove(c.id, 'C')).rejects.toThrow('refused');
    expect((await s.deleted()).map((item) => item.id)).toContain(c.id);
    expect(s.lines().filter((line) => line.includes(c.id))).toEqual([]);
    // The log says which change has no line, also for a refused one and for a setting.
    s.db().run('DROP TRIGGER refuse');
    s.refuseLines('1');
    await expect(s.remove(c.id, 'C')).rejects.toThrow('refused');
    await expect(s.request(undefined, 'preferences', { 'lumen.theme': 'dark' }, 'PATCH')).rejects.toThrow('refused');
    expect(s.logs().filter((entry) => entry.event === 'audit_not_written').reverse().slice(1).map(({ data }) => [data?.action, data?.id, data?.outcome])).toEqual([
      [remove, c.id, 'accepted'], [remove, c.id, 'workspace_missing'], ['PATCH /api/preferences', 'lumen.theme', 'accepted']]);
  } finally { s.close(); }
});

test('the clean-up at the start goes on when a line cannot be written, and the log says so', async () => {
  const s = scope();
  try {
    const [missing, refused, fine] = [await s.make('Missing'), await s.make('Refused'), await s.make('Fine')];
    for (const [project, name] of [[fine, 'Fine'], [refused, 'Refused'], [missing, 'Missing']] as const) await s.remove(project.id, name);
    renameSync(s.folder(missing.id), join(s.home, 'projects', `.erasing-${missing.id}`));
    const old = (await s.deleted()).map((item) => ({ ...item, deletedAt: item.deletedAt - KEEP_DAYS * 86_400_000 }));
    s.db().query("UPDATE meta SET value = ? WHERE key = 'setting.projects.deleted'").run(JSON.stringify(old));
    s.refuseLines(`NEW.action = 'projects.erased' AND NEW.entity <> '${fine.id}'`);
    s.reopen();
    const erased = () => s.lines().filter((line) => line.includes('projects.erased'));
    for (let i = 0; i < 100 && !erased().length; i++) await Bun.sleep(20);
    expect(erased()).toEqual([`system projects.erased ${fine.id} accepted`]);
    expect(s.logs().filter((entry) => entry.event === 'audit_not_written').map((entry) => entry.data?.id).sort()).toEqual([missing.id, refused.id].sort());
    expect(await s.deleted()).toEqual([]);
    expect(readdirSync(join(s.home, 'projects'))).toEqual([]);
  } finally { s.close(); }
});

test('what a request makes up is not kept: no typed address, no unknown setting, and always the user', async () => {
  const s = scope();
  const token = `ghp_${'a1B2'.repeat(9)}`;
  const folder = 'ab'.repeat(32);
  const ask = (path: string, body: object | undefined, method: string) => s.request(undefined, path, body, method).then(() => 'ok', () => 'refused');
  try {
    const a = await s.make('A');
    const from = s.lines().length;
    for (const name of ['SecretPlanName', token, 'f'.repeat(36)]) {
      expect([await ask(`workspaces/${name}`, { name: 'x' }, 'PATCH'), await ask(`workspaces/${name}/delete`, { name: 'x' }, 'POST'), await ask(`deleted-projects/${name}`, undefined, 'DELETE')]).toEqual(['refused', 'refused', 'refused']);
    }
    for (const source of ['import', 'generate']) expect(await ask(`workspaces/${a.id}`, { name: `By ${source}`, source }, 'PATCH')).toBe('ok');
    expect(await ask('preferences', { [`lumen.${token}`]: 'v', 'lumen.SecretPlanName': 'v', 'lumen.model.SecretPlanName': 'v', [`project.${'f'.repeat(36)}.lumen.theme`]: 'v',
      'lumen.model.openai': 'v', [`project.${a.id}.lumen.populate.settings.${folder}`]: 'v', [`project.${a.id}.lumen.populate.runs.${folder}`]: 'v' }, 'PATCH')).toBe('ok');
    const lines = s.lines().slice(from);
    expect(lines.every((line) => line.startsWith('user '))).toBe(true);
    expect(lines.slice(0, 9).every((line) => line.includes(' null workspace_missing'))).toBe(true);
    expect(lines.slice(9)).toEqual([`user PATCH /api/workspaces/:id ${a.id} accepted`, `user PATCH /api/workspaces/:id ${a.id} accepted`,
      ...[null, 'lumen.model.openai', `project.${a.id}.lumen.populate.settings`].map((name) => `user PATCH /api/preferences ${name} accepted`), 'user PATCH /api/preferences null workspace_missing']);
    expect(lines.join()).not.toMatch(new RegExp(`${token}|SecretPlanName|ffffff|${folder}`));
  } finally { s.close(); }
});

test('one request changes a limited number of settings, and more than that changes nothing', async () => {
  const s = scope();
  const many = (length: number) => Object.fromEntries(Array.from({ length }, (_, n) => [`lumen.a${n}`, 'v']));
  try {
    await expect(s.request(undefined, 'preferences', many(MAX_CHANGES + 1), 'PATCH')).rejects.toThrow('limit_reached');
    expect(await s.request<object>(undefined, 'preferences')).toEqual({});
    expect(s.lines()).toEqual(['user PATCH /api/preferences null limit_reached']);
    await s.request(undefined, 'preferences', many(MAX_CHANGES), 'PATCH');
    expect(Object.keys(await s.request<object>(undefined, 'preferences'))).toHaveLength(MAX_CHANGES);
    expect(s.lines()).toHaveLength(2);
  } finally { s.close(); }
});

test('a project that is gone counts as erased, also when its settings cannot be removed from the preferences file', async () => {
  const s = scope();
  const file = join(s.home, 'preferences.json');
  try {
    const a = await s.make('A');
    await s.request(undefined, 'preferences', { [`project.${a.id}.lumen.provider`]: 'openai' }, 'PATCH');
    await s.remove(a.id, 'A');
    rmSync(file);
    mkdirSync(file);
    expect(await s.erase(a.id)).toEqual({ ok: true });
    expect([existsSync(s.folder(a.id)), await s.deleted()]).toEqual([false, []]);
    expect(s.lines().filter((line) => line.includes('/deleted-projects/'))).toEqual([`user DELETE /api/deleted-projects/:id ${a.id} accepted`]);
    expect(s.logs().filter((entry) => entry.event === 'preferences_not_tidied').map((entry) => entry.data?.id)).toEqual([a.id]);
    // An erase that is refused is still recorded as refused.
    await expect(s.erase(a.id)).rejects.toThrow('workspace_missing');
    expect(s.lines().at(-1)).toBe(`user DELETE /api/deleted-projects/:id ${a.id} workspace_missing`);
  } finally { s.close(); }
});
