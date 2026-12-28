// What goes to a model on another computer holds no key that Lumen has read since it started, or whose format it knows. A model on this computer gets everything. Everything is invented.
import { afterEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { observedChat } from '../src/chat/types';
import { MediaExtraction } from '../src/data/media';
import { EmbeddingService } from '../src/embeddings/service';
import { GenerationService } from '../src/generate/service';
import type { GenerateInput, Generator, TextInput } from '../src/generate/types';
import { withoutKeys } from '../src/generate/without-keys';
import { RecordReader } from '../src/live-talk/reader';
import { LOCAL_PROVIDERS, localGenerator, setLocalBaseURL } from '../src/llm/local';
import { saveModelSettings } from '../src/local-ai/model-settings';
import type { Fetch } from '../src/net/pinned-fetch';
import { knownSecret, redactPieces } from '../src/secrets/redact';
import { setSettings } from '../src/settings';
import { databasePath } from '../src/paths';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { fakeStudio, MODEL } from './fake-lm-studio';
import { temporaryHome } from './helpers';
import { talk } from './talk';

/** Without the shape of any provider's keys, so only that it is saved gives it away. */
const KEY = `zq-${crypto.randomUUID().replaceAll('-', '')}`;
const [BEGINS, ENDS] = [KEY.slice(0, 16), KEY.slice(-16)];
const holds = (text: string) => text.includes(BEGINS) || text.includes(ENDS);

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

const gate = (store: Store, body = 'It is blue.', title = 'Harbour gate') => store.createRecords('default-notes', [{ title, body }], 'user')[0]!.id;
const fact = (store: Store, value: string) => store.db.query(`INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, updated_at) VALUES (?, ?, 'Code', ?, ?, 'current', 'user', ?)`)
  .run(crypto.randomUUID(), gate(store), value, Date.now(), Date.now());
const changed = (store: Store, before: string) => {
  const id = gate(store, before);
  store.updateRecord(id, { ...store.getRecord(id).data, body: 'It opens by hand.' });
};
const [OPENS, CHANGED] = ['How does the harbour gate open?', 'What changed today at the harbour gate?'];

test.each<[string, (store: Store) => unknown, string]>([
  ['a field', (store) => gate(store, `It opens with ${KEY}.`), OPENS],
  ['a title', (store) => gate(store, 'It is blue.', `Harbour gate ${KEY}`), OPENS],
  ['the name of a linked record', (store) => {
    const [keeper] = store.createRecords('default-contacts', [{ name: `Lena ${KEY}` }], 'user');
    const gates = store.createCollection({ name: 'Gates', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'keeper', label: 'Keeper', type: 'relation', target: 'default-contacts' }] });
    store.createRecords(gates.id, [{ name: 'Harbour gate', keeper: keeper!.id }], 'user');
  }, OPENS],
  ['a fact', (store) => fact(store, KEY), OPENS],
  ['a fact that is cut inside it', (store) => fact(store, `${'calm '.repeat(116)}${KEY}`), OPENS],
  ['a value from before', (store) => changed(store, `It opens with ${KEY}.`), CHANGED],
  ['a value from before that is cut inside it', (store) => changed(store, `${'calm '.repeat(28)}${KEY} and more`), CHANGED],
])('a key in %s goes to no model elsewhere', async (_where, put, question) => {
  const { app, open, ask } = talk(cleanup);
  put(app.store);
  knownSecret(KEY);
  // A model on this computer gets it, so it does come along with this question.
  expect(holds((await ask(open(), question, 'Yes.', { provider: 'local' })).all)).toBe(true);
  const chat = open();
  for (const asked of [question, `And now? ${question}`]) {
    const { input } = await ask(chat, asked);
    expect(holds(JSON.stringify([input.system, input.messages]))).toBe(false);
    expect(JSON.stringify(input.messages)).toContain('[redacted]');
  }
});

describe('the request itself', () => {
  function made() {
    const got: { text?: TextInput; records: GenerateInput[] } = { records: [] };
    const take = async (input: GenerateInput) => { got.records.push(input); return []; };
    const generator: Generator = {
      id: 'cloud', label: 'cloud', defaultModel: 'm', ready: async () => true, generate: take, prepare: async () => take,
      stream: async (input) => { await take(input); }, prepareStream: async () => async (input) => { await take(input); },
      prepareText: async () => async (input) => { got.text = input; return 'Yes.'; },
    };
    return { got, generator };
  }
  const signal = new AbortController().signal;

  test('a prepared chat uses the destination and secrets at send time', async () => {
    const { got, generator } = made();
    let remote = false;
    const send = await withoutKeys(generator, () => remote).prepareText!('m');
    const value = 'invented-' + crypto.randomUUID();
    const input: TextInput = { system: value, messages: [{ role: 'user', content: value }], signal };
    knownSecret(value);
    remote = true;
    await send(input);
    expect(got.text?.system).toBe('[redacted]');
    expect(got.text?.messages[0]?.content).toBe('[redacted]');
    expect(input.system).toBe(value);
    remote = false;
    await send(input);
    expect(got.text).toBe(input);
  });

  test('instructions, words, lookups and the part that comes back unchanged', async () => {
    knownSecret(KEY);
    const { got, generator } = made();
    const [head, rest] = [`Records: ${KEY} end.`, ' Which one?'];
    const input: TextInput = { system: `Be brief. ${KEY}`, messages: [{ role: 'user', content: 'Hello.' }, { role: 'user', content: head + rest }], heads: [3, head.length], signal,
      lookups: { tools: [], rounds: 1, call: async () => ({ found: [`Gate ${KEY}`], more: false }), ask: (name) => name === 'done' ? { answer: `Yes ${KEY}` } : { result: { error: `No ${KEY}` } } } };
    await (await withoutKeys(generator, () => true).prepareText!('m'))(input);
    const { system, messages, heads, lookups } = got.text!;
    expect(system).toBe('Be brief. [redacted]');
    expect(messages.map(({ content }) => content)).toEqual(['Hello.', 'Records: [redacted] end. Which one?']);
    expect(heads).toEqual([3, 'Records: [redacted] end.'.length]);
    expect(await lookups!.call('look', {})).toEqual({ found: ['Gate [redacted]'], more: false });
    expect(lookups!.ask!('ask', {}, '', false)).toEqual({ result: { error: 'No [redacted]' } });
    // This one goes to the person, not to the model.
    expect(lookups!.ask!('done', {}, '', false)).toEqual({ answer: `Yes ${KEY}` });
    await (await withoutKeys(generator, () => false).prepareText!('m'))(input);
    expect(got.text).toBe(input);
  });

  test('a request for new records, on each of its ways', async () => {
    knownSecret(KEY);
    const { got, generator } = made();
    const input: GenerateInput = { instruction: `Like ${KEY}`, collectionName: `Gates ${KEY}`, fields: [{ key: 'name', label: `Name ${KEY}`, type: 'text' }, { key: 'kind', label: 'Kind', type: 'choice', options: ['Iron', KEY] }], count: 1, locale: 'en', model: 'm', signal, examples: [{ name: KEY }] };
    const output = { add: () => true } as never;
    const safe = withoutKeys(generator, () => true);
    await safe.generate(input);
    await (await safe.prepare!('m'))(input);
    await safe.stream!(input, output);
    await (await safe.prepareStream!('m'))(input, output);
    expect(got.records).toHaveLength(4);
    for (const sent of got.records) expect(sent).toMatchObject({ instruction: 'Like [redacted]', collectionName: 'Gates [redacted]', fields: [{ key: 'name', label: 'Name [redacted]' }, { key: 'kind', options: ['Iron', '[redacted]'] }], examples: [{ name: '[redacted]' }] });
  });

  test('a server of the person’s own on another computer counts as elsewhere, and so does a model that it passes on', async () => {
    const { app } = talk(cleanup);
    knownSecret(KEY);
    const ollama = LOCAL_PROVIDERS.find(({ id }) => id === 'ollama')!;
    const { got, generator } = made();
    const service = new GenerationService(app.store, [{ ...generator, id: 'ollama', local: true }]);
    const sent = async (model: string) => {
      await (await service['generators'].get('ollama')!.prepareText!(model))({ system: '', messages: [{ role: 'user', content: KEY }], signal });
      return got.text!.messages[0]!.content;
    };
    expect(await sent('qwen3:4b')).toBe(KEY);
    expect(await sent('gpt-oss:120b-cloud')).toBe('[redacted]');
    setLocalBaseURL(app.store, ollama, 'http://192.168.7.9:11434/v1');
    expect(await sent('qwen3:4b')).toBe('[redacted]');
  });
});

describe('what goes out another way', () => {
  test.each([['http://192.168.7.9:11434/v1', false], ['http://127.0.0.1:11434/v1', true]])('records and questions for the search by meaning at %s', async (address, whole) => {
    const { home, cleanup: remove } = temporaryHome();
    const db = openDatabase(databasePath(home));
    const store = new Store(db);
    cleanup.push(remove, () => db.close());
    const sent: string[] = [];
    const fetcher: Fetch = async (url, init) => {
      if (String(url).endsWith('/api/show')) return Response.json({ capabilities: ['embedding'] });
      const { input } = JSON.parse(String(init?.body)) as { input: string[] };
      sent.push(...input);
      return Response.json({ embeddings: input.map(() => [1, 0.5]) });
    };
    store.setSetting('local.ollama.baseURL', address);
    setSettings(store, { 'embeddings.provider': 'ollama', 'embeddings.model': 'tiny-embed' });
    const search = new EmbeddingService(store, fetcher);
    cleanup.push(() => search.close());
    gate(store, `It opens with ${KEY}.`);
    knownSecret(KEY);
    await search.index(null);
    await search.rankQuestion(`What opens with ${KEY}?`, null, 5);
    expect(sent.some((text) => text.includes('Harbour gate'))).toBe(true);
    expect(sent.at(-1)).toBe(`What opens with ${whole ? KEY : '[redacted]'}?`);
    expect(sent.filter(holds)).toHaveLength(whole ? 2 : 0);
  });

  test('the instructions a person wrote for a local model are left out once they hold a key Lumen knows', async () => {
    const { app } = talk(cleanup);
    const { state, fetcher } = fakeStudio({ loaded: 32_768 });
    const own = `zq-${crypto.randomUUID().replaceAll('-', '')}`;
    saveModelSettings(app.store, 'lmstudio', MODEL, { instructions: `Never say ${own}.` });
    const run = await localGenerator(LOCAL_PROVIDERS.find(({ id }) => id === 'lmstudio')!, app.store, fetcher).prepareText!(MODEL);
    const input = { system: 'Rules.', messages: [{ role: 'user' as const, content: 'q' }], signal: new AbortController().signal, answer: true, onDelta: () => {} };
    await run(input);
    knownSecret(own);
    await run(input);
    expect(state.chats.map(({ messages }) => JSON.stringify(messages).includes('Never say'))).toEqual([true, false]);
  });

  test('a fact that was cut inside a key, in a spoken talk', async () => {
    const { app, chats, open } = talk(cleanup);
    fact(app.store, `${'calm '.repeat(116)}${KEY}`);
    knownSecret(KEY);
    const chat = open();
    const reader = new RecordReader(app.store);
    cleanup.push(() => reader.close());
    const { text } = await reader.search({ threadId: chat, observed: observedChat(chats.detail(chat)), question: OPENS, heard: OPENS, locale: 'en' }, new AbortController().signal);
    expect(text).toContain('calm [redacted]');
    expect(holds(text)).toBe(false);
  });

  test('the name of a sound', async () => {
    const { home, cleanup: remove } = temporaryHome();
    cleanup.push(remove);
    const path = join(home, 'sound');
    await Bun.write(path, 'invented');
    knownSecret(KEY);
    const names: string[] = [];
    const media = new MediaExtraction({ get: async () => 'invented-key', isCurrent: () => true } as never, { record: () => {} } as never, async (_url, init) => {
      names.push(/filename="([^"]*)"/.exec(await new Response(init!.body as FormData).text())![1]!);
      return Response.json({ text: 'The gate is open.' });
    });
    await media.process(path, 'audio/wav', `Gate ${KEY}.wav`, { provider: 'openai', locale: 'en', consent: true });
    expect(names).toEqual(['Gate__redacted_.wav']);
  });
});

test('what a cut left of a key goes too, and other words stay', () => {
  knownSecret(KEY);
  expect(redactPieces(`Code ${KEY.slice(0, 20)}… and more`)).toBe('Code [redacted]… and more');
  expect(redactPieces(`…${KEY.slice(-20)} opens it`)).toBe('…[redacted] opens it');
  expect(redactPieces(`${KEY.slice(0, 30)} or ${KEY.slice(0, 18)} or ${KEY}`)).toBe('[redacted] or [redacted] or [redacted]');
  for (const plain of [`Only ${KEY.slice(0, 8)}`, 'A gate at the harbour.', '']) expect(redactPieces(plain)).toBe(plain);
});

test('a saved key in the conversation stays local even when the same question goes to a remote model', async () => {
  const { open, ask } = talk(cleanup);
  const key = 'zq-' + crypto.randomUUID().replaceAll('-', '');
  knownSecret(key);
  const question = `Is ${key} long enough?`;
  const local = await ask(open(), question, 'Yes.', { provider: 'local' });
  expect(local.all).toContain(question);
  const remote = await ask(open(), question, 'Yes.', { provider: 'cloud' });
  expect(remote.all).toContain('Is [redacted] long enough?');
  expect(remote.all).not.toContain(key);
});
