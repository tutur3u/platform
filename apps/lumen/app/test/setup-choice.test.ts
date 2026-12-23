import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { GEMMA } from '../src/embeddings/gemma-config';
import type { BuiltinEmbeddings } from '../src/embeddings/builtin';
import { LocalJobs } from '../src/local-ai/jobs';
import { RuntimeSetup } from '../src/local-ai/runtime-install';
import { localSetupRoutes } from '../src/server/local-setup-routes';
import { dispatch } from '../src/server/router';
import { settingValues } from '../src/settings';
import { memoryKeychain, temporaryHome } from './helpers';

const clean: (() => void)[] = [];
afterEach(() => { while (clean.length) clean.pop()?.(); });

/** Two engines that hold one model for related records each, and answer only when the test lets them. */
function setup() {
  const { home, cleanup } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: async () => { throw new Error('offline'); } });
  const jobs = new LocalJobs();
  clean.push(cleanup, app.close, () => jobs.close());
  const gates = { ollama: Promise.withResolvers<void>(), lmstudio: Promise.withResolvers<void>(), builtin: Promise.withResolvers<void>() };
  const builtin = { downloaded: true, download: () => gates.builtin.promise } as unknown as BuiltinEmbeddings;
  const routes = localSetupRoutes(app.store, builtin, new RuntimeSetup(home), jobs, async (input) => {
    const { port, pathname } = new URL(input instanceof Request ? input.url : input);
    if (port === '11434') {
      await gates.ollama.promise;
      if (pathname === '/api/tags') return Response.json({ models: [{ name: 'small:latest', digest: 'a' }, { name: GEMMA.ollama, digest: GEMMA.ollamaDigest }] });
      if (pathname === '/api/show') return Response.json({ capabilities: ['completion', 'embedding'] });
      if (pathname === '/api/ps') return Response.json({ models: [{ name: 'small:latest', size: 1e9, context_length: 8192 }] });
      if (pathname === '/api/generate') return Response.json({ done: true });
    } else {
      await gates.lmstudio.promise;
      if (pathname === '/api/v1/models') return Response.json({ models: [{ key: 'lab/vectors', type: 'embedding', loaded_instances: [{ id: 'lab/vectors' }] }] });
    }
    return new Response('', { status: 404 });
  });
  const press = (path: string, body: object) => dispatch(routes, new Request(`http://lumen.test/api/local-ai/${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  const choose = (values: object) => dispatch(app.routes, new Request('http://lumen.test/api/settings', {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values }),
  }));
  const ready = async (key: keyof typeof gates) => {
    gates[key].resolve();
    for (let tries = 0; tries < 200 && jobs.status(key).state === 'working'; tries += 1) await Bun.sleep(10);
    return jobs.status(key);
  };
  return { app, press, choose, ready, values: () => settingValues(app.store) };
}

test('a setup nobody changed their mind about is saved for every job it was started for', async () => {
  const { press, ready, values } = setup();
  await press('runtime/ollama', { action: 'use', model: 'small:latest', purposes: ['generate', 'ask'] });
  expect(await ready('ollama')).toEqual({ state: 'done', model: 'small:latest' });
  expect(values()).toMatchObject({ 'default.ask.provider': 'ollama', 'default.ask.model': 'small:latest', 'default.generate.provider': 'ollama', 'default.generate.model': 'small:latest' });
});

test('None saved while a model is set up stays, and only that job is left alone', async () => {
  const { press, choose, ready, values } = setup();
  await press('runtime/ollama', { action: 'use', model: 'small:latest', purposes: ['generate', 'ask'] });
  await choose({ 'default.ask.provider': 'off', 'default.ask.model': null });
  expect((await ready('ollama')).state).toBe('done');
  expect(values()).toMatchObject({ 'default.ask.provider': 'off', 'default.generate.provider': 'ollama', 'default.generate.model': 'small:latest' });
});

test('None for related records, saved during the built-in download, stays', async () => {
  const { press, choose, ready, values } = setup();
  await press('builtin', { consent: true });
  await choose({ 'embeddings.provider': 'off' });
  expect((await ready('builtin')).state).toBe('done');
  expect(values()['embeddings.provider']).toBe('off');
});

test('None saved once more while a setup runs is a new choice and stays', async () => {
  const { press, choose, ready, values } = setup();
  const none = { 'default.ask.provider': 'off', 'default.ask.model': null };
  await choose({ ...none, 'embeddings.provider': 'off' });
  await press('runtime/ollama', { action: 'use', model: 'small:latest', purposes: ['generate', 'ask'] });
  await press('builtin', { consent: true });
  await choose(none);
  await choose({ 'embeddings.provider': 'off' });
  expect((await ready('ollama')).state).toBe('done');
  expect((await ready('builtin')).state).toBe('done');
  expect(values()).toMatchObject({ 'default.ask.provider': 'off', 'default.generate.provider': 'ollama', 'embeddings.provider': 'off' });
});

test('None saved before a setup, or another setting saved while it runs, does not stop it', async () => {
  const { press, choose, ready, values } = setup();
  await choose({ 'default.ask.provider': 'off', 'default.ask.model': null });
  await press('runtime/ollama', { action: 'use', model: 'small:latest', purpose: 'ask' });
  await choose({ 'ui.density': 'compact' });
  expect((await ready('ollama')).state).toBe('done');
  expect(values()).toMatchObject({ 'default.ask.provider': 'ollama', 'default.ask.model': 'small:latest' });
});

for (const first of ['ollama', 'lmstudio'] as const) {
  test(`of two setups at once the one asked for last is used, also when ${first} is ready first`, async () => {
    const { press, ready, values } = setup();
    await press('runtime/ollama', { action: 'use', model: GEMMA.ollama, purpose: 'embeddings' });
    await press('runtime/lmstudio', { action: 'use', model: 'lab/vectors', purpose: 'embeddings' });
    expect((await ready(first)).state).toBe('done');
    expect((await ready(first === 'ollama' ? 'lmstudio' : 'ollama')).state).toBe('done');
    expect(values()).toMatchObject({ 'embeddings.provider': 'lmstudio', 'embeddings.model': 'lab/vectors' });
  });
}
