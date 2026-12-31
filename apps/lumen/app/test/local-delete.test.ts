import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { servesRoute, worksAlone } from '../src/desktop-service';
import { BuiltinEmbeddings } from '../src/embeddings/builtin';
import { LocalJobs } from '../src/local-ai/jobs';
import { RuntimeSetup } from '../src/local-ai/runtime-install';
import { localSetupRoutes } from '../src/server/local-setup-routes';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()?.(); });

function setup(answers: { deleted?: number; loaded?: string[] | null; during?: () => void } = {}) {
  const { home, cleanup: remove } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  const jobs = new LocalJobs();
  cleanup.push(remove, app.close, () => jobs.close());
  const heard: string[] = [];
  const routes = localSetupRoutes(app.store, new BuiltinEmbeddings(home), new RuntimeSetup(home), jobs, async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    const method = init?.method ?? 'GET';
    // `show` only reads about a model.
    if (method !== 'GET' && pathname !== '/api/show') heard.push(`${method} ${pathname} ${init?.body}`);
    if (pathname === '/api/tags') return Response.json({ models: [{ name: 'small:latest', size: 5 }, { name: 'other:1b', size: 6 }] });
    if (pathname === '/api/ps') return answers.loaded === null ? new Response('{}', { status: 500 }) : Response.json({ models: (answers.loaded ?? []).map((name) => ({ name, size: 5, size_vram: 5, expires_at: '2030-01-01T00:00:00Z' })) });
    if (pathname === '/api/delete') answers.during?.();
    if (pathname === '/api/delete') return new Response('{}', { status: answers.deleted ?? 200 });
    return new Response('{}', { status: 404 });
  });
  const ask = (body: object) => dispatch(routes, new Request('http://lumen.test/api/local-ai/delete', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  return { ask, app, jobs, heard };
}
const small = { provider: 'ollama', model: 'small:latest', consent: true };

test('one installed model is deleted through Ollama, and its place in the settings stays', async () => {
  const f = setup({ loaded: ['other:1b'] });
  f.app.store.setSetting('default.ask.provider', 'ollama');
  f.app.store.setSetting('default.ask.model', 'small:latest');
  await f.ask(small);
  expect(f.heard).toEqual(['DELETE /api/delete {"model":"small:latest"}']);
  expect(f.app.store.getSetting('default.ask.model')).toBe('small:latest');
});

test('a model in memory is left alone, also when Ollama does not say what is there', async () => {
  for (const [loaded, code] of [[['small:latest'], 'local_model_loaded'], [null, 'local_runtime_unavailable']] as const) {
    const f = setup({ loaded: loaded && [...loaded] });
    await expect(f.ask(small)).rejects.toMatchObject({ code });
    expect(f.heard).toEqual([]);
  }
});

test('nothing is deleted without a yes, by another name, or where files could be meant', async () => {
  const f = setup();
  for (const [body, code] of [
    [{ ...small, consent: undefined }, 'local_consent_required'],
    [{ ...small, consent: 'true' }, 'local_consent_required'],
    [{ ...small, model: 'small' }, 'local_model_not_found'],
    [{ ...small, model: 'SMALL:latest' }, 'local_model_not_found'],
    [{ ...small, model: '../small' }, 'local_model_name'],
    [{ ...small, model: ['small:latest'] }, 'local_model_name'],
    [{ ...small, model: undefined }, 'local_model_name'],
    [{ ...small, provider: 'lmstudio' }, 'local_settings_unsupported'],
    [{ ...small, provider: 'openai' }, 'unknown_provider'],
  ] as const) await expect(f.ask(body)).rejects.toMatchObject({ code });
  expect(f.heard).toEqual([]);
});

test('nothing is deleted on another computer or while Ollama works on a model', async () => {
  const f = setup();
  f.app.store.setSetting('local.ollama.baseURL', 'http://192.168.1.5:11434/v1');
  await expect(f.ask(small)).rejects.toMatchObject({ code: 'local_loopback_required' });
  f.app.store.setSetting('local.ollama.baseURL', null);
  f.jobs.start('ollama', ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error()))));
  await expect(f.ask(small)).rejects.toMatchObject({ code: 'local_job_busy' });
  expect(f.heard).toEqual([]);
});

test('nothing is deleted while another open project works with Ollama, and nothing begins during a delete', async () => {
  const during: string[] = [];
  const f = setup({ during: () => { try { other.start('ollama', async () => undefined); } catch (error) { during.push((error as { code: string }).code); } } });
  const other = f.jobs.sharing(() => {});
  const gate = Promise.withResolvers<undefined>();
  other.start('ollama', () => gate.promise, { model: 'other:1b' });
  await expect(f.ask(small)).rejects.toMatchObject({ code: 'local_job_busy' });
  expect(f.heard).toEqual([]);
  gate.resolve(undefined);
  await Bun.sleep(1);
  await f.ask(small);
  expect(during).toEqual(['local_job_busy']);
  expect(f.heard).toHaveLength(1);
  // The place is free again, and what was said there before is still known.
  expect(other.status('ollama')).toEqual({ state: 'done', model: undefined });
  expect(other.start('ollama', async () => undefined).state).toBe('working');
});

test('a project that closes ends only its own downloads, and the built-in model stays its own', async () => {
  const heard: string[] = [];
  const first = new LocalJobs((key, { state }) => heard.push(`first ${key} ${state}`));
  const second = first.sharing((key, { state }) => heard.push(`second ${key} ${state}`));
  const wait = ({ signal }: { signal: AbortSignal }) => new Promise<undefined>((_, reject) => signal.addEventListener('abort', () => reject(new Error())));
  first.start('ollama', wait);
  second.start('lmstudio', wait);
  second.start('builtin', wait);
  expect(first.status('builtin')).toEqual({ state: 'idle' });
  expect(Object.keys(first.all())).toEqual(['ollama', 'lmstudio']);
  second.close();
  await Bun.sleep(1);
  expect(heard.sort()).toEqual(['second builtin cancelled', 'second lmstudio cancelled']);
  expect(first.status('ollama').state).toBe('working');
  first.close();
});

test('a refusal of Ollama is no success', async () => {
  await expect(setup({ deleted: 404 }).ask(small)).rejects.toMatchObject({ code: 'local_model_not_found' });
  await expect(setup({ deleted: 500 }).ask(small)).rejects.toMatchObject({ code: 'local_model_request_failed' });
});

test('background work needs the exact word of the app, and opens one route more', () => {
  for (const value of [undefined, '', '0', 'true', '1 ', 'yes']) expect(worksAlone(value)).toBe(false);
  expect(worksAlone('1')).toBe(true);
  const settings = { method: 'PUT', path: '/api/mind/settings' };
  expect(servesRoute(settings, false)).toBe(false);
  expect(servesRoute(settings, true)).toBe(true);
  for (const background of [true, false]) {
    for (const route of [
      ...['run', 'read', 'told', 'sources', 'pick'].map((name) => ({ method: 'POST', path: `/api/mind/${name}` })),
      { method: 'DELETE', path: '/api/mind/settings' }, { method: 'POST', path: '/api/work/x' },
      { method: 'PUT', path: '/api/embeddings/settings' }, { method: 'GET', path: '/api/meta' },
      { method: 'GET', path: '/api/voice/x' }, { method: 'POST', path: '/api/update' },
    ]) expect(servesRoute(route, background)).toBe(false);
    expect(servesRoute({ method: 'GET', path: '/api/mind/status' }, background)).toBe(true);
    expect(servesRoute({ method: 'POST', path: '/api/local-ai/delete' }, background)).toBe(true);
    // Speech to text on this Mac, and nothing else that hears.
    expect(servesRoute({ method: 'POST', path: '/api/voice/local/transcribe' }, background)).toBe(true);
    for (const path of ['/api/voice/transcribe', '/api/voice/live', '/api/voice/locally', '/api/voice/microphone-settings', '/api/recordings']) {
      expect(servesRoute({ method: 'POST', path }, background)).toBe(false);
    }
  }
});
