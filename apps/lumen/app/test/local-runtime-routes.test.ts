import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { GEMMA } from '../src/embeddings/gemma-config';
import { settingValues } from '../src/settings';
import { BuiltinEmbeddings } from '../src/embeddings/builtin';
import { LocalJobs, type LocalJob } from '../src/local-ai/jobs';
import { RuntimeSetup } from '../src/local-ai/runtime-install';
import { localSetupRoutes } from '../src/server/local-setup-routes';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()?.(); });

function setup(id: 'ollama' | 'lmstudio', onlineAfter: number) {
  const { home, cleanup: remove } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  const finished = Promise.withResolvers<LocalJob>();
  const jobs = new LocalJobs((_, result) => finished.resolve(result));
  cleanup.push(remove, app.close, () => jobs.close());
  const runtime = new RuntimeSetup(home);
  const calls: string[] = [];
  runtime.install = async (name) => { calls.push('install ' + name); };
  runtime.start = async (name) => { calls.push('start ' + name); };
  let probes = 0;
  const routes = localSetupRoutes(app.store, new BuiltinEmbeddings(home), runtime, jobs, async () => {
    if (++probes <= onlineAfter) throw new Error('offline');
    return Response.json({ data: [], models: [] });
  });
  const request = (body: object) => dispatch(routes, new Request('http://lumen.test/api/local-ai/runtime/' + id, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  return { request, calls, finished: finished.promise, probes: () => probes };
}

test('repair uses install consent and respects a running server', async () => {
  const f = setup('lmstudio', 0);
  await expect(f.request({ action: 'install' })).rejects.toMatchObject({ code: 'local_consent_required' });
  await f.request({ action: 'install', consent: true });
  expect(await f.finished).toEqual({ state: 'done' });
  expect(f.calls).toEqual([]);
});

for (const id of ['ollama', 'lmstudio'] as const) {
  test(`${id} installation rechecks only macOS LM Studio`, async () => {
    const f = setup(id, id === 'ollama' ? 2 : 1);
    await f.request({ action: 'install', consent: true });
    expect(await f.finished).toEqual({ state: 'done' });
    expect(f.calls).toEqual(['install ' + id]);
    expect(f.probes()).toBe(id === 'ollama' || process.platform === 'darwin' ? 2 : 1);
  });
}

test.skipIf(process.platform !== 'darwin')('LM Studio installation distinguishes an offline server from app placement', async () => {
  const f = setup('lmstudio', Infinity);
  await f.request({ action: 'install', consent: true });
  expect(await f.finished).toEqual({ state: 'failed', error: 'local_lmstudio_enable_server' });
}, 10000);

test('a second embedding copy requires consent and Use selects a verified installed Ollama model without pulling', async () => {
  const { home, cleanup: remove } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  const finished = Promise.withResolvers<LocalJob>();
  const jobs = new LocalJobs((_, result) => finished.resolve(result));
  cleanup.push(remove, app.close, () => jobs.close());
  const requests: string[] = [];
  const routes = localSetupRoutes(app.store, new BuiltinEmbeddings(home), new RuntimeSetup(home), jobs, async (input) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    requests.push(path);
    if (path === '/api/tags') return Response.json({ models: [{ name: GEMMA.ollama, digest: GEMMA.ollamaDigest }] });
    if (path === '/api/show') return Response.json({ capabilities: ['embedding'] });
    throw new Error('unexpected download');
  });
  const request = (action: string) => dispatch(routes, new Request('http://lumen.test/api/local-ai/runtime/ollama', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, model: GEMMA.ollama, purpose: 'embeddings' }),
  }));
  await expect(request('pull')).rejects.toMatchObject({ code: 'local_consent_required' });
  expect(requests).toEqual([]);
  expect(settingValues(app.store)['embeddings.provider']).toBe('builtin');
  await request('use');
  expect(await finished.promise).toEqual({ state: 'done', model: GEMMA.ollama });
  expect(requests).toEqual(['/api/tags', '/api/show']);
  expect(settingValues(app.store)).toMatchObject({ 'embeddings.provider': 'ollama', 'embeddings.model': GEMMA.ollama });
});
