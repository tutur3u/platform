// A model picked or kept for suggestions is compared with that choice while its saved key is waited for, never with
// the one for questions. The keychain is a stand-in that waits, and nothing leaves this process.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { type AppOptions, openApp } from '../src/app';
import type { Guidance } from '../src/guidance/types';
import type { FinderModel } from '../src/review/types';
import { type Keychain, SecretStore } from '../src/secrets/store';
import { dispatch } from '../src/server/router';
import { canaryKey, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let asking: boolean;
let allow: () => void;
let sent: string[];
let other: FinderModel;

const provider = async (input: Request | string | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  sent.push((JSON.parse(await request.text()) as { model: string }).model);
  return Response.json({ id: 'msg_1', type: 'message', role: 'assistant', model: 'm', stop_reason: 'end_turn', stop_sequence: null,
    content: [{ type: 'text', text: '{"next":[],"know":[],"questions":["What is left?"]}' }], usage: { input_tokens: 1, output_tokens: 1 } });
};
beforeEach(async () => {
  temporary = temporaryHome(); sent = []; asking = false;
  const entries = new Map<string, string>();
  const answered = new Promise<void>((resolve) => { allow = resolve; });
  const keychain: Keychain = {
    get: async ({ name }) => { asking = true; await answered; return entries.get(name) ?? null; },
    set: async ({ name, value }) => void entries.set(name, value), delete: async ({ name }) => entries.delete(name),
  };
  const keys = new SecretStore(temporary.home, keychain);
  for (const name of ['openai', 'anthropic']) await keys.set(name, canaryKey());
  app = openApp(temporary.home, { keychain, logsPath: ':memory:', fetch: provider as AppOptions['fetch'], localFetch: (async () => { throw new Error('offline'); }) as AppOptions['localFetch'] });
  const { label, defaultModel } = app.generation.describe('anthropic')!;
  other = { provider: 'anthropic', label, model: defaultModel, place: 'cloud' };
  await save({ 'default.ask.provider': 'openai', 'default.ask.model': 'gpt-test' });
});
afterEach(() => { allow(); app.close(); temporary.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const save = (values: object) => call('PUT', '/api/settings', { values });
const keep = () => save({ 'default.suggest.provider': other.provider, 'default.suggest.model': other.model });
const until = async (check: () => boolean | Promise<boolean>) => { for (let i = 0; i < 300 && !await check(); i += 1) await Bun.sleep(10); expect(await check()).toBe(true); };
const read = async (id: string) => (await call<Guidance>('GET', `/api/records/${id}/guidance`)).ai!;
const task = () => app.store.createRecords('default-tasks', [{ title: 'Open the harbour library', details: 'Kofi pays.' }])[0]!.id;

/** Asks for suggestions, does `meanwhile` while the key is waited for, then allows it. */
async function run(own: boolean, meanwhile: object) {
  const id = task();
  await call('POST', `/api/records/${id}/guidance/generate`, { locale: 'en', provider: other.provider, model: other.model, place: other.place, ...(own && { own: true }) });
  await until(() => asking);
  await save(meanwhile);
  allow();
  await until(async () => !(await read(id)).working);
  return (await read(id)).error ?? 'sent';
}
const ASK = { 'default.ask.provider': 'openai', 'default.ask.model': 'gpt-other' };
const NONE = { 'default.ask.provider': 'off', 'default.ask.model': null };

describe('while its key is waited for', () => {
  test('a picked model is asked although questions now use another one', async () => {
    expect([await run(true, ASK), sent]).toEqual(['sent', [other.model]]);
  });
  test('a kept model is asked although questions now use another one', async () => {
    await keep();
    expect([await run(false, ASK), sent]).toEqual(['sent', [other.model]]);
  });
  test('a kept model that is given up gets nothing', async () => {
    await keep();
    expect([await run(false, { 'default.suggest.provider': null, 'default.suggest.model': null }), sent]).toEqual(['suggest_model_changed', []]);
  });
  test.each([['picked', true], ['kept', false]] as const)('None for questions stops a %s one', async (_name, own) => {
    if (!own) await keep();
    expect([await run(own, NONE), sent]).toEqual(['suggest_no_model', []]);
  });
});

test('by itself a record is read only when the key of the model for suggestions was used already', async () => {
  await call('PUT', '/api/mind/settings', { ai: true });
  const id = task();
  expect((await read(id)).auto).toBe(false);
  // One on this computer needs no key, also while the one for questions waits for its own.
  app.store.setSetting('default.suggest.provider', 'lmstudio');
  app.store.setSetting('default.suggest.model', 'lab/small');
  expect(app.mind.status().ai.state).toBe('needs_key');
  expect(await read(id)).toMatchObject({ model: { model: 'lab/small', place: 'device' }, auto: true });
  // A cloud kept for suggestions alone reads nothing by itself, with or without its key.
  await keep();
  allow();
  await app.secrets.get('anthropic');
  expect(await read(id)).toMatchObject({ model: other, auto: false });
  await save({ 'default.ask.provider': other.provider, 'default.ask.model': other.model });
  // The yes was for another service, so this one needs its own.
  expect((await read(id)).auto).toBe(false);
  await call('PUT', '/api/mind/settings', { ai: true });
  expect((await read(id)).auto).toBe(true);
});
