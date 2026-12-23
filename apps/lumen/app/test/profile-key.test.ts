// Filling in the profile with a saved key that was not used yet. The keychain is a stand-in that waits, and nothing leaves this process.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { type AppOptions, openApp } from '../src/app';
import type { ErasePlan } from '../src/data/erase-types';
import type { StoredRecord } from '../src/db/store';
import type { FillState, Plan } from '../src/profile/types';
import { type Keychain, SecretStore } from '../src/secrets/store';
import { dispatch } from '../src/server/router';
import { canaryKey, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let asking: boolean;
let allow: () => void;
let sent: string[];

const provider = async (input: Request | string | URL, init?: RequestInit) => {
  sent.push(await new Request(input, init).text());
  return Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'm', stop_reason: 'end_turn', stop_sequence: null,
    content: [{ type: 'text', text: '{"items":[]}' }], usage: { input_tokens: 1, output_tokens: 1 } });
};
beforeEach(async () => {
  temporary = temporaryHome(); sent = []; asking = false;
  const entries = new Map<string, string>();
  const answered = new Promise<void>((resolve) => { allow = resolve; });
  const keychain: Keychain = {
    get: async ({ name }) => { asking = true; await answered; return entries.get(name) ?? null; },
    set: async ({ name, value }) => void entries.set(name, value), delete: async ({ name }) => entries.delete(name),
  };
  await new SecretStore(temporary.home, keychain).set('anthropic', canaryKey());
  app = openApp(temporary.home, { keychain, logsPath: ':memory:', fetch: provider as AppOptions['fetch'], localFetch: (async () => { throw new Error('offline'); }) as AppOptions['localFetch'] });
  await call('PUT', '/api/settings', { values: { 'default.ask.provider': 'anthropic', 'default.ask.model': app.generation.describe('anthropic')!.defaultModel } });
});
afterEach(() => { allow(); app.close(); temporary.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;

async function untilAsked() {
  for (let i = 0; i < 300 && !asking; i += 1) await Bun.sleep(10);
  expect([asking, sent]).toEqual([true, []]);
}

/** Someone invented with two notes, and a request that waits for the key. */
async function waiting() {
  const me = app.store.createRecords('default-contacts', [{ name: 'Robin Vale' }], 'user')[0]!;
  const notes = app.store.createRecords('default-notes', [{ title: 'Lamp catalogue', body: 'Robin draws the spring lamps.' }, { title: 'Kiln repair', body: 'Robin fixes the kiln.' }], 'user');
  await call('PUT', '/api/mind/identity', { record: me.id });
  for (const note of notes) await call('POST', '/api/relationships', { sourceId: me.id, targetId: note.id, label: 'about' });
  const plan = await call<Plan>('POST', '/api/profile/fill/plan', { fields: ['about'], locale: 'en' });
  expect(asking).toBe(false);
  await call('POST', '/api/profile/fill/start', { fields: ['about'], locale: 'en', keys: { about: plan.fields[0]!.key } });
  await untilAsked();
  return notes;
}

test('a person who fills in the profile is asked for the key, and then it goes on', async () => {
  await waiting();
  allow();
  await app.profileFill.finished();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain('Lamp catalogue');
});

test('a record deleted for good while the key is waited for is not sent', async () => {
  const [lamp] = await waiting();
  const { token } = await call<ErasePlan>('GET', `/api/records/${lamp!.id}/erase`);
  await call('POST', `/api/records/${lamp!.id}/erase`, { token, confirm: true });
  allow();
  await app.profileFill.finished();
  expect(sent).toEqual([]);
  expect((await call<FillState>('GET', '/api/profile/fill')).outcomes).toMatchObject([{ field: 'about', reason: 'changed' }]);
});

const lastWords: [string, (note: StoredRecord) => unknown][] = [
  ['a dataset left out', ({ collectionId }) => call('POST', '/api/profile/fill/leave', { key: `dataset:${collectionId}`, out: true })],
  ['a record left out', ({ id }) => call('POST', '/api/profile/fill/leave', { key: id, out: true })],
  ['a record put in the trash', ({ id }) => app.store.deleteRecord(id)],
];
test.each(lastWords)('%s while the key is waited for is not sent, and the field says so', async (_what, change) => {
  const [lamp] = await waiting();
  await change(lamp!);
  allow();
  await app.profileFill.finished();
  expect(sent).toEqual([]);
  expect((await call<FillState>('GET', '/api/profile/fill')).outcomes).toMatchObject([{ field: 'about', reason: 'changed' }]);
});

test('an organization put in the trash while the key is waited for is not sent', async () => {
  const { id } = await call<{ id: string }>('POST', '/api/profile/organizations', { name: 'Kite Trust' });
  const [note] = app.store.createRecords('default-notes', [{ title: 'Kite plan', body: 'Kite Trust builds a hangar.' }], 'user');
  await call('POST', '/api/relationships', { sourceId: id, targetId: note!.id, label: 'about' });
  const path = `/api/profile/organizations/${id}/fill`;
  const plan = await call<Plan>('POST', `${path}/plan`, { fields: ['about'], locale: 'en' });
  await call('POST', `${path}/start`, { fields: ['about'], locale: 'en', keys: { about: plan.fields[0]!.key } });
  await untilAsked();
  app.store.deleteRecord(id);
  allow();
  await app.profileFill.finished();
  expect(sent).toEqual([]);
  await expect(call('GET', path)).rejects.toMatchObject({ code: 'not_found' });
});
