import { afterEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import { checkReply, extractJson } from '../src/llm/json-reply';
import { LOCAL_PROVIDERS, localBaseURL, localGenerator, probeLocal, setLocalBaseURL } from '../src/llm/local';
import { localFetch } from '../src/llm/local-fetch';
import { isLocalHost, parseLocalBaseURL } from '../src/llm/local-url';
import { exampleFormat, outputSchema } from '../src/llm/prompts';
import type { Fetch } from '../src/net/pinned-fetch';
import { memoryKeychain, temporaryHome } from './helpers';

const ollama = LOCAL_PROVIDERS.find((provider) => provider.id === 'ollama')!;
const lmstudio = LOCAL_PROVIDERS.find((provider) => provider.id === 'lmstudio')!;

interface Seen {
  url: string;
  body: Record<string, unknown> | null;
  redirect: RequestRedirect | undefined;
}

/** A fake local server: routes by path, records every request it is sent. */
function fakeServer(routes: Record<string, (body: Record<string, unknown> | null) => Response>) {
  const seen: Seen[] = [];
  const fetcher: Fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const raw = init?.body ? String(init.body) : null;
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    seen.push({ url: url.href, body, redirect: init?.redirect });
    const route = routes[url.pathname];
    if (!route) return new Response('not found', { status: 404 });
    return route(body);
  };
  return { fetcher, seen };
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

/** A chat completion reply, as a stream or as one object, whichever was asked for. */
function completion(content: string, body: Record<string, unknown> | null) {
  const usage = { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 };
  if (body?.stream) {
    const chunks = [
      { id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] },
      { id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      { id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [], usage },
    ];
    const text = `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`;
    return new Response(text, { headers: { 'content-type': 'text/event-stream' } });
  }
  return json({
    id: 'c',
    object: 'chat.completion',
    created: 1,
    model: 'm',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage,
  });
}

const fields = [
  { key: 'title', label: 'Title', type: 'text' as const },
  { key: 'body', label: 'Body', type: 'longtext' as const },
];

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

function openTestApp(localFetch?: Fetch) {
  const temporary = temporaryHome();
  const app = openApp(temporary.home, { keychain: memoryKeychain(), localFetch });
  cleanups.push(() => {
    app.close();
    temporary.cleanup();
  });
  return app;
}

const generateInput = (model = 'llama3.2') => ({
  instruction: 'Three onboarding notes',
  collectionName: 'Notes',
  fields,
  count: 2,
  locale: 'en' as const,
  model,
  signal: new AbortController().signal,
});

describe('local base URLs', () => {
  test('only this computer and private networks count as local', () => {
    for (const host of ['localhost', 'studio.local', 'a.localhost', '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.20', '[::1]', 'fd12:3456::1', 'fe80::1']) {
      expect(isLocalHost(host)).toBe(true);
    }
    for (const host of ['example.com', '8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.0.1', '2001:4860::8888', 'localhost.example.com', '11.0.0.1']) {
      expect(isLocalHost(host)).toBe(false);
    }
  });

  test('a base URL is normalised, and anything else is refused with a reason', () => {
    expect(parseLocalBaseURL(' http://localhost:11434/v1/ ')).toBe('http://localhost:11434/v1');
    expect(parseLocalBaseURL('http://192.168.1.4:1234/v1')).toBe('http://192.168.1.4:1234/v1');
    const code = (value: unknown) => {
      try {
        parseLocalBaseURL(value);
        return 'accepted';
      } catch (error) {
        return (error as LumenError).code;
      }
    };
    expect(code('https://api.openai.com/v1')).toBe('base_url_not_local');
    expect(code('http://8.8.8.8/v1')).toBe('base_url_not_local');
    for (const bad of ['not a url', 'ftp://localhost/v1', 'http://user:pass@localhost/v1', 'http://localhost/v1?x=1', 'http://localhost/v1#a', 42, 'http://localhost/' + 'a'.repeat(400)]) {
      expect(code(bad)).toBe('invalid_base_url');
    }
  });

  test('the configured address is stored, and the default is stored as nothing', () => {
    const app = openTestApp();
    expect(localBaseURL(app.store, ollama)).toBe('http://localhost:11434/v1');
    setLocalBaseURL(app.store, ollama, 'http://127.0.0.1:9999/v1/');
    expect(localBaseURL(app.store, ollama)).toBe('http://127.0.0.1:9999/v1');
    expect(() => setLocalBaseURL(app.store, ollama, 'https://example.com/v1')).toThrow();
    expect(localBaseURL(app.store, ollama)).toBe('http://127.0.0.1:9999/v1');
    setLocalBaseURL(app.store, ollama, ollama.defaultBaseURL);
    expect(app.store.getSetting('local.ollama.baseURL')).toBeNull();
  });
});

describe('the local fetch', () => {
  test('reaches only the configured origin, under its path or /api/, without following redirects', async () => {
    const { fetcher, seen } = fakeServer({ '/v1/models': () => json({ data: [] }), '/api/tags': () => json({ models: [] }) });
    const send = localFetch('http://localhost:11434/v1', fetcher);
    expect((await send('http://localhost:11434/v1/models')).ok).toBe(true);
    expect((await send('http://localhost:11434/api/tags')).ok).toBe(true);
    for (const blocked of ['http://localhost:11435/v1/models', 'http://127.0.0.1:11434/v1/models', 'https://example.com/v1/models', 'http://localhost:11434/other', 'http://a:b@localhost:11434/v1/models']) {
      await expect(send(blocked)).rejects.toMatchObject({ code: 'blocked_host' });
    }
    expect(seen.map((entry) => entry.url)).toEqual(['http://localhost:11434/v1/models', 'http://localhost:11434/api/tags']);
    expect(seen.every((entry) => entry.redirect === 'error')).toBe(true);
  });

  test('of a failed response only the status is kept', async () => {
    const { fetcher } = fakeServer({ '/v1/models': () => new Response('secret detail', { status: 500 }) });
    const response = await localFetch('http://localhost:1234/v1', fetcher)('http://localhost:1234/v1/models');
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('');
  });
});

describe('detecting a local server', () => {
  test('Ollama models come from /api/tags, with their size and family', async () => {
    const { fetcher, seen } = fakeServer({
      '/api/tags': () => json({ models: [{ name: 'llama3.2:latest', details: { parameter_size: '3.2B', family: 'llama' } }, { name: 'qwen3:8b' }] }),
    });
    const status = await probeLocal(ollama, 'http://localhost:11434/v1', fetcher);
    expect(status).toEqual({
      state: 'running',
      baseURL: 'http://localhost:11434/v1',
      models: [{ id: 'llama3.2:latest', detail: '3.2B · llama' }, { id: 'qwen3:8b', detail: undefined }],
    });
    expect(seen.map((entry) => entry.url)).toEqual(['http://localhost:11434/api/tags']);
  });

  test('without /api/tags, the OpenAI-compatible model list is used', async () => {
    const { fetcher } = fakeServer({ '/v1/models': () => json({ object: 'list', data: [{ id: 'qwen2.5-7b-instruct' }] }) });
    expect(await probeLocal(ollama, 'http://localhost:11434/v1', fetcher)).toMatchObject({ state: 'running', models: [{ id: 'qwen2.5-7b-instruct' }] });
    const studio = await probeLocal(lmstudio, 'http://localhost:1234/v1', fetcher);
    expect(studio).toMatchObject({ state: 'running', models: [{ id: 'qwen2.5-7b-instruct' }] });
  });

  test('a server that is not there is offline; one that answers wrongly is an error', async () => {
    const refused: Fetch = async () => {
      throw new TypeError('connect ECONNREFUSED');
    };
    expect(await probeLocal(lmstudio, 'http://localhost:1234/v1', refused)).toEqual({ state: 'offline', baseURL: 'http://localhost:1234/v1', models: [] });
    const broken = fakeServer({ '/v1/models': () => new Response('oops', { status: 500 }) });
    expect((await probeLocal(lmstudio, 'http://localhost:1234/v1', broken.fetcher)).state).toBe('error');
    const odd = fakeServer({ '/v1/models': () => json({ unexpected: true }) });
    expect((await probeLocal(lmstudio, 'http://localhost:1234/v1', odd.fetcher)).state).toBe('error');
  });

  test('the providers list reports local sources, which need no key', async () => {
    const { fetcher } = fakeServer({ '/api/tags': () => json({ models: [{ name: 'llama3.2' }] }) });
    const app = openTestApp(fetcher);
    const providers = await app.generation.providers();
    const local = providers.filter((provider) => provider.local);
    expect(local.map((provider) => provider.id).sort()).toEqual(['lmstudio', 'ollama']);
    expect(local.find((provider) => provider.id === 'ollama')).toMatchObject({ ready: true, canAnswer: true });
    expect(local.find((provider) => provider.id === 'lmstudio')).toMatchObject({ ready: false });
  });
});

describe('structured output from a local model', () => {
  const records = { records: [{ title: 'Welcome', body: 'Read the handbook' }, { title: 'Laptop', body: 'Order one' }] };

  test('a model that follows the JSON schema is used as is', async () => {
    const { fetcher, seen } = fakeServer({ '/v1/chat/completions': (body) => completion(JSON.stringify(records), body) });
    const app = openTestApp(fetcher);
    const result = await localGenerator(ollama, app.store, fetcher).generate(generateInput());
    expect(result).toEqual(records.records);
    const chats = seen.filter((entry) => entry.url.endsWith('/chat/completions'));
    expect(chats).toHaveLength(1);
    expect(chats[0]?.body?.response_format).toBeDefined();
    expect(chats[0]?.body?.model).toBe('llama3.2');
  });

  test('generation and Ask log usage from local completions', async () => {
    let content = JSON.stringify(records);
    const { fetcher } = fakeServer({ '/v1/chat/completions': (body) => completion(content, body) });
    const app = openTestApp(fetcher);
    const collection = app.store.createCollection({ name: 'Local notes', fields });
    const request = { collectionId: collection.id, provider: 'ollama', model: 'llama3.2' };
    await app.generation.run({ ...request, instruction: 'Create some notes', count: 2 });
    content = 'The handbook is in [1].';
    await app.generation.ask({ ...request, question: 'Where is the handbook?' });
    const log = app.logger.list({ source: 'ai' }).entries;
    expect(log.map(({ event }) => event)).toEqual(['ask', 'generate']);
    for (const { data } of log) {
      expect(data).toMatchObject({
        provider: 'ollama', model: 'llama3.2', recordCount: 2,
        usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 },
      });
    }
  });

  test('when structured output fails, plain JSON is asked for and repaired once', async () => {
    let plain = 0;
    const { fetcher, seen } = fakeServer({
      '/v1/chat/completions': (body) => {
        if (body?.response_format) return json({ error: 'response_format not supported' }, 400);
        plain += 1;
        if (plain === 1) return completion('Sure! Here you go: {"records": [{"body": "no title"}]}', body);
        return completion(`\`\`\`json\n${JSON.stringify(records)}\n\`\`\``, body);
      },
    });
    const app = openTestApp(fetcher);
    const result = await localGenerator(ollama, app.store, fetcher).generate(generateInput());
    expect(result).toEqual(records.records);
    const chats = seen.filter((entry) => entry.url.endsWith('/chat/completions'));
    expect(chats.filter((entry) => !entry.body?.response_format)).toHaveLength(2);
    const repair = chats.at(-1)?.body?.messages as { role: string; content: string }[];
    expect(repair.at(-1)?.content).toContain('did not match the format');
    expect(repair.some((message) => message.role === 'assistant')).toBe(true);
  });

  test('a schema reply with no records is asked for again in plain JSON', async () => {
    const { fetcher, seen } = fakeServer({
      '/v1/chat/completions': (body) =>
        completion(JSON.stringify(body?.response_format ? { records: [] } : records), body),
    });
    const app = openTestApp(fetcher);
    const result = await localGenerator(ollama, app.store, fetcher).generate(generateInput());
    expect(result).toEqual(records.records);
    const chats = seen.filter((entry) => entry.url.endsWith('/chat/completions'));
    expect(chats.map((entry) => Boolean(entry.body?.response_format))).toEqual([true, false]);
  });

  test('background text asks for its JSON schema, and once more without one when the server refuses it', async () => {
    const format = { name: 'picture', schema: { type: 'object', properties: { summary: { type: 'string' } } } };
    const request = { provider: 'ollama', model: 'llama3.2', system: 'Reply with JSON.', prompt: 'Records', operation: 'process', background: true } as const;
    for (const reply of ['follows', 'refuses', 'empty'] as const) {
      const { fetcher, seen } = fakeServer({
        '/v1/chat/completions': (body) => body?.response_format && reply === 'refuses' ? json({ error: 'response_format not supported' }, 400)
          : completion(body?.response_format && reply === 'empty' ? '' : '{"summary":"Two notes"}', body),
      });
      const app = openTestApp(fetcher);
      expect((await app.generation.workspaceText({ ...request, format })).text).toBe('{"summary":"Two notes"}');
      const chats = seen.filter((entry) => entry.url.endsWith('/chat/completions'));
      expect(chats.map((entry) => Boolean(entry.body?.response_format))).toEqual(reply === 'follows' ? [true] : [true, false]);
      expect(chats[0]?.body?.response_format).toMatchObject({ type: 'json_schema', json_schema: { name: 'picture', schema: format.schema } });
      seen.length = 0;
      await app.generation.workspaceText(request);
      expect(seen.find((entry) => entry.url.endsWith('/chat/completions'))?.body?.response_format).toBeUndefined();
    }
  });

  test('a reply that never fits ends as generation_empty, not a crash', async () => {
    const { fetcher } = fakeServer({
      '/v1/chat/completions': (body) => (body?.response_format ? json({}, 400) : completion('I cannot do that.', body)),
    });
    const app = openTestApp(fetcher);
    await expect(localGenerator(ollama, app.store, fetcher).generate(generateInput())).rejects.toMatchObject({ code: 'generation_empty' });
  });

  test('an unknown model and an unreachable server are reported plainly', async () => {
    const missing = fakeServer({ '/v1/chat/completions': () => json({ error: 'model not found' }, 404) });
    const app = openTestApp(missing.fetcher);
    await expect(localGenerator(ollama, app.store, missing.fetcher).generate(generateInput())).rejects.toMatchObject({ code: 'provider_model_not_found' });
    const refused: Fetch = async () => {
      throw new TypeError('connect ECONNREFUSED');
    };
    await expect(localGenerator(lmstudio, app.store, refused).generate(generateInput())).rejects.toMatchObject({ code: 'local_unreachable' });
  });

  test('a model name cannot carry a path or odd characters', async () => {
    const { fetcher, seen } = fakeServer({});
    const app = openTestApp(fetcher);
    for (const model of ['../etc', 'a b', '', 'x'.repeat(300), 'a\nb']) {
      await expect(localGenerator(ollama, app.store, fetcher).generate(generateInput(model))).rejects.toMatchObject({ code: 'invalid_model' });
    }
    expect(seen).toHaveLength(0);
  });
});

describe('reading JSON from a text reply', () => {
  const schema = outputSchema(fields);

  test('finds JSON in plain text, in a fence, or wrapped in prose', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('Here:\n```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(extractJson('The list is [1,2,3] as asked')).toEqual([1, 2, 3]);
    expect(extractJson('no json here')).toBeUndefined();
  });

  test('accepts a bare array of records and names what is wrong otherwise', () => {
    const fine = checkReply('[{"title":"A","body":"b"}]', schema);
    expect(fine).toEqual({ ok: true, value: { records: [{ title: 'A', body: 'b' }] } });
    const wrong = checkReply('{"records":[{"body":"x"}]}', schema);
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.problem).toContain('records.0');
    expect(checkReply('nothing', schema)).toEqual({ ok: false, problem: 'The reply was not valid JSON.' });
  });

  test('finds the records a small model wrapped in a copy of the format', () => {
    // As qwen3:0.6b replied when it was shown a JSON schema.
    const wrapped = '{"$schema":"x","type":"object","properties":{"records":[{"title":"A","body":"b"}]}}';
    expect(checkReply(wrapped, schema)).toEqual({ ok: true, value: { records: [{ title: 'A', body: 'b' }] } });
  });

  test('the plain-JSON request shows an example, not a schema', () => {
    const format = exampleFormat([...fields, { key: 'year', label: 'Year', type: 'number' as const }, { key: 'kind', label: 'Kind', type: 'choice' as const, options: ['a', 'b'] }]);
    expect(format).toContain('{ "records": [ { "title": "<Title>", "body": "<Body>", "year": <number: Year>, "kind": "<one of: a | b>" }, ... ] }');
    expect(format).not.toContain('$schema');
  });
});
