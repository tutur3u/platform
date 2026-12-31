// Jobs that send to a cloud model outside Chat: Generate, raw data, plans, learning, the MCP server and adding many
// entries at once. The keychain is a stand-in that counts reads; keys are invented and nothing leaves this process.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { type AppOptions, openApp } from '../src/app';
import { type ChatDetail, type ChatThread, observedChat } from '../src/chat/types';
import { LumenError } from '../src/errors';
import { bindProject, parseAccess } from '../src/mcp/project';
import { toolset } from '../src/mcp/tools';
import { type Keychain, SecretStore } from '../src/secrets/store';
import { dispatch } from '../src/server/router';
import { addEntries } from '../src/ui/lib/add-entries';
import { fakeStudio, MODEL } from './fake-lm-studio';
import { canaryKey, temporaryHome } from './helpers';

const TARGET = { provider: 'openai', model: 'gpt-test' };
let temporary: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let entries: Map<string, string>;
let reads: string[];
let sent: string[];
let mode: 'allow' | 'deny' | 'wait' | 'locked';
let gate: Promise<void>;
let open: () => void;
let studio: ReturnType<typeof fakeStudio>;
/** Runs while the local server is asked about its models. */
let loading: (() => Promise<unknown>) | undefined;

const keychain: Keychain = {
  get: async ({ name }) => {
    reads.push(name);
    if (mode === 'wait') await gate;
    if (mode === 'locked') throw new Error('locked');
    if (mode === 'deny') throw Object.assign(new Error('refused'), { code: 'ERR_SECRETS_USER_CANCELED' });
    return entries.get(name) ?? null;
  },
  set: async ({ name, value }) => void entries.set(name, value),
  delete: async ({ name }) => entries.delete(name),
};
const provider = async (input: Request | string | URL, init?: RequestInit) => {
  sent.push(await new Request(input, init).text());
  return Response.json({
    id: 'r', created_at: 1, model: 'm',
    output: [{ type: 'message', id: 'a', role: 'assistant', content: [{ type: 'output_text', text: '{"fields":{"title":"Harbour"}}', annotations: [] }] }],
    usage: { input_tokens: 5, output_tokens: 5 },
  });
};
const options = (): AppOptions => ({
  keychain, logsPath: ':memory:', fetch: provider as AppOptions['fetch'],
  localFetch: (async (input: Request | string | URL, init?: RequestInit) => {
    if (String(input instanceof Request ? input.url : input).endsWith('/api/v1/models')) await loading?.();
    return studio.fetcher(input, init);
  }) as AppOptions['localFetch'],
});
const hold = () => { mode = 'wait'; gate = new Promise((resolve) => { open = () => { mode = 'allow'; resolve(); }; }); };
const set = (values: Record<string, string>) => { for (const [key, value] of Object.entries(values)) app.store.setSetting(key, value); };
const restart = () => { app.close(); app = openApp(temporary.home, options()); reads.length = 0; sent.length = 0; };

beforeEach(async () => {
  temporary = temporaryHome();
  entries = new Map();
  reads = [];
  sent = [];
  mode = 'allow';
  open = () => {};
  studio = fakeStudio({ loaded: 8_192 });
  loading = undefined;
  // A folder with a key but without a database counts as one that lost it, so the database comes first.
  openApp(temporary.home, options()).close();
  await new SecretStore(temporary.home, keychain).set('openai', canaryKey());
  app = openApp(temporary.home, options());
  set({ 'default.ask.provider': 'openai', 'default.ask.model': 'gpt-test', 'default.generate.provider': 'openai', 'default.generate.model': 'gpt-test' });
});
afterEach(() => { open(); app.close(); temporary.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const code = (work: Promise<unknown>) => work.then(() => 'sent', (error) => (error instanceof LumenError ? error.code : String(error)));
const until = async (check: () => boolean) => { for (let i = 0; i < 300 && !check(); i += 1) await Bun.sleep(10); expect(check()).toBe(true); };
const usage = () => app.db.query('SELECT error_code FROM ai_usage').all();
const other = () => new SecretStore(temporary.home, keychain);

/** A chat with one answer, which plans and learning start from. */
async function answered() {
  app.store.createRecords('default-notes', [{ title: 'Harbour', body: 'Opens in May' }]);
  const { id } = await call<ChatThread>('POST', '/api/chat', { scope: { kind: 'all' } });
  const observed = observedChat(await call<ChatDetail>('GET', `/api/chat/${id}`));
  await (await call<Response>('POST', `/api/chat/${id}/send`, { question: 'When does the harbour open?', ...TARGET, observed })).text();
  const turn = (await call<ChatDetail>('GET', `/api/chat/${id}`)).turns.at(-1)!;
  return { path: `${id}/turns/${turn.id}`, turn };
}
const raw = (body: object) => call<{ processingError?: string }>('POST', '/api/data/raw', { collectionId: 'default-notes', source: 'text', value: 'private text', prepare: true, ...TARGET, ...body });

/** What gets the job ready, and then the job, which says how it ended. */
const JOBS: [name: string, task: 'ask' | 'generate', ready: () => Promise<() => Promise<string>>][] = [
  ['Generate', 'generate', async () => () => code(call('POST', '/api/collections/default-notes/generate', { ...TARGET, instruction: 'x', count: 1 }))],
  ['Generate with a preview', 'generate', async () => async () => {
    const response = await call<Response>('POST', '/api/collections/default-notes/generate/stream', { ...TARGET, instruction: 'x', count: 1 });
    return (JSON.parse((await response.text()).trim().split('\n').at(-1)!) as { code?: string }).code ?? 'sent';
  }],
  ['fields from raw data', 'generate', async () => async () => (await raw({})).processingError ?? 'sent'],
  ['fields from raw data, again', 'generate', async () => {
    const { input } = await raw({ prepare: false }) as unknown as { input: { id: string } };
    return () => code(call('POST', `/api/data/raw/${input.id}/process`, TARGET));
  }],
  ['invented raw data', 'generate', async () => () => code(raw({ source: 'synthetic', value: 'An email' }))],
  ['learning', 'ask', async () => {
    const { path } = await answered();
    await call('PUT', '/api/learning/settings', { mode: 'review', model: true });
    return () => code(call('POST', `/api/learning/threads/${path}/extract`, TARGET));
  }],
  ['a plan', 'ask', async () => {
    const { path, turn } = await answered();
    return async () => (await call<{ error?: string }>('POST', `/api/plans/${path}/generate`,
      { ...TARGET, source: 'question', previous: null, locale: 'en', scope: { kind: 'all' }, turnRevision: turn.createdAt })).error ?? 'sent';
  }],
];

describe.each(JOBS)('%s', (name, task, ready) => {
  // An object, because an async function would wait for a promise it returns.
  const begin = async () => {
    const run = await ready();
    restart();
    app.db.run('DELETE FROM ai_usage');
    hold();
    const outcome = run();
    await until(() => reads.length > 0);
    return { outcome };
  };

  test.each([
    ['None', { provider: 'off' }, task === 'ask' ? 'suggest_no_model' : 'generate_no_model'],
    ['another model', { model: 'gpt-other' }, 'suggest_model_changed'],
  ] as const)('%s saved while the key read waits: nothing is sent or counted', async (_name, change, expected) => {
    const { outcome } = await begin();
    set(Object.fromEntries(Object.entries(change).map(([key, value]) => [`default.${task}.${key}`, value])));
    open();
    expect(await outcome).toBe(expected);
    expect(sent).toEqual([]);
    expect(usage()).toEqual([]);
  });

  test('a record deleted for good while the key read waits stops the jobs that read records', async () => {
    const { outcome } = await begin();
    const [gone] = app.store.createRecords('default-notes', [{ title: 'Gone' }]);
    const { token } = await call<{ token: string }>('GET', `/api/records/${gone!.id}/erase`);
    await call('POST', `/api/records/${gone!.id}/erase`, { token, confirm: true });
    open();
    const result = await outcome;
    if (/^Generate|^invented/.test(name)) return expect(sent.length).toBeGreaterThan(0);
    expect(result).toBe('record_erased');
    expect(sent).toEqual([]);
    expect(usage()).toEqual([]);
  });

  test('a change of the setting it does not use changes nothing', async () => {
    const { outcome } = await begin();
    set({ [`default.${task === 'ask' ? 'generate' : 'ask'}.provider`]: 'off' });
    open();
    await outcome;
    expect(sent.length).toBeGreaterThan(0);
  });
});

test('a model picked for one job goes on when the setting moves, and stops when it is turned off', async () => {
  for (const [change, expected] of [[{ 'default.generate.model': 'gpt-other' }, 1], [{ 'default.generate.provider': 'off' }, 0]] as const) {
    restart();
    set({ 'default.generate.provider': 'openai', 'default.generate.model': 'gpt-test' });
    hold();
    const outcome = code(call('POST', '/api/collections/default-notes/generate', { provider: 'openai', model: 'gpt-picked', instruction: 'x', count: 1 }));
    await until(() => reads.length > 0);
    set(change);
    open();
    await outcome;
    expect(sent).toHaveLength(expected);
  }
});

test('Generate with a local model that is still loading sends nothing once None is saved', async () => {
  const local = { provider: 'lmstudio', model: MODEL };
  for (const path of ['generate', 'generate/stream']) {
    set({ 'default.generate.provider': local.provider, 'default.generate.model': MODEL });
    loading = async () => { set({ 'default.generate.provider': 'off' }); };
    const reply = await call<Response | object>('POST', `/api/collections/default-notes/${path}`, { ...local, instruction: 'x', count: 1 }).catch((error: LumenError) => error.code);
    expect(reply instanceof Response ? await reply.text() : reply).toContain('generate_no_model');
    expect(studio.state.chats).toEqual([]);
  }
  expect(usage()).toEqual([]);
});

test('a key replaced while Ask prepares: nothing is sent and nothing is counted', async () => {
  app.store.createRecords('default-notes', [{ title: 'Harbour', body: 'Opens in May' }]);
  (app.generation as unknown as { embeddings: { rankQuestion: () => Promise<undefined> } }).embeddings.rankQuestion = async () => { await other().set('openai', canaryKey()); return undefined; };
  expect(await code(app.generation.ask({ collectionId: 'default-notes', ...TARGET, question: 'What opens?' }))).toBe('key_changed');
  expect(sent).toEqual([]);
  expect(usage()).toEqual([]);
});

describe('adding many entries at once', () => {
  const add = async (values: string[]) => {
    const problems: (string | undefined)[] = [];
    const without = await addEntries(values, new AbortController().signal, async (value, _index, model) => {
      const { processingError } = await raw({ value, prepare: model });
      problems.push(processingError);
      return processingError;
    });
    return { problems, without };
  };
  const inputs = () => app.db.query('SELECT count(*) AS n FROM raw_inputs').get() as { n: number };

  test('after one refusal no other entry asks for the key, and all are still added', async () => {
    mode = 'deny';
    expect(await add(['one text', 'two text', 'three text'])).toEqual({ problems: ['key_denied', undefined, undefined], without: 2 });
    expect(reads).toHaveLength(1);
    expect(sent).toEqual([]);
    expect(inputs().n).toBe(3);
  });
  test('None saved while the first entry waits for the key: the others do not go out either', async () => {
    hold();
    const work = add(['one text', 'two text', 'three text']);
    await until(() => reads.length > 0);
    set({ 'default.generate.provider': 'off' });
    open();
    expect(await work).toEqual({ problems: ['generate_no_model', undefined, undefined], without: 2 });
    expect(sent).toEqual([]);
  });
  test('an entry that could not be added is not counted as added', async () => {
    const answers = ['key_denied', undefined, 'data_size', undefined];
    expect(await addEntries(answers, new AbortController().signal, async (answer) => answer)).toBe(2);
  });
  test('an answer that cannot be used, or a record deleted meanwhile, does not stop the others', async () => {
    for (const [problem, goesOn] of [['data_processing_failed', true], ['record_erased', true], ['reply_stopped', false]] as const) {
      const seen: boolean[] = [];
      const without = await addEntries(['a', 'b'], new AbortController().signal, async (_value, _index, model) => { seen.push(model); return model ? problem : undefined; });
      expect({ seen, without }).toEqual({ seen: [true, goesOn], without: goesOn ? 0 : 1 });
    }
  });
});

describe('the MCP server', () => {
  const server = () => {
    const access = parseAccess(['--allow-provider']);
    const ask = toolset(access, bindProject(temporary.home, access, (action) => action(), options())).find('lumen_ask')!;
    const [record] = app.store.createRecords('default-notes', [{ title: 'Harbour' }]);
    return () => code(ask({ collectionId: 'default-notes', recordIds: [record!.id], question: 'What?', ...TARGET }, new AbortController().signal));
  };

  test('reads a key once for all its calls, and again only when it was replaced', async () => {
    const ask = server();
    for (let i = 0; i < 3; i += 1) expect(await ask()).toBe('sent');
    expect(sent).toHaveLength(3);
    expect(reads).toHaveLength(1);
    await other().set('openai', canaryKey());
    for (let i = 0; i < 2; i += 1) expect(await ask()).toBe('sent');
    expect(reads).toHaveLength(2);
  });
  test('asks nobody again after a refusal or a keychain that did not open, until it is started again', async () => {
    for (const [how, expected] of [['deny', 'key_denied'], ['locked', 'keychain_unavailable']] as const) {
      reads.length = 0;
      mode = how;
      const ask = server();
      for (let i = 0; i < 3; i += 1) expect(await ask()).toBe(expected);
      expect(reads).toHaveLength(1);
      mode = 'allow';
      expect(await ask()).toBe(expected);
      expect(reads).toHaveLength(1);
      expect(await server()()).toBe('sent');
      expect(reads).toHaveLength(2);
    }
  });
  test('says each time that the keychain is turned off', async () => {
    const read = keychain.get;
    keychain.get = async () => { throw new LumenError('keychain_off', 503); };
    try {
      const ask = server();
      for (let i = 0; i < 3; i += 1) expect(await ask()).toBe('keychain_off');
    } finally { keychain.get = read; }
  });
  test('does not send a record that the app, with the same data open, deletes for good meanwhile', async () => {
    const ask = server();
    const { id } = app.db.query("SELECT id FROM records WHERE data LIKE '%Harbour%'").get() as { id: string };
    hold();
    const outcome = ask();
    await until(() => reads.length > 0);
    const { token } = await call<{ token: string }>('GET', `/api/records/${id}/erase`);
    await call('POST', `/api/records/${id}/erase`, { token, confirm: true });
    open();
    expect(await outcome).toBe('record_erased');
    expect(sent).toEqual([]);
  });
  test('does not finish a removal that waits, which could make the system ask at every call', async () => {
    let deletes = 0;
    const remove = keychain.delete;
    keychain.delete = async () => { deletes += 1; throw new Error('locked'); };
    try {
      await other().delete('openai').catch(() => {});
      const ask = server();
      for (let i = 0; i < 3; i += 1) expect(await ask()).toBe('key_removal_pending');
      expect(deletes).toBe(1);
    } finally { keychain.delete = remove; }
  });
});

test('a first key that another process is still saving is not remembered as missing', async () => {
  let release: (() => void) | undefined;
  const save = keychain.set;
  keychain.set = async (entry) => { await new Promise<void>((resolve) => { release = resolve; }); entries.set(entry.name, entry.value); };
  const value = canaryKey();
  const ready = async () => (await call<{ providers: { id: string; ready: boolean }[] }>('GET', '/api/meta')).providers.find(({ id }) => id === 'anthropic')!.ready;
  try {
    const saving = other().set('anthropic', value);
    await until(() => release !== undefined);
    expect(await app.secrets.get('anthropic')).toBeNull();
    release!();
    await saving;
  } finally { keychain.set = save; }
  expect(await ready()).toBe(true);
  expect(await app.secrets.get('anthropic')).toBe(value);
  // An entry that is gone with no save going on still counts as missing.
  entries.clear();
  restart();
  expect(await app.secrets.get('anthropic')).toBeNull();
  expect(await ready()).toBe(false);
});
