import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { ExplorerSummary, RecordSource, RecordSummary } from '../src/mind/explorer';
import type { Source } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { sealPages, upgradePages, upgradeTabs } from '../src/ui/experiments';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); files = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const everything = async () => (await call<{ records: RecordSummary[] }>('GET', '/api/explorer/records')).records;
const summary = () => call<ExplorerSummary>('GET', '/api/explorer/summary');

test('every collection is in one list, and records lead to their source and back', async () => {
  mkdirSync(join(files.home, 'plans'));
  writeFileSync(join(files.home, 'plans', 'Harbour plan.md'), 'The harbour opens in spring.');
  const { sources } = await call<{ sources: Source[] }>('POST', '/api/mind/sources', { paths: [files.home] });
  await app.mind.run(true);
  const note = app.store.createRecords('default-notes', [{ title: 'Shelf talk', body: 'Oak, not pine.', tags: 'library, budget' }])[0]!;
  const all = await everything();
  const plan = all.find(({ title }) => title === 'Harbour plan')!;
  expect(plan.source).toBe(sources[0]!.id);
  expect(all.find(({ id }) => id === note.id)).toMatchObject({ collectionId: 'default-notes', text: 'Oak, not pine.', tags: ['library', 'budget'] });
  expect(all.find(({ id }) => id === note.id)!.source).toBeUndefined();
  const from = (id: string) => call<{ source: RecordSource | null }>('GET', `/api/explorer/records/${id}/source`);
  expect((await from(plan.id)).source).toMatchObject({ id: sources[0]!.id, name: sources[0]!.name, item: expect.stringContaining('Harbour plan.md') });
  expect((await from(note.id)).source).toBeNull();
  const counts = await summary();
  expect(counts.sources[sources[0]!.id]!.records).toBe(1);
  expect(counts.sources[sources[0]!.id]!.lastAt).toBeGreaterThan(0);
  expect(counts.byHand).toBe(0);
  // A deleted record leaves the list and the counts.
  app.store.deleteRecord(plan.id);
  expect((await everything()).map(({ id }) => id)).toEqual([note.id]);
  expect((await summary()).sources[sources[0]!.id]!.records).toBe(0);
  expect(from(plan.id)).rejects.toThrow('not_found');
});

test('words are found anywhere in a record, and signs with a meaning in SQL are only signs', async () => {
  const oak = app.store.createRecords('default-notes', [{ title: 'Shelf talk', body: '100% oak' }])[0]!;
  app.store.createRecords('default-notes', [{ title: 'Paint', body: '100 litres' }]);
  const find = async (q: string) => (await call<{ ids: string[] }>('GET', `/api/explorer/matches?${new URLSearchParams({ q })}`)).ids;
  expect(await find('OAK')).toEqual([oak.id]);
  expect(await find('100%')).toEqual([oak.id]);
  expect(await find('_')).toEqual([]);
});

test('Explorer stays in the sidebar unless both pages it replaces were hidden', () => {
  expect(upgradeTabs(['data'])).not.toContain('explorer');
  expect(upgradeTabs(['autopilot', 'graph'])).not.toContain('explorer');
  expect(upgradeTabs(['data', 'autopilot'])).toContain('explorer');
});

test('Chat is on until someone switches it off, also for a list stored before Chat was on', () => {
  expect(upgradePages([''])).toContain('chat');
  expect(upgradePages(['notes', 'calendar'])).toContain('chat');
  expect(upgradePages(sealPages(['notes']))).not.toContain('chat');
  expect(upgradePages(sealPages([]))).not.toContain('chat');
  expect(upgradePages(sealPages(['notes', 'chat']))).toEqual(['notes', 'chat']);
});
