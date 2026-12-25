// What a local program has to say before it gets a person's words. Every answer is invented, and the only real connections are to servers that a test itself opens on this computer.
import { afterEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { LmsCommand, type Output } from '../src/local-ai/lms-command';
import { type AskLink, type LinkState, readLink, RunsHere, throughProxy } from '../src/local-ai/runs-here';
import type { Fetch } from '../src/net/pinned-fetch';

const MODEL = 'paper-boat';
const said = (change: object = {}) => ({ status: 'offline', issues: ['deviceDisabled'], peers: [], deviceIdentifier: 'a', deviceName: 'b', ...change });
const peer = (status: string) => ({ deviceIdentifier: 'c', deviceName: 'd', status, loadedModels: [] });

describe('what the command of LM Studio says', () => {
  test.each<[string, LinkState, string]>([
    ['turned off', 'off', JSON.stringify(said())],
    ['nobody signed in', 'off', JSON.stringify(said({ issues: ['notLoggedIn'] }))],
    ['turned off, with more lines after it', 'off', `${JSON.stringify(said())}\n\nA note`],
    ['turned off, another computer known but not connected', 'off', JSON.stringify(said({ peers: [peer('disconnected')] }))],
    ['turned on', 'on', JSON.stringify(said({ status: 'online', issues: [] }))],
    ['starting', 'on', JSON.stringify(said({ status: 'starting', issues: [] }))],
    ['stopping', 'on', JSON.stringify(said({ status: 'stopping' }))],
    ['offline without a reason, so it connects again by itself', 'on', JSON.stringify(said({ issues: [] }))],
    ['turned off while a computer is still connected', 'on', JSON.stringify(said({ peers: [peer('connected')] }))],
    ['a status nobody knows', 'unknown', JSON.stringify(said({ status: 'paused' }))],
    ['a reason nobody knows', 'unknown', JSON.stringify(said({ issues: ['deviceDisabled', 'later'] }))],
    ['a computer in a state nobody knows', 'unknown', JSON.stringify(said({ peers: [peer('resting')] }))],
    ['no list of computers', 'unknown', JSON.stringify({ status: 'offline', issues: ['deviceDisabled'] })],
    ['another form', 'unknown', JSON.stringify({ link: { enabled: false } })],
    ['words', 'unknown', 'LM Link is disabled'],
    ['nothing', 'unknown', ''],
  ])('%s: %s', (_what, state, text) => { expect(readLink(text)).toBe(state); });

  const command = (output: Output, path: string | undefined = '/lms', signed = true) => new LmsCommand(() => path, async () => signed, output);
  const signal = new AbortController().signal;

  test('it is only asked to read, for the server at that port', async () => {
    const calls: string[][] = [];
    expect(await command(async (args) => { calls.push(args); return { code: 0, text: JSON.stringify(said()) }; }).link('1234', signal)).toBe('off');
    expect(calls).toEqual([['/lms', 'link', 'status', '--json', '--port', '1234']]);
  });

  test('a command that fails says nothing, whatever it printed', async () => {
    expect(await command(async () => ({ code: 1, text: JSON.stringify(said()) })).link('1234', signal)).toBe('unknown');
  });

  test('without the program, or with one that is not signed, nothing is run', async () => {
    let ran = 0;
    const output: Output = async () => { ran += 1; return { code: 0, text: JSON.stringify(said()) }; };
    const missing = new LmsCommand(() => undefined, async () => true, output);
    for (const each of [missing, command(output, '/lms', false)]) expect(await each.link('1234', signal).catch((error: { code: string }) => error.code)).toBe('local_runtime_missing');
    expect(ran).toBe(0);
  });
});

describe('a question to a local program', () => {
  /** Answers what comes before a question with `first`, and notes the questions. */
  function setup({ here = true, link, first }: { here?: boolean; link?: AskLink; first?: (path: string) => Response } = {}) {
    const state = { here, asked: [] as string[], before: [] as string[] };
    const server: Fetch = async (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (/chat|embed/.test(url.pathname)) { state.asked.push(url.href); return new Response('said'); }
      state.before.push(url.pathname);
      return first?.(url.pathname) ?? (url.pathname.endsWith('/api/show') ? Response.json({ details: { format: 'gguf' } }) : Response.json({ models: [] }));
    };
    const proof = new RunsHere(() => state.here, link, server);
    const send = (provider: string, url: string, last?: () => void, signal?: AbortSignal) => proof.through(provider, MODEL, server, { last })(url, { method: 'POST', body: 'words', signal })
      .then(() => 'sent', (error: { code?: string; name: string }) => error.code ?? error.name);
    return { state, proof, send };
  }
  const OLLAMA = 'http://localhost:11434/api/chat', STUDIO = 'http://localhost:1234/v1/chat/completions';

  test.each(['/api/chat', '/api/embed', '/v1/chat/completions', '/v1/embeddings'])('goes to %s of Ollama once it knows the model, and is asked each time', async (path) => {
    const { state, send } = setup();
    for (let time = 0; time < 2; time += 1) expect(await send('ollama', `http://localhost:11434/prefix${path}`)).toBe('sent');
    expect(state.before).toEqual(['/prefix/api/show', '/prefix/api/show']);
    expect(state.asked).toHaveLength(2);
  });

  test.each<[string, string, () => Response]>([
    ['nothing about it', 'local_server_unknown', () => Response.json({})],
    ['another form', 'local_server_unknown', () => Response.json([1])],
    ['only what the model can do', 'local_server_unknown', () => Response.json({ capabilities: ['completion'], details: {} })],
    ['a format without a name', 'local_server_unknown', () => Response.json({ details: { format: '' } })],
    ['words', 'local_server_unknown', () => new Response('ok')],
    ['that it has no such page', 'local_server_unknown', () => new Response('404 page not found', { status: 404 })],
    ['that it does not have the model', 'provider_model_not_found', () => Response.json({ error: `model '${MODEL}' not found` }, { status: 404 })],
    ['that something went wrong', 'provider_error', () => new Response('', { status: 503 })],
    ['another computer', 'local_model_elsewhere', () => Response.json({ details: { format: '' }, remote_host: 'https://example.test' })],
    ['another name elsewhere', 'local_model_elsewhere', () => Response.json({ details: { format: 'gguf' }, remote_model: 'paper-boat:large' })],
  ])('does not go to Ollama when it says %s', async (_what, code, first) => {
    const { state, send } = setup({ first });
    expect(await send('ollama', OLLAMA)).toBe(code);
    expect(state.asked).toEqual([]);
  });

  test('goes to LM Studio with the link off, at the address the command looked at', async () => {
    const ports: string[] = [];
    const { state, send } = setup({ link: async (port) => { ports.push(port); return 'off'; } });
    expect(await send('lmstudio', STUDIO)).toBe('sent');
    expect(ports).toEqual(['1234']);
    expect(state.asked).toEqual(['http://127.0.0.1:1234/v1/chat/completions']);
  });

  test.each<[string, string, AskLink | undefined]>([
    ['on', 'local_link_on', async () => 'on'],
    ['not known', 'local_link_unknown', async () => 'unknown'],
    ['not known, because the command failed', 'local_link_unknown', async () => { throw new Error('no'); }],
    ['not known, because there is no command', 'local_link_unknown', undefined],
  ])('does not go to LM Studio when the link is %s', async (_what, code, link) => {
    const { state, send } = setup({ link });
    expect(await send('lmstudio', STUDIO)).toBe(code);
    expect(state.asked).toEqual([]);
  });

  test('does not wait for a command that never ends', async () => {
    const { state, send } = setup({ link: () => new Promise(() => {}) });
    expect(await send('lmstudio', STUDIO)).toBe('local_link_unknown');
    expect(state.asked).toEqual([]);
  }, 12_000);

  test('ends at once when the person stops it during the check', async () => {
    const stop = new AbortController();
    const { state, send } = setup({ link: () => { setTimeout(() => stop.abort(), 10); return new Promise(() => {}); } });
    const began = performance.now();
    expect(await send('lmstudio', STUDIO, undefined, stop.signal)).not.toBe('sent');
    expect(performance.now() - began).toBeLessThan(3_000);
    expect(state.asked).toEqual([]);
  });

  test('does not go to a program that is not LM Studio, however the link is', async () => {
    for (const first of [() => new Response('', { status: 404 }), () => Response.json({ object: 'list', data: [] }), () => new Response('ok')]) {
      const { state, send } = setup({ first, link: async () => 'off' });
      expect(await send('lmstudio', STUDIO)).toBe('local_server_unknown');
      expect(state.asked).toEqual([]);
    }
  });

  test('goes to no other kind of program, no other computer and no address the check does not know', async () => {
    const { state, send } = setup({ link: async () => 'off' });
    expect(await send('other', STUDIO)).toBe('local_server_unknown');
    expect(await send('lmstudio', 'http://192.168.4.20:1234/v1/chat/completions')).toBe('project_stays_here');
    // The command only looks at 127.0.0.1.
    expect(await send('lmstudio', 'http://[::1]:1234/v1/chat/completions')).toBe('local_link_unknown');
    expect(await send('lmstudio', 'http://localhost:1234/prefix/v1/chat/completions')).toBe('local_server_unknown');
    expect(await send('ollama', 'http://localhost:11434/api/chat/again')).toBe('local_server_unknown');
    expect(state.asked).toEqual([]);
  });

  test('is held back when something changed during the check', async () => {
    for (const [provider, url] of [['ollama', OLLAMA], ['lmstudio', STUDIO]] as const) {
      const { state, send } = setup({ link: async () => 'off' });
      // It is asked after the check, not before it.
      let looked = 0;
      expect(await send(provider, url, () => { looked = state.before.length; throw new Error('changed'); })).toBe('Error');
      expect(looked).toBe(1);
      expect(state.asked).toEqual([]);
    }
  });

  test('is not checked where the cloud is allowed', async () => {
    let looked = 0;
    const { state, send } = setup({ here: false, link: async () => { looked += 1; return 'on'; } });
    for (const provider of ['lmstudio', 'other']) expect(await send(provider, STUDIO)).toBe('sent');
    expect(state.asked).toEqual([STUDIO, STUDIO]);
    expect([looked, state.before.length]).toEqual([0, 0]);
  });
});

test('a page asks about the link once in a while, and only for this computer', async () => {
  const ports: string[] = [];
  const proof = new RunsHere(() => false, async (port) => { ports.push(port); return port === '1' ? 'on' : port === '2' ? 'unknown' : 'off'; });
  expect(await Promise.all(['http://localhost:1/v1', 'http://localhost:1/v1', 'http://localhost:2/v1', 'http://localhost:3/v1', 'http://192.168.4.20:1/v1'].map((url) => proof.linked(url)))).toEqual([true, true, false, false, false]);
  expect(ports).toEqual(['1', '2', '3']);
});

describe('a proxy in the environment', () => {
  test.each<[string, Record<string, string | undefined>, boolean]>([
    ['1.3.14', { http_proxy: 'http://proxy.test:8080' }, true], ['1.4.2', { ALL_PROXY: 'http://proxy.test:8080', NO_PROXY: 'localhost' }, true], ['1.4.2', { HTTPS_PROXY: 'http://proxy.test:8080' }, true],
    ['1.4.2', {}, false], ['1.4.2', { http_proxy: '', HTTP_PROXY: ' ' }, false],
    ['1.4.3', { http_proxy: 'http://proxy.test:8080' }, false], ['1.4.10', { http_proxy: 'http://proxy.test:8080' }, false], ['2.0.0', { all_proxy: 'http://proxy.test:8080' }, false],
  ])('Bun %s with %j could use it for this computer: %p', (version, env, could) => { expect(throughProxy(version, env)).toBe(could); });

  test('holds a question back where it could be used, before anything is asked, and only in a project that stays here', async () => {
    for (const provider of ['ollama', 'lmstudio']) for (const here of [true, false]) {
      const asked: string[] = [];
      const server: Fetch = async (input) => { asked.push(String(input)); return new Response('said'); };
      const send = new RunsHere(() => here, async () => 'off', server, () => true).through(provider, MODEL, server);
      const url = `http://localhost:1234${provider === 'ollama' ? '/api/chat' : '/v1/chat/completions'}`;
      expect(await send(url, { method: 'POST', body: 'words' }).then(() => 'sent', (error: { code?: string }) => error.code)).toBe(here ? 'local_proxy' : 'sent');
      expect(asked).toEqual(here ? [] : [url]);
    }
  });

  const servers: { stop: (now: boolean) => unknown }[] = [];
  afterEach(async () => { while (servers.length) await servers.pop()!.stop(true); });

  test.each([['nothing left out', {}], ['localhost left out', { NO_PROXY: 'localhost' }]])('gets nothing that is meant for this computer, with %s', async (_what, left) => {
    const asked: string[] = [], passed: string[] = [];
    const program = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => {
      const { pathname } = new URL(request.url);
      asked.push(pathname);
      return pathname === '/api/show' ? Response.json({ details: { format: 'gguf' } }) : pathname === '/api/v1/models' ? Response.json({ models: [] }) : new Response('said');
    } });
    const proxy = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => { passed.push(new URL(request.url).pathname); return new Response('from the proxy'); } });
    servers.push(program, proxy);
    const { NO_PROXY: _1, no_proxy: _2, ...clean } = process.env;
    const address = `http://127.0.0.1:${proxy.port}`;
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'fixtures/local-direct.ts'), String(program.port)], {
      env: { ...clean, HTTP_PROXY: address, http_proxy: address, ALL_PROXY: address, all_proxy: address, ...left }, stdin: 'ignore', stdout: 'pipe', stderr: 'inherit', timeout: 20_000 });
    const said = JSON.parse(await new Response(child.stdout).text()) as Record<string, string>;
    expect(await child.exited).toBe(0);
    expect(Object.keys(said)).toHaveLength(8);
    expect(new Set(Object.values(said))).toEqual(new Set(['said']));
    expect(asked.filter((path) => /chat/.test(path))).toHaveLength(8);
    // Only what the fixture asks for plainly.
    expect(passed).toEqual(['/plain']);
  }, 30_000);
});
