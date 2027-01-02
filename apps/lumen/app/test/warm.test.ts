// The model of an open chat is loaded early. Ollama and LM Studio are invented here, and nothing leaves this process.
import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { LOCAL_PROVIDERS, setLocalBaseURL } from '../src/llm/local';
import type { LinkState } from '../src/local-ai/runs-here';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const MODEL = 'paper-boat';
type Program = 'ollama' | 'lmstudio';

interface Says { at?: string; link?: LinkState; show?: object; loads?: number }
/** Opens a chat in a project that may use the cloud, and gives what the page hears and every request that loads something. */
async function warm(provider: Program, { at, link, show = { capabilities: ['completion'], details: { format: 'gguf' } }, loads = 200 }: Says = {}) {
  const { home, cleanup: remove } = temporaryHome();
  const loaded: string[] = [], hosts = new Set<string>();
  let isLoaded = false;
  const app = openApp(home, {
    keychain: memoryKeychain(), logsPath: ':memory:',
    localLink: async () => { if (!link) throw new Error('no command'); return link; },
    localFetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      hosts.add(url.hostname);
      switch (url.pathname) {
        case '/api/tags': return Response.json({ models: [{ name: MODEL, size: 1e9 }] });
        case '/api/show': return Response.json(show);
        case '/api/ps': return Response.json({ models: isLoaded ? [{ name: MODEL, size: 1e9, context_length: 8_192 }] : [] });
        case '/v1/models': return Response.json({ data: [{ id: MODEL }] });
        case '/api/v1/models': return Response.json({ models: [{ key: MODEL, type: 'llm', format: 'gguf', size_bytes: 1e9, max_context_length: 8_192, loaded_instances: isLoaded ? [{ id: MODEL, config: { context_length: 8_192 } }] : [] }] });
      }
      loaded.push(url.pathname);
      if (loads !== 200) return new Response('no', { status: loads });
      isLoaded = true;
      return Response.json(url.pathname.endsWith('/load') ? { type: 'llm', instance_id: MODEL, status: 'loaded', load_time_seconds: 1, load_config: { context_length: 8_192 } } : { model: MODEL, done: true });
    },
  });
  cleanup.push(remove, app.close);
  if (at) setLocalBaseURL(app.store, LOCAL_PROVIDERS.find(({ id }) => id === provider)!, at);
  const reply = await dispatch(app.routes, new Request('http://lumen.test/api/chat/warm', { method: 'POST', body: JSON.stringify({ provider, model: MODEL }), headers: { 'content-type': 'application/json' } }));
  return { reply, loaded, hosts: [...hosts] };
}

test.each<[Program, Says]>([['ollama', {}], ['lmstudio', { link: 'off' }]])('a model of %s on this computer is loaded', async (provider, says) => {
  const { reply, loaded } = await warm(provider, says);
  expect(reply).toEqual({ warm: true });
  expect(loaded).toHaveLength(1);
});

test.each<[string, Program, Says]>([
  ['Ollama on another computer', 'ollama', { at: 'http://192.168.1.20:11434/v1' }],
  ['Ollama at a name of the network', 'ollama', { at: 'http://garden.local:11434/v1' }],
  ['an Ollama model that runs elsewhere', 'ollama', { show: { capabilities: ['completion'], details: { format: 'gguf' }, remote_host: 'https://example.test', remote_model: 'big' } }],
  ['an Ollama that does not say what the model is', 'ollama', { show: {} }],
  ['LM Studio on another computer', 'lmstudio', { at: 'http://192.168.1.20:1234/v1', link: 'off' }],
  ['LM Studio with its link on', 'lmstudio', { link: 'on' }],
  ['LM Studio with an unclear answer about its link', 'lmstudio', { link: 'unknown' }],
  ['LM Studio without the command that knows its link', 'lmstudio', {}],
])('nothing is loaded in %s, and another computer hears nothing', async (_, provider, says) => {
  const { reply, loaded, hosts } = await warm(provider, says);
  expect(reply).toEqual({ warm: false });
  expect(loaded).toEqual([]);
  expect(hosts.filter((host) => !['127.0.0.1', 'localhost'].includes(host))).toEqual([]);
});

test('a model that cannot be loaded is no error for the page', async () => {
  expect((await warm('ollama', { loads: 500 })).reply).toEqual({ warm: false });
});
