import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { Engines } from '../src/local-ai/engines';
import { LocalJobs } from '../src/local-ai/jobs';
import { commandOutput, LmsCommand, type Output, parseRuntimes, parseUpdates } from '../src/local-ai/lms-command';
import { engineRoutes } from '../src/server/engine-routes';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const clean: (() => void)[] = [];
afterEach(() => { while (clean.length) clean.pop()?.(); });

const LS = `LLM ENGINE                                     SELECTED    MODEL FORMAT
llama.cpp-mac-arm64-apple-metal@2.13.0            ✓            GGUF
llama.cpp-mac-arm64-apple-metal@2.12.1                         GGUF
mlx-llm-mac-arm64-apple-metal@1.4.0-beta.2        ✓         MLX, SAFETENSORS
`;
const PLAN = `Checking updates for selected installed runtime extensions... (Pass --all to include all)
Update Plan:

  llama.cpp-mac-arm64-apple-metal    2.13.0 → \u001b[33m2.14.0\u001b[39m

`;
const NOTHING = 'All matching runtime extensions are already up-to-date.';

function setup({ running = ['ollama', 'lmstudio'], output, canOpen = true, signed = true }: { running?: string[]; output?: Output; canOpen?: boolean; signed?: boolean } = {}) {
  const { home, cleanup } = temporaryHome();
  const fetcher = async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input), id = url.port === '11434' ? 'ollama' : 'lmstudio';
    if (!running.includes(id)) throw new Error('offline');
    if (url.pathname === '/api/version') return Response.json({ version: '0.21.3' });
    if (url.pathname === '/api/tags') return Response.json({ models: [{ name: 'a:1', details: { format: 'gguf' } }, { name: 'b:1', details: { format: 'gguf' } }, { name: 'c:1', details: {} }] });
    return Response.json({ models: [], data: [] });
  };
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: fetcher });
  clean.push(cleanup, app.close);
  const calls: string[][] = [], opened: string[] = [];
  const studio = new LmsCommand(() => '/lms', async () => signed, async (args, signal) => { calls.push(args.slice(1)); return output ? output(args.slice(1), signal) : { code: 0, text: LS }; });
  const parts = { describe: () => ({ installed: true, installerBytes: undefined, installerVersion: undefined }), canOpen: () => canOpen, open: async (id: string) => { opened.push(id); }, appVersion: async (id: string) => id === 'lmstudio' ? '0.4.30' : undefined };
  const finished = Promise.withResolvers<unknown>();
  const jobs = new LocalJobs((_, state) => finished.resolve(state));
  const routes = engineRoutes(new Engines(app.store, parts, { downloaded: false }, studio, fetcher), jobs);
  const call = (method: string, path: string, body?: object) => dispatch(routes, new Request(`http://lumen.test/api/local-ai/engines${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }));
  return { app, call, calls, opened, finished: finished.promise };
}

test('the runtime table and the update plan are read as LM Studio prints them', () => {
  expect(parseRuntimes(LS)).toEqual([
    { name: 'llama.cpp-mac-arm64-apple-metal', version: '2.13.0', selected: true, formats: ['GGUF'] },
    { name: 'llama.cpp-mac-arm64-apple-metal', version: '2.12.1', selected: false, formats: ['GGUF'] },
    { name: 'mlx-llm-mac-arm64-apple-metal', version: '1.4.0-beta.2', selected: true, formats: ['MLX', 'SAFETENSORS'] },
  ]);
  expect(parseRuntimes('No runtimes found.\nsomeone@example.com wrote this')).toEqual([]);
  expect(parseUpdates(PLAN)).toEqual([{ name: 'llama.cpp-mac-arm64-apple-metal', from: '2.13.0', to: '2.14.0' }]);
  expect(parseUpdates(NOTHING)).toEqual([]);
  expect(parseUpdates('Failed to reach the server')).toBeUndefined();
});

test('each engine shows only what it says itself', async () => {
  const f = setup();
  expect(await f.call('GET', '')).toMatchObject([
    { id: 'ollama', state: 'running', version: '0.21.3', formats: ['GGUF'], updates: false },
    { id: 'lmstudio', state: 'running', version: '0.4.30', formats: ['GGUF', 'MLX', 'SAFETENSORS'], updates: true, runtimes: [{ version: '2.13.0' }, { version: '2.12.1' }, { version: '1.4.0-beta.2' }] },
    { id: 'lumen', state: 'stopped', formats: ['GGUF'], updates: false },
  ]);
  expect(f.calls).toEqual([['runtime', 'ls']]);
});

test('a closed LM Studio is never started just to look, and a stopped Ollama has no version', async () => {
  const f = setup({ running: [] });
  const [ollama, studio] = await f.call('GET', '') as Record<string, unknown>[];
  expect(ollama).toMatchObject({ state: 'stopped', formats: [], updates: false });
  expect(ollama!.version).toBeUndefined();
  expect(studio).toMatchObject({ state: 'stopped', version: '0.4.30', updates: false });
  expect(studio!.runtimes).toBeUndefined();
  await expect(f.call('POST', '/lmstudio/check', {})).rejects.toMatchObject({ code: 'local_runtime_unavailable' });
  expect(f.calls).toEqual([]);
});

test('LM Studio on another computer is neither asked nor updated here', async () => {
  const f = setup();
  f.app.store.setSetting('local.lmstudio.baseURL', 'http://192.168.1.20:1234/v1');
  const studio = (await f.call('GET', '') as Record<string, unknown>[])[1]!;
  expect(studio).toMatchObject({ state: 'running', updates: false, open: false });
  expect(studio.version).toBeUndefined();
  await expect(f.call('POST', '/lmstudio/check', {})).rejects.toMatchObject({ code: 'local_engine_update_unsupported' });
  expect(f.calls).toEqual([]);
});

test('checking changes nothing, and updating needs a yes and proves itself', async () => {
  let updated = false;
  const f = setup({ output: async (args) => {
    if (args.includes('--yes')) updated = true;
    return { code: 0, text: args.includes('--dry-run') ? updated ? NOTHING : PLAN : LS };
  } });
  expect(await f.call('POST', '/lmstudio/check', {})).toMatchObject({ updates: [{ to: '2.14.0' }] });
  expect(f.calls).toEqual([['runtime', 'update', '--dry-run']]);
  await expect(f.call('POST', '/lmstudio/update', {})).rejects.toMatchObject({ code: 'local_consent_required' });
  expect(updated).toBe(false);
  expect(await f.call('POST', '/lmstudio/update', { consent: true })).toMatchObject({ state: 'working', progress: { phase: 'updating' } });
  await expect(f.call('POST', '/lmstudio/update', { consent: true })).rejects.toMatchObject({ code: 'local_job_busy' });
  expect(await f.finished).toMatchObject({ state: 'done' });
});

test('an update that did not arrive is a failure, whatever the exit code', async () => {
  const f = setup({ output: async (args) => ({ code: 0, text: args.includes('--dry-run') ? PLAN : '' }) });
  await f.call('POST', '/lmstudio/update', { consent: true });
  expect(await f.finished).toMatchObject({ state: 'failed', error: 'local_engine_update_failed' });
});

test('an unsigned command line is not run, and only known apps are opened', async () => {
  const f = setup({ signed: false });
  expect((await f.call('GET', '') as Record<string, unknown>[])[1]).toMatchObject({ updates: false });
  await expect(f.call('POST', '/lmstudio/check', {})).rejects.toMatchObject({ code: 'local_runtime_missing' });
  expect(f.calls).toEqual([]);
  await f.call('POST', '/ollama/open', {});
  expect(f.opened).toEqual(['ollama']);
  for (const id of ['lumen', 'finder']) await expect(f.call('POST', `/${id}/open`, {})).rejects.toMatchObject({ code: 'local_runtime_missing' });
  await expect(setup({ canOpen: false }).call('POST', '/lmstudio/open', {})).rejects.toMatchObject({ code: 'local_runtime_missing' });
});

test.skipIf(process.platform === 'win32')('a command ends at its limit or on Cancel, even when a helper keeps its output open', async () => {
  const cancelled = () => { const cancel = new AbortController(); setTimeout(() => cancel.abort(), 300); return cancel.signal; };
  for (const stop of [() => AbortSignal.timeout(300), cancelled]) {
    const started = performance.now();
    // The shell itself is gone at once. Its helper holds the output for eight seconds.
    expect((await commandOutput(['/bin/sh', '-c', 'sleep 8 & echo started'], stop())).code).not.toBe(0);
    expect(performance.now() - started).toBeLessThan(4_000);
  }
  expect(await commandOutput(['/bin/sh', '-c', 'echo out; echo problem >&2; exit 3'], AbortSignal.timeout(5_000))).toEqual({ code: 3, text: 'out\n\nproblem\n' });
}, 30_000);
