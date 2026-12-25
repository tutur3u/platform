import { afterEach, expect, spyOn, test } from 'bun:test';
import { LOCAL_PROVIDERS, localGenerator } from '../src/llm/local';
import type { Fetch } from '../src/net/pinned-fetch';
import { chunk, openWith, sse } from './fake-lm-studio';
import { withoutOllamaChat } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const lmstudio = LOCAL_PROVIDERS.find(({ id }) => id === 'lmstudio')!;
const ollama = LOCAL_PROVIDERS.find(({ id }) => id === 'ollama')!;
const question = () => ({ system: 's', messages: [{ role: 'user' as const, content: 'q' }], signal: AbortSignal.timeout(5_000) });

/** Sets what may be set on a computer for another service, until the test ends. */
function computerHas(name: string, value: string) {
  const before = process.env[name];
  process.env[name] = value;
  cleanup.push(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
}

test('a local server gets only Lumen\'s own headers, whatever is set on this computer for another service', async () => {
  computerHas('OPENAI_CUSTOM_HEADERS', ['Authorization: Bearer invented-value', 'Accept: invented-value', 'Content-Type: invented-value', 'OpenAI-Organization: invented-value', 'X-Other: invented-value'].join('\n'));
  const headers: Record<string, string>[] = [];
  const answer: Fetch = async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (pathname !== '/api/chat' && !pathname.endsWith('/chat/completions')) return new Response('404 page not found', { status: 404 });
    headers.push(Object.fromEntries(new Headers(init?.headers)));
    return pathname === '/api/chat' ? new Response('{"message":{"content":"Yes"},"done":true,"done_reason":"stop"}\n') : sse(chunk({ role: 'assistant', content: 'Yes' }), chunk({}, 'stop'), 'data: [DONE]\n\n');
  };
  // Ollama's own address, a gateway in its place, and LM Studio's, each with an answer that is shown while it is written and one that is not.
  for (const [provider, fetcher] of [[ollama, answer], [ollama, withoutOllamaChat(answer)], [lmstudio, answer]] as const) {
    const run = await localGenerator(provider, openWith(fetcher, cleanup).store, fetcher).prepareText!('llama3.2');
    expect(await run({ ...question(), onDelta: () => {} })).toBe('Yes');
    expect(await run(question())).toBe('Yes');
  }
  expect(headers).toEqual(Array.from({ length: 6 }, () => ({ accept: 'application/json', authorization: 'Bearer local', 'content-type': 'application/json' })));
});

test('a setting of this computer does not make the library print where a request went', async () => {
  computerHas('OPENAI_LOG', 'debug');
  const printed: unknown[] = [];
  for (const way of ['log', 'info', 'debug', 'warn', 'error'] as const) {
    const spy = spyOn(console, way).mockImplementation((...words: unknown[]) => { printed.push(words); });
    cleanup.push(() => spy.mockRestore());
  }
  const failing: Fetch = async () => new Response('{"error":{"message":"private text"}}', { status: 500 });
  const run = await localGenerator(lmstudio, openWith(failing, cleanup).store, failing).prepareText!('llama3.2');
  await expect(run(question())).rejects.toMatchObject({ code: 'provider_error' });
  expect(printed).toEqual([]);
});
