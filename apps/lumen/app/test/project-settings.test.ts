import { afterEach, expect, test } from 'bun:test';
import { chmodSync, cpSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { bindProject } from '../src/mcp/project';
import { Preferences } from '../src/preferences';
import { dispatch } from '../src/server/router';
import type { LocalProject } from '../src/workspaces/catalog';
import { KEEP_DAYS, type DeletedProject } from '../src/workspaces/trash';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const clean of cleanups.splice(0).reverse()) clean(); });

const views = (id: string) => `project.${id}.lumen.explorerViews`;
const words = '[{"name":"Harbour plans","q":"secret bridge"}]';

function open() {
  const data = temporaryHome();
  const options = { keychain: memoryKeychain(), logsPath: ':memory:' };
  let app = openApp(data.home, options);
  let closed = false;
  cleanups.push(data.cleanup, () => { if (!closed) app.close(); });
  const file = join(data.home, 'preferences.json');
  const handle = (method: string, path: string, body?: object) => dispatch(app.routes, new Request('http://localhost/api/' + path, {
    method, headers: { 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) }));
  const request = <T>(method: string, path: string, body?: object) => handle(method, path, body) as Promise<T>;
  return {
    home: data.home, request, file,
    make: (name: string) => request<LocalProject>('POST', 'workspaces', { name: `${name} space`, project: name }),
    save: (values: object) => request<{ ok: true; gone?: string[] }>('PATCH', 'preferences', values),
    settings: () => request<Record<string, string>>('GET', 'preferences'),
    remove: async (project: LocalProject) => { await request('POST', `workspaces/${project.id}/delete`, { name: project.name }); },
    erase: (id: string) => request('DELETE', `deleted-projects/${id}`),
    waiting: async () => (await request<{ projects: DeletedProject[] }>('GET', 'deleted-projects')).projects,
    stored: () => readFileSync(file, 'utf8'),
    /** Settings that an earlier Lumen left behind, or that could not be removed. */
    leave: (values: object) => {
      let before = '{}';
      try { before = readFileSync(file, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      writeFileSync(file, JSON.stringify({ ...JSON.parse(before) as object, ...values }));
    },
    db: () => app.db,
    logged: (event: string) => app.logger.list().entries.filter((entry) => entry.event === event).map((entry) => entry.data),
    loseList: () => { for (const end of ['', '-wal', '-shm']) rmSync(join(data.home, `lumen.db${end}`), { force: true }); },
    options,
    close: () => { app.close(); closed = true; },
    start: () => { if (!closed) app.close(); app = openApp(data.home, options); closed = false; },
  };
}

test('the second start that finds a project gone removes its settings, and keeps those of a listed one, one under Recently deleted and all projects', async () => {
  const s = open();
  const [listed, waiting, erased] = [await s.make('Listed'), await s.make('Waiting'), await s.make('Erased')];
  await s.save({ 'lumen.theme': 'dark', [views(listed.id)]: words, [views(waiting.id)]: words });
  await s.remove(waiting);
  await s.remove(erased);
  await s.erase(erased.id);
  s.close();
  s.leave({ [views(erased.id)]: words });
  s.start();
  expect(Object.keys(await s.settings())).toContain(views(erased.id));
  s.start();
  const kept = { 'lumen.theme': 'dark', [views(listed.id)]: words, [views(waiting.id)]: words };
  expect(await s.settings()).toEqual(kept);
  expect(JSON.parse(s.stored())).toEqual(kept);
  expect(s.logged('preferences_tidied')).toEqual([{ projects: 1 }]);
  await s.request('POST', `deleted-projects/${waiting.id}/restore`, {});
  expect((await s.settings())[views(waiting.id)]).toBe(words);
});

test('the clean-up after 30 days takes the settings with the project', async () => {
  const s = open();
  const [old, fresh] = [await s.make('Old'), await s.make('Fresh')];
  await s.save({ [views(old.id)]: words, [views(fresh.id)]: words });
  await s.remove(old);
  await s.remove(fresh);
  const list = (await s.waiting()).map((item) => item.id === old.id ? { ...item, deletedAt: item.deletedAt - KEEP_DAYS * 86_400_000 } : item);
  s.db().query("UPDATE meta SET value = ? WHERE key = 'setting.projects.deleted'").run(JSON.stringify(list));
  s.start();
  for (let i = 0; i < 100 && views(old.id) in await s.settings(); i++) await Bun.sleep(20);
  expect((await s.waiting()).map((item) => item.id)).toEqual([fresh.id]);
  expect(JSON.parse(s.stored())).toEqual({ [views(fresh.id)]: words });
});

test('a damaged list removes nothing and refuses nothing', async () => {
  const s = open();
  const [waiting, gone] = [await s.make('Waiting'), crypto.randomUUID()];
  await s.remove(waiting);
  const list = (value: string) => s.db().query("UPDATE meta SET value = ? WHERE key = 'setting.projects.deleted'").run(value);
  const good = JSON.stringify(await s.waiting());
  // `gone` has no folder, so only the damaged list speaks for it: it could have been one of those waiting.
  for (const damaged of ['{"broken', '{}', '[null]', '[{"name":"Waiting"}]', '["text"]', '[{"id":"not-an-id"}]']) {
    list(damaged);
    s.close();
    s.leave({ [views(waiting.id)]: words, [views(gone)]: words });
    s.start();
    expect([damaged, Object.keys(await s.settings()).sort()]).toEqual([damaged, [views(waiting.id), views(gone)].sort()]);
    expect([damaged, await s.save({ [views(gone)]: '[]' })]).toEqual([damaged, { ok: true }]);
  }
  list(good);
  s.start();
  s.start();
  expect(Object.keys(await s.settings())).toEqual([views(waiting.id)]);
  expect(await s.save({ [views(gone)]: words })).toEqual({ ok: true, gone: [gone] });
});

test('a project that is on no list but still has its folder keeps its settings', async () => {
  const s = open();
  const a = await s.make('A');
  await s.save({ [views(a.id)]: words });
  await s.remove(a);
  s.db().query("DELETE FROM meta WHERE key = 'setting.projects.deleted'").run();
  s.start();
  expect(await s.settings()).toEqual({ [views(a.id)]: words });
  expect(await s.save({ [views(a.id)]: '[]' })).toEqual({ ok: true });
});

test('a project list that was lost and made again does not remove settings from before, now or later', async () => {
  const s = open();
  const first = (await s.request<{ root: string }>('GET', 'workspaces')).root;
  await s.save({ [views(first)]: words });
  s.close();
  s.loseList();
  s.start();
  expect((await s.request<{ root: string }>('GET', 'workspaces')).root).not.toBe(first);
  s.start();
  s.start();
  expect(await s.settings()).toEqual({ [views(first)]: words });
});

test('a connected program that opens the data first after the list was lost does not cost any settings', async () => {
  const s = open();
  const first = (await s.request<{ root: string }>('GET', 'workspaces')).root;
  await s.save({ [views(first)]: words });
  s.close();
  s.loseList();
  const connected = bindProject(s.home, { write: false, provider: false }, (action) => action(), s.options);
  const seen = await connected(new AbortController().signal, async ({ project }) => project.id);
  expect(seen).not.toBe(first);
  for (let start = 1; start <= 3; start++) {
    s.start();
    expect((await s.request<{ root: string }>('GET', 'workspaces')).root).toBe(seen);
    expect([start, await s.settings()]).toEqual([start, { [views(first)]: words }]);
    expect(await s.save({ [views(first)]: words })).toEqual({ ok: true });
  }
});

test.skipIf(process.platform === 'win32')('a new list stays marked as new until the settings could be read', async () => {
  const s = open();
  const first = (await s.request<{ root: string }>('GET', 'workspaces')).root;
  await s.save({ [views(first)]: words });
  s.close();
  s.loseList();
  chmodSync(s.file, 0);
  s.start();
  expect(s.logged('preferences_not_tidied')).toHaveLength(1);
  s.close();
  chmodSync(s.file, 0o600);
  for (const _ of [1, 2, 3]) s.start();
  expect(await s.settings()).toEqual({ [views(first)]: words });
});

test('a backup that comes back in steps, with a start in between, keeps the settings of its projects', async () => {
  const [old, fresh] = [open(), open()];
  const a = await old.make('A');
  await old.save({ [views(a.id)]: words });
  old.close();
  fresh.close();
  cpSync(old.file, fresh.file);
  fresh.start();
  fresh.close();
  fresh.loseList();
  cpSync(join(old.home, 'lumen.db'), join(fresh.home, 'lumen.db'));
  cpSync(join(old.home, 'projects'), join(fresh.home, 'projects'), { recursive: true });
  for (const _ of [1, 2, 3]) fresh.start();
  expect(await fresh.settings()).toEqual({ [views(a.id)]: words });
});

test('two programs with the same data: neither undoes what the other one saved or removed', () => {
  const s = open();
  const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
  const provider = (id: string) => `project.${id}.lumen.provider`;
  s.leave({ 'lumen.theme': 'dark', [provider(a)]: 'openai', [provider(b)]: 'openai' });
  const [one, two] = [new Preferences(s.home), new Preferences(s.home)];
  for (const program of [one, two]) expect(program.projects()).toEqual([a, b]);
  one.change({ 'lumen.theme': 'light' });
  two.forgetProject(a);
  expect(JSON.parse(s.stored())).toEqual({ 'lumen.theme': 'light', [provider(b)]: 'openai' });
  one.change({ 'lumen.look': 'new' });
  expect(JSON.parse(s.stored())).toEqual({ 'lumen.theme': 'light', 'lumen.look': 'new', [provider(b)]: 'openai' });
  // What cannot be read does not replace what is known.
  writeFileSync(s.file, '{"lumen.theme":');
  one.change({ 'lumen.language': 'vi' });
  expect(JSON.parse(s.stored())).toEqual({ 'lumen.theme': 'light', 'lumen.look': 'new', 'lumen.language': 'vi', [provider(b)]: 'openai' });
});

test('a preferences file that cannot be read stays as it is, and Lumen starts', async () => {
  const s = open();
  s.close();
  rmSync(s.file, { force: true });
  mkdirSync(s.file);
  s.start();
  expect(statSync(s.file).isDirectory()).toBe(true);
  expect((await s.request<{ root: string }>('GET', 'workspaces')).root).toBeString();
});

test('a browser that still remembers an erased project does not bring its settings back, and forgets them', async () => {
  const s = open();
  const [a, erased] = [await s.make('A'), await s.make('Erased')];
  await s.remove(erased);
  await s.erase(erased.id);
  const local = new Map([[views(erased.id), words], [`project.${erased.id}.window-model`, 'x'], [views(a.id), '[]'], ['lumen.theme', 'dark'], ['lumen.unsaved', JSON.stringify([views(erased.id)])]]);
  const session = new Map([[`project.${erased.id}.lumen.chatReturn`, '/explorer?q=secret'], ['other', 'x']]);
  const storage = (values: Map<string, string>) => ({ get length() { return values.size; }, key: (at: number) => [...values.keys()][at] ?? null, getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) });
  const names = ['localStorage', 'sessionStorage', 'fetch'] as const;
  const before = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  set('localStorage', storage(local));
  set('sessionStorage', storage(session));
  // Whatever else a page asks at its start, such as whether its data is encrypted, is answered with no.
  set('fetch', async (url: unknown, init?: RequestInit) => Response.json(!String(url).endsWith('/api/preferences') ? { state: 'off', encrypted: false } : await s.request(init?.method ?? 'GET', 'preferences', init?.body ? JSON.parse(String(init.body)) as object : undefined)));
  try {
    const { loadPreferences, forgetProjects } = await import('../src/ui/saved-preferences');
    const { onPreferenceChange } = await import('../src/ui/preferences');
    await loadPreferences();
    for (let i = 0; i < 100 && local.has('lumen.unsaved'); i++) await Bun.sleep(10);
    expect(await s.settings()).toEqual({ [views(a.id)]: '[]', 'lumen.theme': 'dark' });
    expect(Object.fromEntries(local)).toEqual({ [views(a.id)]: '[]', 'lumen.theme': 'dark' });
    expect([...session.keys()]).toEqual(['other']);
    // The window that erases a project forgets it at once.
    forgetProjects([a.id]);
    expect([...local.keys()]).toEqual(['lumen.theme']);
    onPreferenceChange(undefined);
  } finally {
    for (const [at, name] of names.entries()) if (before[at]) Object.defineProperty(globalThis, name, before[at]); else delete (globalThis as Record<string, unknown>)[name];
  }
  expect(s.stored()).not.toContain('secret');
  const lines = s.db().query("SELECT entity, outcome FROM audit_events WHERE action = 'PATCH /api/preferences' ORDER BY id").all();
  expect(lines).toContainEqual({ entity: null, outcome: 'workspace_missing' });
  expect(JSON.stringify(lines)).not.toContain(erased.id);
});

test('one audit line that cannot be written does not keep the lines of the other settings out', async () => {
  const s = open();
  s.db().run("CREATE TRIGGER refuse BEFORE INSERT ON audit_events WHEN NEW.entity IN ('lumen.theme', 'lumen.look') BEGIN SELECT RAISE(ABORT, 'refused'); END");
  await expect(s.save({ 'lumen.theme': 'dark', 'lumen.language': 'vi', 'lumen.look': 'x', 'lumen.design': 'classic' })).rejects.toThrow('refused');
  expect(s.db().query("SELECT entity FROM audit_events WHERE action = 'PATCH /api/preferences' ORDER BY id").all()).toEqual([{ entity: 'lumen.language' }, { entity: 'lumen.design' }]);
  expect(s.logged('audit_not_written').map((data) => data?.id).sort()).toEqual(['lumen.look', 'lumen.theme']);
  expect(await s.settings()).toEqual({ 'lumen.theme': 'dark', 'lumen.language': 'vi', 'lumen.look': 'x', 'lumen.design': 'classic' });
});
