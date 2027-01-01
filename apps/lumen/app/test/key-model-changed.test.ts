// Reading a saved key can wait for minutes while the system asks the person. If they choose None or
// another model meanwhile and then allow the key, nothing may go to the earlier model. The keychain
// here is a stand-in that waits; no real one is touched and nothing leaves this process.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { type AppOptions, openApp } from '../src/app';
import { type ChatDetail, type ChatThread, observedChat } from '../src/chat/types';
import { LumenError } from '../src/errors';
import { type AskChoice, stillChosen } from '../src/generate/chosen-model';
import type { Guidance } from '../src/guidance/types';
import { watchModel } from '../src/models/saved';
import type { MindStatus } from '../src/mind/types';
import type { FinderStatus } from '../src/review/types';
import { type Keychain, SecretStore } from '../src/secrets/store';
import { dispatch } from '../src/server/router';
import { fakeStudio, MODEL } from './fake-lm-studio';
import { wire } from './fixtures/answer-wire';
import { canaryKey, temporaryHome } from './helpers';

const FIRST = { provider: 'openai', model: 'gpt-test' };
const choice = (provider: string | null, model: string | null = null) => ({ 'default.ask.provider': provider, 'default.ask.model': model });
const CHANGES = [
  ['None', choice('off'), 'suggest_no_model'],
  ['another model', choice('openai', 'gpt-other'), 'suggest_model_changed'],
  ['another source', choice('anthropic', 'claude-test'), 'suggest_model_changed'],
] as const;

let temporary: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let asking = false;
let allow: () => void;
let sent: { url: string; body: string }[];
/** What the person does while the provider answers. */
let during: (() => Promise<unknown>) | undefined;
let studio: ReturnType<typeof fakeStudio>;
let localGate: Promise<void> | undefined;

/** An empty reply in the form that each kind of work reads. */
const text = (body: string) => /lumen_suggestions|\\"suggestions\\"/.test(body) ? '{"suggestions":[]}'
  : /\\"know\\"/.test(body) ? '{"next":[],"know":[],"questions":[]}' : '{"summary":"Fine","questions":[],"steps":[]}';
const provider = async (input: Request | string | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const body = await request.text();
  sent.push({ url: request.url, body });
  await during?.();
  if ((JSON.parse(body) as { stream?: boolean }).stream) {
    const reply = wire('openai');
    reply.start();
    reply.say('In May.');
    reply.end();
    return reply.response();
  }
  return Response.json({
    id: 'resp_1', created_at: 1, model: 'm',
    output: [{ type: 'message', id: 'msg_1', role: 'assistant', content: [{ type: 'output_text', text: text(body), annotations: [] }] }],
    usage: { input_tokens: 1, output_tokens: 1 },
  });
};
/** LM Studio with one model in memory, which takes a while to say so when the gate is shut. */
const localServer = async (input: Request | string | URL, init?: RequestInit) => {
  if (String(input instanceof Request ? input.url : input).endsWith('/api/v1/models')) await localGate;
  return studio.fetcher(input, init);
};

beforeEach(async () => {
  temporary = temporaryHome();
  sent = [];
  during = undefined;
  studio = fakeStudio({ loaded: 8_192 });
  localGate = undefined;
  asking = false;
  const entries = new Map<string, string>();
  const answered = new Promise<void>((resolve) => { allow = resolve; });
  const keychain: Keychain = {
    get: async ({ name }) => { asking = true; await answered; return entries.get(name) ?? null; },
    set: async ({ name, value }) => void entries.set(name, value),
    delete: async ({ name }) => entries.delete(name),
  };
  const options: AppOptions = { keychain, logsPath: ':memory:', fetch: provider as AppOptions['fetch'], localFetch: localServer as AppOptions['localFetch'] };
  // As on a real first start: Lumen makes its database once, then the keys are saved, then it opens again.
  openApp(temporary.home, options).close();
  const keys = new SecretStore(temporary.home, keychain);
  for (const name of ['openai', 'anthropic']) await keys.set(name, canaryKey());
  app = openApp(temporary.home, options);
  app.store.createRecords('default-notes', Array.from({ length: 4 }, (_, i) => ({ title: `Harbour ${i}`, body: 'The harbour library opens in May.' })));
  await save(choice(FIRST.provider, FIRST.model));
});
afterEach(() => { allow(); app.close(); temporary.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const save = (values: object) => call('PUT', '/api/settings', { values });
const until = async (check: () => boolean | Promise<boolean>) => { for (let i = 0; i < 300 && !await check(); i += 1) await Bun.sleep(10); expect(await check()).toBe(true); };
const code = (work: Promise<unknown>) => work.then(() => 'sent', (error) => (error instanceof LumenError ? error.code : String(error)));
const usedToday = async () => (await call<MindStatus>('GET', '/api/mind/status')).ai.usedToday;

/** What the page got back: `done`, or the code of the refusal. */
async function send(thread: ChatThread, question: string, extra: { chosen?: AskChoice; provider?: string; model?: string; thinking?: string } = {}) {
  const observed = observedChat(await call<ChatDetail>('GET', `/api/chat/${thread.id}`));
  const response = await call<Response>('POST', `/api/chat/${thread.id}/send`, { question, ...FIRST, observed, ...extra });
  const last = JSON.parse((await response.text()).trim().split('\n').at(-1)!) as { type: string; code?: string };
  return last.code ?? last.type;
}
const chat = () => call<ChatThread>('POST', '/api/chat', { scope: { kind: 'all' } });

/** Starts work that a person asked for, and says how it ended: `sent`, or why nothing was. */
const WORK: [name: string, run: () => Promise<string>][] = [
  ['Find connections', async () => {
    await call('POST', '/api/graph/suggest', FIRST);
    let status!: FinderStatus;
    await until(async () => (status = await call<FinderStatus>('GET', '/api/graph/suggest')).state === 'idle');
    return status.last?.error ?? 'sent';
  }],
  ['advice on a record', async () => {
    const [task] = app.store.createRecords('default-tasks', [{ title: 'Open the harbour library' }]);
    await call('POST', `/api/records/${task!.id}/guidance/generate`, { ...FIRST, locale: 'en' });
    let ai!: Guidance['ai'];
    await until(async () => !(ai = (await call<Guidance>('GET', `/api/records/${task!.id}/guidance`)).ai)?.working);
    return ai?.error ?? 'sent';
  }],
  // The small window sends its questions the same way as the Chat page, with what Ask was set to.
  ['Chat and the small window', async () => (await send(await chat(), 'When does the library open?', { chosen: FIRST })).replace('done', 'sent')],
  ['Chat, from a page that does not say what Ask was set to', async () => (await send(await chat(), 'When does the library open?')).replace('done', 'sent')],
  ['a question about one collection', () => code(call('POST', '/api/collections/default-notes/ask', { ...FIRST, question: 'When does the library open?' }))],
];

describe.each(WORK)('%s', (_, run) => {
  test.each(CHANGES)('%s saved while the key read waits: nothing is sent and nothing counts', async (_name, values, expected) => {
    const before = await usedToday();
    const outcome = run();
    await until(() => asking);
    await save(values);
    allow();
    expect(await outcome).toBe(expected);
    expect(sent).toEqual([]);
    expect(await usedToday()).toBe(before);
  });

  test('the same model still chosen: it is sent once the key is allowed', async () => {
    const outcome = run();
    await until(() => asking);
    await save(choice(FIRST.provider, FIRST.model));
    expect(sent).toEqual([]);
    allow();
    expect(await outcome).toBe('sent');
    expect(sent.length).toBeGreaterThan(0);
  });
});

const erase = async (id: string) => {
  const { token } = await call<{ token: string }>('GET', `/api/records/${id}/erase`);
  await call('POST', `/api/records/${id}/erase`, { token, confirm: true });
};
const bird = () => app.store.createRecords('default-notes', [{ title: 'Harbour zebrafinch', body: 'The harbour library opens in May.' }])[0]!.id;

describe.each(WORK)('%s, and a record is deleted for good while the key read waits', (name, run) => {
  test('nothing of it is sent', async () => {
    const id = bird();
    const outcome = run();
    await until(() => asking);
    await erase(id);
    allow();
    const result = await outcome;
    expect(sent.filter(({ body }) => body.includes('zebrafinch'))).toEqual([]);
    // Find connections reads the records again and goes on. The others say why they stopped.
    if (name === 'Find connections') return;
    // A chat ends its running answers itself, with one plain line of its own.
    expect(result).toBe(name.startsWith('Chat') ? 'answer_erased' : 'record_erased');
    expect(sent).toEqual([]);
    expect(await usedToday()).toBe(0);
  });
  // Advice sends only what belongs to its own record.
  test.skipIf(name === 'advice on a record')('without that it is part of what is sent', async () => {
    bird();
    allow();
    expect(await run()).toBe('sent');
    expect(sent.some(({ body }) => body.includes('zebrafinch'))).toBe(true);
  });
});

describe('a question that waited before it reached Lumen', () => {
  test.each(CHANGES)('%s saved meanwhile: it is not sent', async (_name, values, expected) => {
    allow();
    await save(values);
    expect(await send(await chat(), 'When does the library open?', { chosen: FIRST })).toBe(expected);
    expect(sent).toEqual([]);
  });

  test('a research question goes no further after its outline once None is saved, and does not say that nothing was sent', async () => {
    allow();
    during = () => save(choice('off'));
    expect(await send(await chat(), 'When does the library open?', { chosen: FIRST, thinking: 'research' })).toBe('outline_sent');
    expect(sent).toHaveLength(1);
  });
});

describe('a pass over the workspace that the person started', () => {
  const pass = async (change: () => Promise<unknown>) => {
    app.store.createRecords('default-notes', Array.from({ length: 6 }, (_, i) => ({ title: `Tide ${i}`, body: 'High water at noon.' })));
    app.mind.configure({ ai: true });
    const work = app.mind.run(true);
    await until(() => asking);
    // The picture of the workspace is what it asks for first.
    expect((await call<MindStatus>('GET', '/api/mind/status')).phase).toBe('understanding');
    await change();
    allow();
    await work;
  };
  test.each(CHANGES)('%s saved while the key read waits: nothing is sent, counted or called an error', async (_name, values) => {
    await pass(() => save(values));
    expect(sent).toEqual([]);
    expect((await call<MindStatus>('GET', '/api/mind/status')).ai).toMatchObject({ usedToday: 0, lastError: null });
    expect((await call<{ events: { kind: string }[] }>('GET', '/api/mind/timeline')).events.filter(({ kind }) => kind === 'error')).toEqual([]);
  });
  test('the same model still chosen: it is sent', async () => {
    await pass(() => save(choice(FIRST.provider, FIRST.model)));
    expect(sent.length).toBeGreaterThan(0);
  });
  test('a record deleted for good meanwhile is not sent, and that is not an error', async () => {
    const id = bird();
    await pass(() => erase(id));
    expect(sent.filter(({ body }) => body.includes('zebrafinch'))).toEqual([]);
    expect((await call<MindStatus>('GET', '/api/mind/status')).ai).toMatchObject({ usedToday: 0, lastError: null });
  });
});

describe('a model picked for one chat', () => {
  const PICKED = { provider: 'openai', model: 'gpt-picked' };
  const waiting = async (values: object, chosen: AskChoice = FIRST) => {
    const outcome = send(await chat(), 'When does the library open?', { ...PICKED, chosen });
    await until(() => asking);
    await save(values);
    allow();
    return outcome;
  };

  test('is still used when Ask moves to another model', async () => {
    expect(await waiting(choice('anthropic', 'claude-test'))).toBe('done');
    expect(sent.at(-1)!.body).toContain('gpt-picked');
  });
  test('gets nothing when it only lasted until Ask was changed', async () => {
    // What the small window and a chat without an answer say.
    expect(await waiting(choice('anthropic', 'claude-test'), { ...FIRST, follows: true })).toBe('suggest_model_changed');
    expect(sent).toEqual([]);
  });
  test('gets nothing once Ask is turned off', async () => {
    expect(await waiting(choice('off'))).toBe('suggest_no_model');
    expect(sent).toEqual([]);
  });
  test('is still used when Ask was off already', async () => {
    await save(choice('off'));
    expect(await waiting(choice('off'), { provider: 'off', model: null })).toBe('done');
  });
});

test('a local model that is not ready yet gets nothing either once None is saved', async () => {
  const local = { provider: 'lmstudio', model: MODEL };
  for (const [values, expected] of [[choice('off'), 'suggest_no_model'], [undefined, 'sent']] as const) {
    await save(choice(local.provider, local.model));
    let open!: () => void;
    localGate = new Promise((resolve) => { open = resolve; });
    const work = code(app.generation.workspaceText({ ...local, operation: 'process', system: 's', prompt: 'p', still: watchModel(app.store, app.generation, { ...local, label: '', place: 'device' }, 'ask') }));
    await Bun.sleep(50);
    if (values) await save(values);
    expect(studio.state.chats).toEqual([]);
    open();
    expect(await work).toBe(expected);
    expect(studio.state.chats).toHaveLength(expected === 'sent' ? 1 : 0);
  }
});

test('the rule: off stops everything, a change stops what followed Ask, and an empty model is the source\'s own', () => {
  const target = { provider: 'openai', model: 'gpt-default', defaultModel: 'gpt-default' };
  const outcome = (seen: AskChoice, now: AskChoice) => {
    try { stillChosen({ now: () => now, seen, none: 'suggest_no_model' }, target)(); return 'ok'; } catch (error) { return (error as LumenError).code; }
  };
  const [none, off, own, named, elsewhere] = [
    { provider: null, model: null }, { provider: 'off', model: null }, { provider: 'openai', model: null }, { provider: 'openai', model: 'gpt-default' }, { provider: 'google', model: 'g' },
  ];
  expect(outcome(own!, own!)).toBe('ok');
  expect(outcome(own!, named!)).toBe('ok');
  expect(outcome(elsewhere!, named!)).toBe('ok');
  expect(outcome(own!, elsewhere!)).toBe('suggest_model_changed');
  expect(outcome(elsewhere!, { provider: 'google', model: 'h' })).toBe('ok');
  // The small window and a chat without an answer drop their pick with any change, unless Ask now names the same model.
  expect(outcome({ ...elsewhere!, follows: true }, { provider: 'google', model: 'h' })).toBe('suggest_model_changed');
  expect(outcome({ ...elsewhere!, follows: true }, elsewhere!)).toBe('ok');
  expect(outcome({ ...elsewhere!, follows: true }, named!)).toBe('ok');
  expect(outcome({ ...off!, follows: true }, off!)).toBe('ok');
  for (const seen of [none!, own!, elsewhere!]) expect(outcome(seen, off!)).toBe('suggest_no_model');
  expect(outcome(own!, none!)).toBe('suggest_no_model');
  expect(outcome(off!, off!)).toBe('ok');
  expect(outcome(none!, none!)).toBe('ok');
});
