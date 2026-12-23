import { afterEach, beforeEach, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { SCENARIOS } from '../src/guide/scenario-catalog';
import type { Overview } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import type { SetupState } from '../src/ui/guide-api';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); });

const call = async <T>(method: string, path: string, body?: unknown) => await dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as T;
const start = async () => (await call<Overview>('GET', '/api/mind/overview')).start;
const setup = () => call<SetupState>('GET', '/api/guide/setup');

test('a new Lumen shows the ways to begin until something is there, not only a profile or a model', async () => {
  expect(await start()).toBe(true);
  expect(await setup()).toMatchObject({ data: false, chat: false, model: false });
  await call('PUT', '/api/mind/profile/me', { name: 'Lena' });
  app.store.setSetting('default.ask.provider', 'sample');
  expect(await start()).toBe(true);
  expect(await setup()).toMatchObject({ data: false, model: true });
  const [note] = app.store.createRecords('default-notes', [{ title: 'Harbour' }]);
  expect(await start()).toBe(false);
  expect(await setup()).toMatchObject({ data: true });
  app.store.deleteRecord(note!.id);
  expect(await start()).toBe(true);
});

test('skipping it lasts, and a connected folder ends it before anything is read', async () => {
  const { home: folder, cleanup } = temporaryHome();
  writeFileSync(join(folder, 'photo.xyz'), 'x');
  const { sources } = await call<{ sources: { id: string }[] }>('POST', '/api/mind/sources', { paths: [folder] });
  expect(await start()).toBe(false);
  await call('DELETE', `/api/mind/sources/${sources[0]!.id}`);
  expect(await start()).toBe(true);
  await call('POST', '/api/guide/setup');
  expect(await start()).toBe(false);
  cleanup();
});

test('every example can be added in both languages, and leaves "Add data" to do', async () => {
  for (const { id } of SCENARIOS) for (const locale of ['en', 'vi']) {
    const { collectionId } = await call<{ collectionId: string }>('POST', '/api/guide/scenario', { id, locale });
    expect(app.store.listCollections().find((item) => item.id === collectionId)!.count).toBeGreaterThan(0);
  }
  expect(await start()).toBe(false);
  expect(await setup()).toMatchObject({ data: false });
  app.store.createRecords('default-notes', [{ title: 'Harbour' }]);
  expect(await setup()).toMatchObject({ data: true });
});
