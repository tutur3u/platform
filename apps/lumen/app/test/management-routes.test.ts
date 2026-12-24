import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { MIGRATIONS } from '../src/db/database';
import { LIMITS } from '../src/domain/fields';
import { startServer, TOKEN_HEADER } from '../src/server/server';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let server: ReturnType<typeof startServer>;

beforeEach(() => {
  temporary = temporaryHome();
  app = openApp(temporary.home, { keychain: memoryKeychain(), platform: 'darwin' });
  server = startServer({
    port: 0,
    token: 'management-test-token',
    logger: app.logger,
    assets: {},
    routes: [...app.routes, {
      method: 'GET',
      path: '/api/test-error',
      handle() { throw new Error('private error text'); },
    }],
  });
});
afterEach(() => {
  server.stop(true);
  app.close();
  temporary.cleanup();
});

const request = (path: string, method = 'GET', body?: unknown, authorized = true) =>
  fetch(`http://127.0.0.1:${server.port}${path}`, {
    method,
    headers: {
      ...(authorized ? { [TOKEN_HEADER]: 'management-test-token' } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function json(path: string, method = 'GET', body?: unknown) {
  const response = await request(path, method, body);
  expect(response.status).toBe(200);
  return response.json();
}

test('all management routes use the session token', async () => {
  for (const [method, path] of [
    ['GET', '/api/settings'], ['PUT', '/api/settings'],
    ['GET', '/api/embeddings/status'], ['POST', '/api/embeddings/index'],
    ['GET', '/api/records/unknown/related'],
    ['GET', '/api/logs'], ['DELETE', '/api/logs'], ['GET', '/api/logs/export?format=csv'],
    ['GET', '/api/backups'], ['POST', '/api/backups'],
    ['GET', '/api/data/export'], ['POST', '/api/data/import'],
    ['GET', '/api/update/status'], ['POST', '/api/update/run'],
  ] as const) {
    expect((await request(path, method, undefined, false)).status).toBe(401);
  }
});

test('settings have typed defaults and accept only validated partial writes', async () => {
  const initial = await json('/api/settings');
  expect(initial).toEqual({
    dataDir: temporary.home,
    logsPath: join(temporary.home, 'logs.db'),
    backupsDir: join(temporary.home, 'backups'),
    values: {
      'default.generate.provider': null, 'default.generate.model': null,
      'default.ask.provider': null, 'default.ask.model': null,
      'default.suggest.provider': null, 'default.suggest.model': null, 'default.connect.provider': null, 'default.connect.model': null,
      'embeddings.provider': 'builtin', 'embeddings.model': 'embeddinggemma-2-q8_0',
      'retrieval.method': 'classic',
      'chat.page': true, 'chat.opening': true, 'ui.density': 'comfortable', 'updates.channel': 'main', 'updates.autoCheck': false,
      'logs.retentionDays': 14, 'logs.verbose': false, 'privacy.telemetry': false, 'web.enabled': false, 'web.dailyCredits': 60,
    },
  });
  const values = {
    'default.generate.provider': 'openai', 'default.generate.model': 'generator',
    'default.ask.provider': 'ollama', 'default.ask.model': 'reader',
    'default.suggest.provider': 'google', 'default.suggest.model': 'suggester', 'default.connect.provider': 'lmstudio', 'default.connect.model': 'connector',
    'embeddings.provider': 'ollama', 'embeddings.model': 'embedding-test',
    'retrieval.method': 'hybrid',
    'chat.page': false, 'chat.opening': false, 'ui.density': 'compact', 'updates.channel': 'main', 'updates.autoCheck': true,
    'logs.retentionDays': 365, 'logs.verbose': true, 'privacy.telemetry': false, 'web.enabled': true, 'web.dailyCredits': 100,
  };
  expect((await json('/api/settings', 'PUT', { values })).values).toEqual(values);
  expect((await json('/api/settings')).values).toEqual(values);
  expect(app.store.getSetting('logs.verbose')).toBe('true');

  for (const [key, value] of [
    ['unknown', true], ['local.ollama.baseURL', 'https://example.test'],
    ['default.ask.model', 'x'.repeat(201)], ['default.ask.model', canaryKey()], ['default.ask.provider', 1],
    ['embeddings.provider', 'openai'], ['embeddings.model', canaryKey()],
    ['retrieval.method', 'remote'], ['retrieval.method', null], ['retrieval.method', false],
    ['chat.page', 'false'], ['chat.page', null], ['chat.opening', 'false'], ['ui.density', 'dense'], ['updates.channel', 'beta'], ['updates.autoCheck', 'true'],
    ['logs.retentionDays', 0], ['logs.retentionDays', 366], ['logs.retentionDays', 1.5],
    ['logs.retentionDays', '2'], ['logs.verbose', 1], ['privacy.telemetry', null],
  ] as const) {
    const response = await request('/api/settings', 'PUT', { values: { 'default.ask.model': 'changed', [key]: value } });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_setting' });
  }
  const telemetry = await request('/api/settings', 'PUT', { values: { 'privacy.telemetry': true } });
  expect(telemetry.status).toBe(400);
  expect(await telemetry.json()).toMatchObject({ error: 'telemetry_disabled' });
  expect((await json('/api/settings')).values).toEqual(values);

  const cleared = await json('/api/settings', 'PUT', { values: { 'default.ask.model': null, 'logs.retentionDays': 1 } });
  expect(cleared.values['default.ask.model']).toBeNull();
  expect(cleared.values['logs.retentionDays']).toBe(1);
  expect(app.store.getSetting('default.ask.model')).toBeNull();
});

test('API filters, exports, clears, and records only safe import, migration and dispatch metadata', async () => {
  expect((await json('/api/logs?source=migration')).entries[0]).toMatchObject({
    data: { from: 0, to: MIGRATIONS.length },
  });

  const records = '/api/collections/default-notes/records/bulk';
  await json(records, 'POST', { source: 'import', items: [{ title: 'Private imported title' }] });
  await json(records, 'POST', { items: [{ title: 'Private added title' }] });
  const response = await request('/api/test-error');
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: 'internal_error' });
  app.logger.log('debug', 'app', 'spreadsheet', '=SUM(3,4)');
  app.logger.log('warn', 'app', 'warning', 'Capacity');

  const imports = await json('/api/logs?source=import&q=bulk');
  expect(imports.entries).toHaveLength(1);
  expect(imports.entries[0].data).toEqual({ collectionId: 'default-notes', count: 1 });
  const tail = await json(`/api/logs?after=${imports.lastId}&level=warn`);
  expect(tail.entries.map(({ source }: { source: string }) => source)).toEqual(['app', 'server']);
  expect(tail.entries[1]).toMatchObject({ message: 'internal_error', data: null });

  const jsonl = await json('/api/logs/export?format=jsonl');
  expect(jsonl.fileName).toMatch(/\.jsonl$/);
  expect(jsonl.content.trim().split('\n').map((line: string) => JSON.parse(line)).map(({ source }: { source: string }) => source))
    .toEqual(['app', 'app', 'server', 'app', 'import', 'migration']);
  expect(jsonl.content).not.toContain('Private');
  expect(jsonl.content).not.toContain('private error text');
  const csv = await json('/api/logs/export?format=csv');
  expect(csv.fileName).toMatch(/\.csv$/);
  expect(csv.content).toContain('id,ts,level,source,event,message,data');
  expect(csv.content).toContain('"\'=SUM(3,4)"');

  for (const parameters of ['level=trace', 'source=other', 'after=-1', 'limit=0', 'limit=501']) {
    expect((await request(`/api/logs?${parameters}`)).status).toBe(400);
  }
  expect(await json('/api/logs', 'DELETE')).toEqual({ ok: true });
  expect(await json('/api/logs')).toEqual({ entries: [], lastId: 0 });
  app.logger.log('info', 'app', 'continued', 'Continued');
  expect((await json(`/api/logs?after=${tail.lastId}`)).entries[0].event).toBe('continued');
});

test('data export imports as new datasets, preserving field edits and record order', async () => {
  const key = canaryKey();
  await app.secrets.set('openai', key);
  app.store.setSetting('logs.verbose', 'true');
  app.logger.log('warn', 'app', 'not_exported', 'A log to exclude');
  app.store.createRecords('default-notes', [{ title: 'Built-in note', body: `Retain text ${key}` }]);
  const longName = 'C'.repeat(120);
  app.store.renameCollection('default-contacts', longName);
  const fields = [{ key: 'title', label: 'Title', type: 'text' }, { key: 'historic', label: 'Old field', type: 'text' }];
  const dataset = app.store.createCollection({ name: 'Projects', fields });
  app.store.createRecords(dataset.id, [{ title: 'First', historic: 'original value' }, { title: 'Second' }]);
  app.store.updateFields(dataset.id, [{ key: 'new_title', label: 'New title', type: 'text' }]);

  const exported = await json('/api/data/export');
  expect(exported.fileName).toMatch(/^lumen-export.*\.json$/);
  const document = JSON.parse(exported.content);
  expect(Object.keys(document)).toEqual(['format', 'version', 'exportedAt', 'collections']);
  expect(document).toMatchObject({ format: 'lumen-export', version: 1 });
  expect(Object.keys(document.collections[0])).toEqual(['id', 'recordIds', 'createdAt', 'name', 'kind', 'fields', 'records']);
  expect(document.collections[0].records).toEqual([{ title: 'Built-in note', body: 'Retain text [redacted]', tags: null }]);
  expect(exported.content).not.toContain(key);
  expect(exported.content).not.toContain('logs.verbose');
  expect(exported.content).not.toContain('A log to exclude');

  const again = await request('/api/data/import', 'POST', { content: exported.content });
  expect(again.status).toBe(409);
  expect(await again.json()).toMatchObject({ error: 'import_same' });
  expect((await request('/api/data/import', 'POST', { content: exported.content, same: 'other' })).status).toBe(400);
  expect((await json('/api/data/import/preview', 'POST', { content: exported.content })).collections).toContainEqual({ name: 'Notes', into: 'default-notes', records: 1, same: 1, added: [] });
  expect(app.store.getCollection('default-notes').count).toBe(1);
  expect(await json('/api/data/import', 'POST', { content: exported.content, same: 'add' })).toEqual({ collections: 2, records: 3, same: 0 });
  const fresh = app.store.listCollections().filter(({ id }) => !id.startsWith('default-') && id !== dataset.id);
  expect(fresh.map(({ name, kind }) => ({ name, kind }))).toEqual([
    { name: 'Projects (imported)', kind: 'dataset' },
  ]);
  const restored = fresh[0]!;
  expect(restored.fields).toEqual([{ key: 'new_title', label: 'New title', type: 'text' }]);
  expect(app.store.listRecords(restored.id).records.map(({ data }) => data)).toEqual([
    { title: 'Second', historic: null }, { title: 'First', historic: 'original value' },
  ]);
  expect(app.store.getCollection('default-notes').count).toBe(2);
  expect(app.store.getCollection('default-contacts').name).toBe(longName);
});

test('data import enforces record and collection limits and rolls back the whole transaction', async () => {
  const document = JSON.parse((await json('/api/data/export')).content);
  document.collections[0].records = [{ title: 'x'.repeat(LIMITS.longtext + 1) }];
  expect((await request('/api/data/import', 'POST', { content: JSON.stringify(document) })).status).toBe(400);
  expect(app.store.listCollections()).toHaveLength(5);

  const fields = [{ key: 'title', label: 'Title', type: 'text' }];
  for (let count = 5; count < LIMITS.collections; count += 1) {
    app.store.createCollection({ name: 'Existing', fields });
  }
  document.collections[0].records = [{ title: 'Will be rolled back' }];
  document.collections.push({ name: 'One too many', kind: 'dataset', fields, records: [] });
  const response = await request('/api/data/import', 'POST', { content: JSON.stringify(document) });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: 'limit_reached' });
  expect(app.store.listCollections()).toHaveLength(LIMITS.collections);
  expect(app.store.getCollection('default-notes').count).toBe(0);
});

test('data transfer supports archives larger than the ordinary request limit', async () => {
  app.store.createRecords('default-notes', Array.from({ length: 60 }, (_, index) => ({
    title: String(index),
    body: 'x'.repeat(LIMITS.longtext),
  })));
  const { content } = await json('/api/data/export');
  expect(Buffer.byteLength(content)).toBeGreaterThan(1024 * 1024);
  const ordinary = await request('/api/collections/default-notes/records', 'POST', { content });
  expect(ordinary.status).toBe(413);
  expect(await json('/api/data/import', 'POST', { content, same: 'add' })).toEqual({ collections: 1, records: 60, same: 0 });
});

test('manual backups are private SQLite snapshots and the list keeps the newest five', async () => {
  expect(await json('/api/backups')).toEqual({ backups: [] });
  app.store.createRecords('default-notes', [{ title: 'Include the WAL write' }]);
  const names: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    names.push((await json('/api/backups', 'POST')).name);
  }
  const folder = join(temporary.home, 'backups');
  writeFileSync(join(folder, 'unrelated.db'), 'ignored');
  const { backups } = await json('/api/backups');
  expect(backups.map(({ name }: { name: string }) => name)).toEqual(names.slice(1).reverse());
  const latest = backups[0];
  const path = join(folder, latest.name);
  expect(latest).toEqual({ name: names[5], size: statSync(path).size, createdAt: Date.parse(latest.name.slice(6, -3)) });
  expect(statSync(path).mode & 0o777).toBe(0o600);
  const db = new Database(path, { readonly: true });
  try {
    expect(db.query("SELECT json_extract(data, '$.title') AS title FROM records").get()).toEqual({ title: 'Include the WAL write' });
    expect(db.query("SELECT name FROM sqlite_master WHERE name = 'entries'").get()).toBeNull();
  } finally {
    db.close();
  }
});
