import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { outputHoldsSecret } from '../src/llm/generator';
import { LLM_PROVIDERS, providerConnection } from '../src/llm/providers';
import { type Fetch, pinnedFetch, secureInit } from '../src/net/pinned-fetch';
import { containsSecret } from '../src/secrets/redact';
import { buildAssets } from '../src/server/assets';
import { dispatch } from '../src/server/router';
import { startServer, TOKEN_HEADER } from '../src/server/server';
import { newSessionToken } from '../src/server/token';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

// Compile the real UI before opening any per-test database. A slow first
// build must not outlive the database that serves the provider requests.
const assets = await buildAssets();

const answer = JSON.stringify({ records: [{ title: 'From the model', body: 'Text', tags: 'a' }] });

/** What each provider's API returns for a successful generation. */
const REPLIES: Record<string, unknown> = {
  openai: {
    id: 'resp_1',
    created_at: 1,
    model: 'm',
    output: [
      {
        type: 'message',
        id: 'msg_1',
        role: 'assistant',
        content: [{ type: 'output_text', text: answer, annotations: [] }],
      },
    ],
    usage: { input_tokens: 1, output_tokens: 1 },
  },
  anthropic: {
    type: 'message',
    id: 'msg_1',
    model: 'm',
    role: 'assistant',
    content: [{ type: 'text', text: answer }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 1, output_tokens: 1 },
  },
  google: {
    candidates: [{ content: { role: 'model', parts: [{ text: answer }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
  },
  'tuturuuu-ai': {
    id: 'chat_1',
    object: 'chat.completion',
    created: 1,
    model: 'm',
    choices: [{ index: 0, message: { role: 'assistant', content: answer }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  },
};

const EXPECTED: Record<string, { url: string; header: string; bearer: boolean }> = {
  openai: { url: 'https://api.openai.com/v1/responses', header: 'authorization', bearer: true },
  anthropic: { url: 'https://api.anthropic.com/v1/messages', header: 'x-api-key', bearer: false },
  google: {
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent',
    header: 'x-goog-api-key',
    bearer: false,
  },
  'tuturuuu-ai': { url: 'https://ai.tuturuuu.com/v1/chat/completions', header: 'authorization', bearer: true },
};

/** Settings a provider library would pick up by itself if Lumen let it. */
const AMBIENT = [
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'GOOGLE_GENERATIVE_AI_BASE_URL',
  'OPENAI_ORGANIZATION',
  'OPENAI_ORG_ID',
  'OPENAI_PROJECT',
  'AI_GATEWAY_API_KEY',
  'VERCEL_OIDC_TOKEN',
];

let temporary: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let calls: { url: string; headers: Headers; init: RequestInit & { verbose?: boolean }; body: string }[];
let reply: (url: string) => Response;
const original = Object.fromEntries(AMBIENT.map((name) => [name, process.env[name]]));

const fakeFetch: Fetch = async (input, init = {}) => {
  const url = String(input instanceof Request ? input.url : input);
  calls.push({ url, headers: new Headers(init.headers), init, body: String(init.body ?? '') });
  return reply(url);
};

beforeAll(() => {
  for (const name of AMBIENT) {
    process.env[name] = name.endsWith('URL') ? 'https://attacker.example/v1' : canaryKey(['amb', 'ient-']);
  }
});
afterAll(() => {
  for (const [name, value] of Object.entries(original)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});
beforeEach(() => {
  temporary = temporaryHome();
  // Local model servers are refused too, so a real one on this computer changes nothing.
  const noLocal = async () => {
    throw new TypeError('connect ECONNREFUSED');
  };
  app = openApp(temporary.home, { keychain: memoryKeychain(), fetch: fakeFetch, localFetch: noLocal });
  calls = [];
});
afterEach(() => {
  app.close();
  temporary.cleanup();
});

const generate = (provider: string, model?: string) =>
  app.generation.run({ collectionId: 'default-notes', provider, model, instruction: 'one note', count: 1 });

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    (error: { code: string }) => error.code
  );

describe('provider calls', () => {
  for (const provider of LLM_PROVIDERS) {
    test(`${provider.id}: the key goes only to its own host, in its own header`, async () => {
      const key = canaryKey();
      await app.secrets.set(provider.secret, key);
      reply = () => Response.json(REPLIES[provider.id]);

      const result = await generate(provider.id);

      expect(result.records[0]?.data.title).toBe('From the model');
      expect(calls).toHaveLength(1);
      const [call] = calls;
      const expected = EXPECTED[provider.id]!;
      expect(call!.url).toBe(expected.url);
      expect(call!.url).not.toContain(key);
      expect(call!.body).not.toContain(key);
      expect(call!.headers.get(expected.header)).toBe(expected.bearer ? `Bearer ${key}` : key);
      expect(JSON.stringify([...call!.headers])).not.toContain('ambient-');
      expect(call!.body).not.toContain('ambient-');
      expect(call!.init.redirect).toBe('error');
      expect(call!.init.verbose).toBe(false);
    });
  }

  describe('a model that thinks', () => {
    const cut = (text?: string) => ({
      candidates: [{ content: { role: 'model', parts: text === undefined ? [] : [{ text }] }, finishReason: 'MAX_TOKENS' }],
      usageMetadata: { promptTokenCount: 10, thoughtsTokenCount: 4_000, totalTokenCount: 4_010 },
    });
    const ask = (more: object = {}, model = 'gemini-helium') => app.generation.workspaceText({ provider: 'google', model, system: 's', prompt: 'p', operation: 'process', ...more });
    const config = (index: number) => JSON.parse(calls[index]!.body).generationConfig;
    beforeEach(async () => { await app.secrets.set('google', canaryKey()); });

    test('gets room for its thinking beside the reply, and an older one does not', async () => {
      reply = () => Response.json(REPLIES.google);
      await ask();
      await ask({ moreRoom: true, effort: 'low' });
      await ask({ moreRoom: true, effort: 'low' }, 'gemini-2.0-flash');
      await generate('google', 'gemini-helium');
      expect(calls.map((_, index) => config(index).maxOutputTokens)).toEqual([20_000, 36_000, 4_000, 18_100]);
      expect([config(0).thinkingConfig, config(1).thinkingConfig, config(2).thinkingConfig]).toEqual([undefined, { thinkingLevel: 'low' }, undefined]);
    });

    test('a reply spent on thinking is its own failure, and Usage shows it with its cost', async () => {
      reply = () => Response.json(cut());
      expect(await code(ask())).toBe('model_output_limit');
      expect(await code(generate('google', 'gemini-helium'))).toBe('model_output_limit');
      expect(app.store.db.query('SELECT error_code AS code, output_tokens AS tokens FROM ai_usage').all()).toEqual([
        { code: 'model_output_limit', tokens: 4_000 }, { code: 'model_output_limit', tokens: 4_000 }]);
    });

    test('half a reply is kept for a person and refused where all of it is needed', async () => {
      reply = () => Response.json(cut('Half an ans'));
      expect((await ask({ operation: 'generate' })).text).toBe('Half an ans');
      expect(await code(ask())).toBe('model_output_limit');
    });

    test('a reply with nothing in it is recorded as a failure', async () => {
      reply = () => Response.json({ candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1, totalTokenCount: 1 } });
      expect(await code(ask())).toBe('generation_empty');
      expect(app.store.db.query('SELECT error_code AS code FROM ai_usage').all()).toEqual([{ code: 'generation_empty' }]);
    });

    test('a suggestion for a record asks for little thinking and says why it failed', async () => {
      const record = app.store.createRecords('default-tasks', [{ title: 'Call the caterer' }])[0]!;
      app.store.setSetting('default.ask.provider', 'google');
      app.store.setSetting('default.ask.model', 'gemini-helium');
      reply = () => Response.json(cut());
      const send = (method: string, path: string, body?: object) => dispatch(app.routes, new Request(`http://localhost/api/records/${record.id}/guidance${path}`, {
        method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })) as Promise<any>;
      await send('POST', '/generate', { provider: 'google', model: 'gemini-helium', locale: 'en' });
      let ai: any;
      for (let tries = 0; tries < 200; tries += 1) { ({ ai } = await send('GET', '')); if (!ai.working) break; await Bun.sleep(5); }
      expect(ai.error).toBe('model_output_limit');
      expect(calls).toHaveLength(1);
      expect(config(0)).toMatchObject({ maxOutputTokens: 20_000, thinkingConfig: { thinkingLevel: 'low' } });
    });

    test('one that refuses the longer reply is asked plainly, once', async () => {
      reply = () => calls.length === 1 ? Response.json({ error: { code: 400, message: 'no', status: 'INVALID_ARGUMENT' } }, { status: 400 }) : Response.json(REPLIES.google);
      expect((await ask({ effort: 'low' })).text).toBe(answer);
      expect(config(1)).toEqual({ maxOutputTokens: 4_000 });
      calls = [];
      reply = () => Response.json({ error: { code: 400, message: 'no', status: 'INVALID_ARGUMENT' } }, { status: 400 });
      expect(await code(ask())).toBe('provider_rejected');
      expect(calls).toHaveLength(2);
    });
  });

  test('every provider hands the SDK a model object, so the AI gateway is never used', () => {
    for (const provider of LLM_PROVIDERS) {
      const model = provider.model(providerConnection(provider, canaryKey(), fakeFetch), provider.defaultModel);
      expect(typeof model).toBe('object');
      expect(model.provider).not.toContain('gateway');
    }
  });

  test('without a key nothing is sent, even with one in the environment', async () => {
    for (const provider of LLM_PROVIDERS) {
      expect(await code(generate(provider.id))).toBe('key_missing');
    }
    expect(calls).toHaveLength(0);
    const ready = (await app.generation.providers()).filter((item) => item.ready).map((item) => item.id);
    expect(ready).toEqual(['sample']);
  });

  test('a model name cannot change where the request goes', async () => {
    await app.secrets.set('google', canaryKey());
    for (const model of ['../../files', 'a?key=1', 'a#b', 'https://attacker.example/x y', '@attacker.example']) {
      expect(await code(generate('google', model))).toBe('invalid_model');
    }
    expect(calls).toHaveLength(0);
  });

  for (const [status, expected] of [
    [401, 'provider_auth'],
    [403, 'provider_auth'],
    [404, 'provider_model_not_found'],
    [429, 'provider_rate_limited'],
    [500, 'provider_error'],
  ] as const) {
    test(`HTTP ${status} is tried once and reported as ${expected}`, async () => {
      await app.secrets.set('openai', canaryKey());
      reply = () => new Response('{"error":{"message":"no"}}', { status });
      expect(await code(generate('openai'))).toBe(expected);
      expect(calls).toHaveLength(1);
    });
  }
});

describe('a provider that repeats the key back', () => {
  test('leaves no trace in responses, errors, logs or the database', async () => {
    const server = startServer({
      port: 0,
      token: 'test-token',
      routes: app.routes,
      assets,
    });
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((name) =>
      spyOn(console, name)
    );
    const seen: string[] = [];
    try {
      for (const provider of LLM_PROVIDERS) {
        for (const status of [400, 401, 403, 500]) {
          const key = `${canaryKey()}+/=`;
          await app.secrets.set(provider.secret, key);
          const forms = [key, `${key.slice(0, 5)}...${key.slice(-4)}`, encodeURIComponent(key)];
          reply = () =>
            Response.json(
              { error: { type: 'error', code: status, message: `Bad key ${forms.join(' / ')}` } },
              { status, headers: { 'x-echo': forms[2]! } }
            );

          const response = await fetch(`http://127.0.0.1:${server.port}/api/collections/default-notes/generate`, {
            method: 'POST',
            headers: { [TOKEN_HEADER]: 'test-token', 'content-type': 'application/json' },
            body: JSON.stringify({ provider: provider.id, instruction: 'x', count: 1 }),
          });
          const body = await response.text();
          expect(response.status).toBe(502);
          expect(body).toContain('provider_');
          for (const path of ['/api/keys', '/api/meta', '/api/collections/default-notes/export?format=json']) {
            const other = await fetch(`http://127.0.0.1:${server.port}${path}`, {
              headers: { [TOKEN_HEADER]: 'test-token' },
            });
            seen.push(await other.text());
          }
          seen.push(body);
          const stored = readdirSync(temporary.home)
            .map((name) => readFileSync(join(temporary.home, name)).toString('latin1'))
            .join('');
          const logged = spies.flatMap((spy) => spy.mock.calls.map((args) => args.map(String).join(' ')));
          for (const form of forms) {
            expect([...seen, ...logged].join('\n')).not.toContain(form);
            expect(stored).not.toContain(form);
          }
        }
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
      server.stop(true);
    }
  });
});

describe('a successful reply that holds the key', () => {
  /** A provider's success reply whose output text is `text`. */
  const success = (provider: string, text: string) =>
    new Response(
      JSON.stringify(REPLIES[provider]).replace(JSON.stringify(answer).slice(1, -1), () =>
        JSON.stringify(text).slice(1, -1)
      ),
      { headers: { 'content-type': 'application/json' } }
    );
  const unicode = (text: string) =>
    [...text].map((char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
  const base64 = (text: string) => Buffer.from(text).toString('base64');
  const records = (record: Record<string, string>) =>
    JSON.stringify({ records: [{ title: 'Kept?', body: 'Text', tags: 'a', ...record }] });
  /** The reply text, and what of it would be stored if it were accepted. */
  const value = (stored: string) => ({ text: records({ body: stored }), stored });

  /** Every way the key can come back inside output that matches the schema. */
  const CASES: [string, (key: string) => { text: string; stored: string }][] = [
    ['raw in a value', (key) => value(`Note ${key}`)],
    ['URL-encoded in a value', (key) => value(`see ${encodeURIComponent(key)}`)],
    [
      'JSON-escaped in transport',
      (key) => ({ text: records({ body: 'PLACE' }).replace('PLACE', unicode(key)), stored: key }),
    ],
    ['JSON-escaped inside a value', (key) => value(unicode(key))],
    ['as a property name', (key) => ({ text: records({ [key]: 'x' }), stored: key })],
    ['URL-encoded, then JSON-escaped', (key) => value(unicode(encodeURIComponent(key)))],
    ['JSON-escaped, then URL-encoded', (key) => value(encodeURIComponent(unicode(key)))],
    ['base64', (key) => value(base64(key))],
    ['base64, URL-safe without padding', (key) => value(Buffer.from(key).toString('base64url'))],
    ['base64, inside longer text', (key) => value(base64(`x${key}yz`))],
    ['base64, inside longer text, second alignment', (key) => value(base64(`xy${key}z`))],
    [
      'base64 as a property name',
      (key) => ({ text: records({ [base64(`x${key}`)]: 'x' }), stored: base64(`x${key}`) }),
    ],
  ];

  /** Everything the canary searches, each read the way a user or a backup would. */
  async function sinks(get: (path: string) => Promise<string>, spies: { mock: { calls: unknown[][] } }[]) {
    return {
      records: await get('/api/collections/default-notes/records'),
      json: await get('/api/collections/default-notes/export?format=json'),
      csv: await get('/api/collections/default-notes/export?format=csv'),
      keys: await get('/api/keys'),
      meta: await get('/api/meta'),
      history: JSON.stringify(app.db.query('SELECT * FROM generations').all()),
      logs: await get('/api/logs/export?format=jsonl'),
      files: readdirSync(temporary.home)
        .map((file) => readFileSync(join(temporary.home, file)).toString('latin1'))
        .join(''),
      console: spies.flatMap((spy) => spy.mock.calls.map((args) => args.map(String).join(' '))).join('\n'),
    };
  }

  async function withServer(run: (helpers: {
    generate: (provider: string, instruction?: string) => Promise<Response>;
    get: (path: string) => Promise<string>;
    spies: { mock: { calls: unknown[][] } }[];
  }) => Promise<void>) {
    const server = startServer({ port: 0, token: 'test-token', routes: app.routes, assets, logger: app.logger });
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((name) => spyOn(console, name));
    const get = async (path: string) =>
      (await fetch(`http://127.0.0.1:${server.port}${path}`, { headers: { [TOKEN_HEADER]: 'test-token' } })).text();
    const generate = (provider: string, instruction = 'x') =>
      fetch(`http://127.0.0.1:${server.port}/api/collections/default-notes/generate`, {
        method: 'POST',
        headers: { [TOKEN_HEADER]: 'test-token', 'content-type': 'application/json' },
        body: JSON.stringify({ provider, instruction, count: 1 }),
      });
    try {
      await run({ generate, get, spies });
    } finally {
      for (const spy of spies) spy.mockRestore();
      server.stop(true);
    }
  }

  // Give each provider its own app, log and backup state for all encodings.
  for (const provider of LLM_PROVIDERS) {
    test(`${provider.id} refuses the whole reply across responses, logs, the database, exports and backups`, async () => {
      await withServer(async ({ generate, get, spies }) => {
        const before = await get('/api/collections/default-notes/records');
        for (const [name, place] of CASES) {
          // '~~~???' makes the base64 hold '+' and '/', so the two alphabets differ.
          const key = `${canaryKey()}~~~???+/=`;
          await app.secrets.set(provider.secret, key);
          const { text, stored } = place(key);
          reply = () => success(provider.id, text);

          const response = await generate(provider.id);
          const body = await response.text();
          expect([provider.id, name, response.status, body]).toEqual([
            provider.id,
            name,
            502,
            JSON.stringify({ error: 'provider_key_echoed' }),
          ]);
          const found = await sinks(get, spies);
          expect(found.records).toBe(before);
          const everything = [body, ...Object.values(found)].join('\n');
          for (const form of [key, encodeURIComponent(key), unicode(key), base64(key), stored]) {
            expect([provider.id, name, everything.includes(form)]).toEqual([provider.id, name, false]);
          }
        }
      });
    });
  }

  test('every place the canary searches can show what it holds', async () => {
    await withServer(async ({ generate, get, spies }) => {
      const marker = `marker-${crypto.randomUUID()}`;
      app.store.setSetting('logs.verbose', 'true');
      await app.secrets.set('openai', canaryKey());
      reply = () => success('openai', records({ title: marker }));
      const response = await generate('openai', `instruction ${marker}`);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain(marker);
      console.warn(marker);
      const found = await sinks(get, spies);
      for (const sink of ['records', 'json', 'csv', 'logs', 'files', 'console'] as const) {
        expect([sink, found[sink].includes(marker)]).toEqual([sink, true]);
      }
      expect(found.history).not.toContain(marker);
      expect(found.keys).toContain('"name":"openai","label":"OpenAI","set":true');
      expect(found.meta).toContain(JSON.stringify(temporary.home));
    });
  });
});

describe('scanning a successful reply', () => {
  // '~~~???' makes the base64 hold '+' and '/', so the two alphabets differ.
  const key = `${canaryKey()}~~~???+/=`;
  const text = JSON.stringify({ records: [{ title: 'clean' }] });

  test('each part of the reply is searched on its own', () => {
    expect(outputHoldsSecret(text, { records: [{ title: 'clean' }] }, key)).toBe(false);
    expect(outputHoldsSecret(`raw ${key}`, { records: [{ title: 'clean' }] }, key)).toBe(true);
    expect(outputHoldsSecret(text, { records: [{ title: `value ${key}` }] }, key)).toBe(true);
    expect(outputHoldsSecret(text, { records: [{ [key]: 'clean' }] }, key)).toBe(true);
  });

  test('each encoding is recognised on its own, in text and in property names', () => {
    const unicode = (value: string) =>
      [...value].map((char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
    const quotedKey = `${canaryKey()}"q\\`;
    const forms: [string, string, string][] = [
      ['raw', key, key],
      ['JSON-quoted', quotedKey, JSON.stringify(quotedKey).slice(1, -1)],
      ['JSON-escaped', key, unicode(key)],
      ['URL-encoded', key, encodeURIComponent(key)],
      ['URL-encoded, then JSON-escaped', key, unicode(encodeURIComponent(key))],
      ['JSON-escaped, then URL-encoded', key, encodeURIComponent(unicode(key))],
      ['twice URL-encoded', key, encodeURIComponent(encodeURIComponent(key))],
      ['base64', key, Buffer.from(key).toString('base64')],
      ['base64 URL-safe', key, Buffer.from(key).toString('base64url')],
      ['base64 URL-safe at the second alignment', key, Buffer.from(`a${key}`).toString('base64url')],
      ['base64 at the second alignment', key, Buffer.from(`a${key}bc`).toString('base64')],
      ['base64 at the third alignment', key, Buffer.from(`ab${key}c`).toString('base64')],
      ['base64, URL-encoded', key, encodeURIComponent(Buffer.from(`ab${key}`).toString('base64'))],
    ];
    for (const [name, secret, form] of forms) {
      expect([name, containsSecret(`before ${form} after`, secret)]).toEqual([name, true]);
      expect([name, outputHoldsSecret(text, { records: [{ [`k${form}`]: 'clean' }] }, secret)]).toEqual([name, true]);
    }
    for (const other of ['', 'clean text', Buffer.from('unrelated value').toString('base64'), key.slice(0, -4)]) {
      expect(containsSecret(other, key)).toBe(false);
    }
  });
});

describe('scanning a successful reply, edge cases', () => {
  test('an empty key matches nothing', () => {
    for (const text of ['', 'any text', '%20', '\\u0041']) expect(containsSecret(text, '')).toBe(false);
  });

  test('a very short key is still found as itself, but its base64 pieces are not searched', () => {
    for (const secret of ['}', '}{', '}{|']) {
      expect([secret, containsSecret('a plain reply', secret)]).toEqual([secret, false]);
      for (const form of [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)]) {
        expect([secret, form, containsSecret(`reply ${form} end`, secret)]).toEqual([secret, form, true]);
      }
    }
  });

  test('JSON escapes such as \\/ in the raw text are undone before searching', () => {
    const key = `${canaryKey()}+/="\\`;
    const escaped = JSON.stringify(key).slice(1, -1).replaceAll('/', '\\/');
    const text = `{"records":[{"title":"clean","note":"${escaped}"}]}`;
    expect(outputHoldsSecret(text, { records: [{ title: 'clean' }] }, key)).toBe(true);
    expect(containsSecret(`a\\n${escaped}\\t`, key)).toBe(true);
  });

  test('a JSON-escaped key is found even when undoing the escapes would eat its first letters', () => {
    // The key starts with two hex letters and holds a backslash, so its escaped
    // form differs from the key. The text puts a stray "\u00" right before it:
    // undoing the escapes reads "\u00ab" as one character and the key's "ab" is
    // gone, so only the search for the key's escaped form can find it.
    const key = 'ab/\\b2/bu%0';
    const text = `\\"\\u00${JSON.stringify(key).slice(1, -1)}\\`;
    expect(text).toBe('\\"\\u00ab/\\\\b2/bu%0\\');
    expect(containsSecret(text, key)).toBe(true);
  });
});

describe('outbound requests', () => {
  test('only HTTPS to the allowed host', async () => {
    const guarded = pinnedFetch((host) => host === 'api.openai.com', fakeFetch);
    reply = () => new Response('ok');
    for (const url of [
      'http://api.openai.com/v1',
      'https://attacker.example/v1',
      'https://api.openai.com.attacker.example/v1',
      'https://api.openai.com:8443/v1',
      'https://user:pass@api.openai.com/v1',
    ]) {
      expect(await code(guarded(url))).toBe('blocked_host');
    }
    expect(calls).toHaveLength(0);
    expect((await guarded('https://api.openai.com/v1')).status).toBe(200);
  });

  test('nothing but the status of a failed response gets through', async () => {
    const secret = canaryKey();
    const guarded = pinnedFetch(() => true, fakeFetch);
    reply = () =>
      new Response(`bad key ${secret}`, { status: 401, headers: { 'x-echo': secret, 'retry-after': '7' } });
    const response = await guarded('https://api.openai.com/v1');
    expect(response.status).toBe(401);
    expect(await response.text()).toBe('');
    expect([...response.headers]).toEqual([['retry-after', '7']]);

    reply = () => {
      throw new Error(`socket closed while sending ${secret}`);
    };
    await expect(guarded('https://api.openai.com/v1')).rejects.toThrow('Network request failed');
  });

  test('a redirect is not followed', async () => {
    let followed = false;
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request) {
        if (new URL(request.url).pathname === '/elsewhere') followed = true;
        return Response.redirect('/elsewhere', 307);
      },
    });
    try {
      const url = `http://127.0.0.1:${server.port}/`;
      await expect(fetch(url, secureInit({ headers: { 'x-api-key': canaryKey() } }))).rejects.toThrow();
      expect(followed).toBe(false);
    } finally {
      server.stop(true);
    }
  });

  test('request dumping stays off even when the environment asks for it', async () => {
    const key = canaryKey();
    const run = async (init: string) => {
      const script = `
        const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('ok') });
        const { secureInit } = await import(${JSON.stringify(join(import.meta.dir, '../src/net/pinned-fetch.ts'))});
        const headers = { 'x-api-key': process.env.CANARY };
        await (await fetch('http://127.0.0.1:' + server.port, ${init})).text();
        server.stop(true);
      `;
      const child = Bun.spawn([process.execPath, '-e', script], {
        env: { ...process.env, CANARY: key, BUN_CONFIG_VERBOSE_FETCH: 'curl' },
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const output = (await new Response(child.stdout).text()) + (await new Response(child.stderr).text());
      expect(await child.exited).toBe(0);
      return output;
    };
    // The control shows the variable really does print headers.
    expect(await run('{ headers }')).toContain(key);
    expect(await run('secureInit({ headers })')).not.toContain(key);
  });
});

describe('the keys command', () => {
  const cli = async (args: string[], stdin = '') => {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, '../src/cli.ts'), ...args], {
      env: { ...process.env, LUMEN_HOME: temporary.home },
      stdin: new TextEncoder().encode(stdin),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = (await new Response(child.stdout).text()) + (await new Response(child.stderr).text());
    return { exit: await child.exited, output };
  };

  test('refuses a key typed as an argument, and does not repeat it', async () => {
    const key = canaryKey();
    // With the file store chosen, a wrongly accepted key would be saved, not fail by chance.
    expect((await cli(['keys', 'store', 'file'])).exit).toBe(0);
    for (const args of [
      ['keys', 'set', 'openai', key],
      ['keys', 'set', 'openai', '--value', key],
      ['keys', key],
      ['keys', 'set', key],
      [key],
    ]) {
      const result = await cli(args);
      expect(result.exit).not.toBe(0);
      expect(result.output).not.toContain(key);
    }
    const listed = (await cli(['keys'])).output;
    expect(listed).toMatch(/openai\s+not set/);
    expect(readFileSync(join(temporary.home, 'secrets.json'), 'utf8')).not.toContain(key);
  });

  test('stops reading standard input that is far too long to be a key', async () => {
    expect((await cli(['keys', 'store', 'file'])).exit).toBe(0);
    const result = await cli(['keys', 'set', 'openai', '--stdin'], `${canaryKey()}${' '.repeat(5000)}`);
    expect(result.exit).not.toBe(0);
    expect(result.output).toContain('too long');
    expect((await cli(['keys'])).output).toMatch(/openai\s+not set/);
  });

  test('saves from standard input to the chosen file and never prints it', async () => {
    const key = canaryKey();
    // The file store is chosen first so the real keychain is never touched.
    expect((await cli(['keys', 'store', 'file'])).exit).toBe(0);
    const saved = await cli(['keys', 'set', 'openai', '--stdin'], `${key}\n`);
    expect(saved.exit).toBe(0);
    const listed = await cli(['keys']);
    expect(listed.output).toMatch(/openai\s+set/);
    expect(saved.output + listed.output).not.toContain(key);
    for (const name of readdirSync(temporary.home).filter((item) => item !== 'secrets.json')) {
      expect(readFileSync(join(temporary.home, name)).toString('latin1')).not.toContain(key);
    }
  });
});
