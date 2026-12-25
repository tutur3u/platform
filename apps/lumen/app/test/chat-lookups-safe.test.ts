// What stops an answer that looks things up: other organizations, deletions meanwhile, limits, and what each request costs. Everything is invented.
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import type { ChatActivity, ChatScope } from '../src/chat/types';
import { GENERATION_LIMITS, GenerationService } from '../src/generate/service';
import type { TextInput } from '../src/generate/types';
import { TRIED } from '../src/lookups/chat';
import { LookupSession } from '../src/lookups/session';
import { addCharges, spentOn } from '../src/usage/charges';
import { PROVIDERS, WIRE } from './fixtures/answer-wire';
import { cleanUp, code, NEEDLE, search, town } from './fixtures/lookup-town';
import { asks, CALLS, results, says, spoken } from './fixtures/lookup-wire';

afterEach(cleanUp);
type Town = Awaited<ReturnType<typeof town>>;
const events = (list: readonly unknown[]) => list.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
const streamed = (body: BodyInit) => new Response(body, { headers: { 'content-type': 'text/event-stream' } });

describe('an organization the person names leaves the others out', () => {
  const goals = async (question: string, query: string, before: string | null = null) => {
    const own = await town('google', [...(before ? [() => says('google', 'Knitting.')] : []), () => asks('google', [search(query)], 1), () => says('google', 'Lamps.')]);
    for (const [name, goal] of [['Fernlight Studio', 'Paint forty lamps'], ['Kite Trust', 'Teach forty sailors to knit before dawn']] as const) own.app.mind.profiles.organizations.create({ name, status: 'active', goals: goal });
    own.store.createRecords(own.people, Array.from({ length: 40 }, (_, n) => ({ name: `Late porter ${n}` })), 'user');
    const chat = await own.open();
    if (before) expect(code(await own.ask(chat, before))).toBe('done');
    expect(code(await own.ask(chat, question))).toBe('done');
    const { body } = own.calls.at(-1)!;
    return { found: results(body).join('\n'), all: spoken(body) };
  };
  const NAMED = 'What are the goals of Fernlight Studio?';
  const long = `${'I walked along the quay this morning. '.repeat(45)}${NAMED}`;
  test.each<[string, string, string, string | null]>([
    ['whatever the model searches for', NAMED, 'Teach forty sailors', null],
    ['also when the model names another one', NAMED, 'Kite Trust goals', null],
    ['also when the model names both', NAMED, 'Fernlight Studio and Kite Trust goals', null],
    ['also at the end of a long question', long, 'Kite Trust goals', null],
    ['also when the question before was about the other one', NAMED, 'Kite Trust goals', 'What does Kite Trust want?'],
  ])('%s', async (_, question, query, before) => {
    expect(question.length).toBeLessThanOrEqual(2_000);
    expect((await goals(question, query, before)).found).not.toMatch(/Kite Trust|before dawn/);
  });
  test('and without one all are open, whoever the model names', async () => {
    for (const query of ['Teach forty sailors', 'Kite Trust goals']) expect((await goals(NEEDLE, query)).all).toContain('before dawn');
  });
});

describe('between two requests', () => {
  const memory = '00000000-0000-4000-8000-000000000001';
  /** A memory that is found by the question, or chosen for the chat. */
  const remember = (own: Town, chat?: string) => {
    const { db } = own.app;
    db.query("INSERT INTO studio_entries (id, kind, title, body, created_at, updated_at, origin) VALUES (?, 'memory', 'Harbour lantern code', 'The harbour lantern code is 7741.', 1, 1, 'user')").run(memory);
    if (!chat) return own.store.setSetting('mind.recall', 'true');
    db.query('INSERT OR IGNORE INTO studio_chats (thread_id, revision) VALUES (?, lower(hex(randomblob(16))))').run(chat);
    db.query('INSERT INTO studio_selections (thread_id, entry_id) VALUES (?, ?)').run(chat, memory);
  };
  const forget = (own: Town) => { own.app.db.query('DELETE FROM studio_entries WHERE id = ?').run(memory); };
  /** Asks once before, so the chat is stored, then asks and changes something while the first request runs. */
  const during = async (prepare: (own: Town, chat: string) => unknown, change: (own: Town, chat: string) => unknown, scope?: ChatScope | ((own: Town) => ChatScope)) => {
    let started = 0;
    let chat = '';
    const own: Town = await town('anthropic', [async () => {
      if (!started) return says('anthropic', 'Copal varnish, as Edda said.');
      if (own.calls.length > started) return says('anthropic', 'Ines.');
      await change(own, chat);
      return asks('anthropic', [search('Ines Vale')], 1);
    }]);
    chat = await own.open(typeof scope === 'function' ? scope(own) : scope);
    await own.ask(chat, 'Hello?');
    await prepare(own, chat);
    started = own.calls.length + 1;
    const end = code(await own.ask(chat));
    return { own, end, requests: own.calls.length - started + 1, first: spoken(own.calls[started - 1]!.body), saved: (await own.detail(chat)).turns.length - 1 };
  };
  const stopped = { end: 'reply_stopped', requests: 1, saved: 0 };

  test.each<[string, (own: Town, chat: string) => unknown]>([
    ['is deleted', forget],
    ['is taken out of the chat', (own, chat) => { own.app.db.query('DELETE FROM studio_selections WHERE thread_id = ?').run(chat); }],
    ['is changed', (own) => { own.app.db.query("UPDATE studio_entries SET body = 'Nothing.', updated_at = 2 WHERE id = ?").run(memory); }],
  ])('no second one leaves when a memory chosen for the chat %s', async (_, change) => {
    const made = await during(remember, change);
    expect(made.first).toContain('7741');
    expect(made).toMatchObject(stopped);
  });
  test('nor when one that was found is deleted', async () => {
    const made = await during((own) => remember(own), forget);
    expect(made.first).toContain('7741');
    expect(made).toMatchObject(stopped);
  });
  test('nor when an older chat is deleted that went along', async () => {
    let older = '';
    const made = await during(async (own) => {
      own.store.setSetting('mind.recall', 'true');
      older = await own.open();
      await own.ask(older, 'Who paints the harbour lantern?');
    }, (own) => own.request(`/api/chat/${older}`, {}, 'DELETE'));
    expect(made.first).toContain('Who paints the harbour lantern?');
    expect(made).toMatchObject(stopped);
  });
  test('nor when what Lumen knows about the person is deleted', async () => {
    const made = await during((own) => { own.app.mind.profiles.save('me', { name: 'Sam', goals: 'Open the indigo pottery' }); own.store.setSetting('mind.recall', 'true'); },
      async (own) => own.store.deleteRecord((await import('../src/mind/types')).ME));
    expect(made.first).toContain('indigo pottery');
    expect(made).toMatchObject(stopped);
  });
  test('nor when a record behind an older chat is deleted, although only that answer is in the request', async () => {
    let ledger = '';
    const made = await during(async (own) => {
      own.store.setSetting('mind.recall', 'true');
      ledger = own.add(own.places, { title: 'Skerry ledger', about: 'Lists every indigo buoy.' });
      await own.ask(await own.open(), 'What does the Skerry ledger say about a harbour lantern?');
      own.store.createRecords(own.places, Array.from({ length: 260 }, (_, n) => ({ title: `Late quarry ${n}`, about: `Slate number ${n}. ${'Nothing else is known. '.repeat(12)}` })) as never[], 'user');
    }, (own) => own.store.deleteRecord(ledger));
    expect(made.first).toContain('What does the Skerry ledger say');
    expect(made.first).not.toContain('indigo buoy');
    expect(made).toMatchObject(stopped);
  });
  test('nor when memories and older chats are turned off, but a memory chosen for the chat has its own switch', async () => {
    const off = (own: Town) => own.store.setSetting('mind.recall', 'false');
    const found = await during((own) => remember(own), off);
    expect(found.first).toContain('7741');
    expect(found).toMatchObject(stopped);
    const chosen = await during(remember, off);
    expect(chosen.first).toContain('7741');
    expect(chosen).toMatchObject({ end: 'done', requests: 2, saved: 1 });
  });
  test('nor when a record moves out of the datasets of the chat', async () => {
    const made = await during(() => {}, (own) => { own.app.db.query('UPDATE records SET collection_id = ? WHERE id = ?').run(own.people, own.lantern); }, (own) => ({ kind: 'collections', ids: [own.places] }));
    expect(made).toMatchObject(stopped);
  });
  test('but one still leaves when nothing of it changed', async () => {
    expect(await during(remember, () => {})).toMatchObject({ end: 'done', requests: 2, saved: 1 });
  });
});

describe('what an answer costs', () => {
  test.each(['openai', 'anthropic', 'google'])('%s: one that is stopped or breaks off in its second request is not known in full', async (provider) => {
    const half = [...WIRE[provider]!.start, WIRE[provider]!.text('Half an answer ')];
    const hangs = () => streamed(new ReadableStream({ start: (controller) => { controller.enqueue(new TextEncoder().encode(events(half))); } }));
    const own = await town(provider, [() => asks(provider, [search('Ines Vale')], 1), hangs]);
    await own.ask(await own.open(), NEEDLE, (event, stop) => { if (event.type === 'delta') stop(); });
    for (let wait = 0; wait < 100 && own.usage().length < 2; wait += 1) await Bun.sleep(10);
    const [first, second, ...more] = own.usage();
    expect(more).toEqual([]);
    expect(first).toMatchObject({ input: 10, output: 5, error: null });
    expect(first!.cost).toBeGreaterThan(0);
    expect(second).toMatchObject({ output: null, cost: null, error: expect.any(String) });

    const broken = await town(provider, [() => asks(provider, [search('Ines Vale')], 1), () => { throw new TypeError('connection reset'); }]);
    const ended = (await broken.ask(await broken.open())).at(-1);
    expect(broken.usage()).toMatchObject([{ output: 5, error: null }, { input: null, output: null, cost: null, error: 'provider_error' }]);
    // The first request is paid for, whatever the second one cost.
    expect(ended).toEqual({ type: 'error', code: 'provider_error', spent: { costUsd: expect.closeTo(broken.usage()[0]!.cost! / 1e9, 9), atLeast: 1 } });
  });
  test('a request that never left is no request', async () => {
    const own: Town = await town('google', [() => { own.store.deleteRecord(own.lantern); return asks('google', [search('Ines Vale')], 1); }, () => says('google', 'Never.')]);
    expect(code(await own.ask(await own.open()))).toBe('reply_stopped');
    expect(own.usage()).toHaveLength(1);
  });
  test('a price that rises with the size of a request is that of each request, and Usage counts every one', async () => {
    // One request has 10 tokens. Two together would reach the step.
    const own = await town('google', [() => asks('google', [search('Ines Vale')], 1), () => says('google', 'Ines.')],
      { model: { input: '0.001', output: '0.001', inputTiers: [{ min: 0, max: 15, cost: '0.001' }, { min: 15, cost: '0.1' }], outputTiers: [{ min: 0, max: 15, cost: '0.001' }, { min: 15, cost: '0.1' }] } });
    const chat = await own.open();
    await own.ask(chat);
    expect(own.usage().map(({ cost }) => cost)).toEqual([15_000_000, 15_000_000]);
    expect((await own.detail(chat)).turns[0]!.usage!.costUsd).toBeCloseTo(0.03, 9);
    expect((await own.request('/api/usage') as { total: { requests: number } }).total.requests).toBe(2);
  });
  test('the sum is unknown when one part is, and a lower limit when one part is', () => {
    const known = { inputTokens: 1, outputTokens: 2, totalTokens: 3, costUsd: 0.5 };
    expect(addCharges([])).toBeUndefined();
    expect(addCharges([known, { ...known, atLeast: 1 }, known])).toEqual({ inputTokens: 3, outputTokens: 6, totalTokens: 9, costUsd: 1.5, atLeast: 1 });
    expect(addCharges([known, { ...known, outputTokens: null, totalTokens: null, costUsd: null }])).toEqual({ inputTokens: 2, outputTokens: null, totalTokens: null, costUsd: null });
    // Without an answer the known part is said. It is nothing while the rest was free.
    const unknown = { ...known, outputTokens: null, totalTokens: null, costUsd: null };
    expect(spentOn([])).toBeUndefined();
    expect(spentOn([undefined])).toBeUndefined();
    expect(spentOn([known, known])).toEqual({ costUsd: 1 });
    expect(spentOn([known, { ...known, atLeast: 1 }])).toEqual({ costUsd: 1, atLeast: 1 });
    expect(spentOn([known, unknown, undefined, unknown])).toEqual({ costUsd: 0.5, atLeast: 2 });
    expect(spentOn([unknown])).toEqual({ costUsd: null });
    expect(spentOn([{ ...known, costUsd: 0 }, unknown])).toEqual({ costUsd: null });
    expect(spentOn([{ ...known, costUsd: 0 }])).toEqual({ costUsd: 0 });
  });
});

describe('who gets the tools', () => {
  test('only the providers that had a real run: not AI Studio', async () => {
    expect(TRIED).toEqual(['openai', 'anthropic', 'google']);
    for (const provider of PROVIDERS) {
      const own = await town(provider, [() => says(provider, 'Ines Vale.')], { asShipped: true });
      expect(code(await own.ask(await own.open()))).toBe('done');
      expect('tools' in own.calls[0]!.body).toBe(TRIED.includes(provider));
      expect(spoken(own.calls[0]!.body).includes('lookup')).toBe(TRIED.includes(provider));
    }
  });
  test('no question outside a chat, and no model on this computer', async () => {
    const own = await town('google', []);
    const seen: TextInput[] = [];
    const asked: string[] = [];
    const generator = (id: string, local: boolean) => ({ id, label: id, defaultModel: 'm', local, ready: async () => true, generate: async () => [], prepareText: async () => async (input: TextInput) => { seen.push(input); return 'Yes.'; } });
    const service = new GenerationService(own.store, [generator('near', true), generator('far', false)] as never);
    service.lookups = (provider) => { asked.push(provider); return undefined; };
    const observed = { scope: { kind: 'all' as const }, studio: [], latest: null };
    const chat = await own.open();
    await service.ask({ provider: 'far', question: NEEDLE });
    await service.ask({ provider: 'near', question: NEEDLE, threadId: chat, observed });
    expect(asked).toEqual([]);
    await service.ask({ provider: 'far', question: NEEDLE, threadId: chat, observed });
    expect(asked).toEqual(['far']);
    expect(seen.map((input) => input.lookups)).toEqual([undefined, undefined, undefined]);
    service.close();
  });
  test('a refusal in a later request is not asked again without them', async () => {
    const own = await town('anthropic', [() => asks('anthropic', [search('Ines Vale')], 1), () => Response.json({ error: { message: 'no' } }, { status: 400 }), () => says('anthropic', 'Never.')]);
    expect(code(await own.ask(await own.open()))).not.toBe('done');
    expect(own.calls).toHaveLength(2);
  });
});

test('an answer that looks things up gets twice the time, and no more', async () => {
  const timeout = spyOn(AbortSignal, 'timeout');
  try {
    const own = await town('anthropic', [() => says('anthropic', 'Ines.')]);
    await own.ask(await own.open());
    const long = timeout.mock.calls.map(([ms]) => ms).filter((ms) => ms >= GENERATION_LIMITS.timeoutMs);
    expect(long).toEqual([2 * GENERATION_LIMITS.timeoutMs]);
  } finally { timeout.mockRestore(); }
});

test('time that runs out during a lookup names the cost of the request before it', async () => {
  const over = new AbortController();
  const real = AbortSignal.timeout.bind(AbortSignal);
  const timeout = spyOn(AbortSignal, 'timeout').mockImplementation((ms) => ms < GENERATION_LIMITS.timeoutMs ? real(ms) : over.signal);
  const { call } = LookupSession.prototype;
  const lookup = spyOn(LookupSession.prototype, 'call').mockImplementation(function (this: LookupSession, ...asked) {
    over.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    return call.apply(this, asked);
  });
  try {
    const own = await town('google', [() => asks('google', [search('Ines Vale')], 1), () => says('google', 'Never.')]);
    const ended = (await own.ask(await own.open())).at(-1);
    expect(own.calls).toHaveLength(1);
    expect(own.usage()[0]!.cost).toBeGreaterThan(0);
    expect(ended).toEqual({ type: 'error', code: 'provider_timeout', spent: { costUsd: expect.closeTo(own.usage()[0]!.cost! / 1e9, 9) } });
  } finally { lookup.mockRestore(); timeout.mockRestore(); }
});

test('a call that was cut off is not made', async () => {
  const cut = structuredClone(CALLS.anthropic!([search('Ines Vale')], 1)) as { type: string; delta?: { stop_reason?: string } }[];
  cut.find(({ type }) => type === 'message_delta')!.delta!.stop_reason = 'max_tokens';
  const own = await town('anthropic', [() => streamed(events(cut)), () => says('anthropic', 'Never.')]);
  const seen = await own.ask(await own.open());
  expect(code(seen)).toBe('model_output_limit');
  expect(own.calls).toHaveLength(1);
  expect(seen.some((event) => event.type === 'step' && event.step.lookup)).toBe(false);
});

test('what was looked up is kept with the answer, also when the answer does not say so', async () => {
  const own = await town('anthropic', [() => asks('anthropic', [search('Ines Vale')], 1), () => says('anthropic', 'I cannot tell.')]);
  const chat = await own.open();
  await own.ask(chat);
  // The page gets none of this.
  const { given } = JSON.parse((own.app.db.query('SELECT activity FROM chat_turns WHERE thread_id = ?').get(chat) as { activity: string }).activity) as ChatActivity;
  expect(given!.records.map(({ id }) => id)).toContain(own.ines);
  expect(spoken(own.calls[0]!.body)).not.toContain('555 0142');
});

test('in a chat about one dataset no lookup names an organization from outside', async () => {
  const own: Town = await town('anthropic', [() => asks('anthropic', [search('Marsh Tollan')], 1), (_, number) => { const record = number('Marsh Tollan'); return asks('anthropic', [{ name: 'open_record', input: { record } }, { name: 'linked_records', input: { record } }, { name: 'record_history', input: { record } }], 2); }, () => says('anthropic', 'Marsh.')]);
  const { id } = own.app.mind.profiles.organizations.create({ name: 'Kite Trust', status: 'active', goals: 'Teach forty sailors' });
  const crew = own.store.createCollection({ name: 'Crew', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'employer', label: 'Employer', type: 'relation', target: own.store.getRecord(id).collectionId }] }).id;
  own.add(crew, { name: 'Marsh Tollan', employer: id });
  own.store.createRecords(crew, Array.from({ length: 260 }, (_, n) => ({ name: `Deckhand ${n} ${'of the grey quay '.repeat(20)}` })) as never[], 'user');
  expect(code(await own.ask(await own.open({ kind: 'collections', ids: [crew] })))).toBe('done');
  expect(own.calls).toHaveLength(3);
  expect(results(own.calls[2]!.body).length).toBeGreaterThan(results(own.calls[1]!.body).length);
  for (const { body } of own.calls) expect(spoken(body)).not.toMatch(/Kite Trust|forty sailors/);
});

test('a field is called what the person calls it, with the question and in a lookup', async () => {
  const own = await town('anthropic', [() => asks('anthropic', [search('Ines Vale')], 1), () => says('anthropic', 'Ines.')]);
  const text = (key: string, label: string) => ({ key, label, type: 'text' as const });
  const boats = own.store.createCollection({ name: 'Boats', fields: [text('title', 'Title'), text('berth_no', 'Berth no.'), text('f1', 'Sails to'), text('note', 'Remark'), text('remark', 'Note'), text('f2', 'sails  to')] }).id;
  own.store.createRecords(boats, [{ title: 'Harbour lantern tender', berth_no: '12', f1: 'Skerry', note: 'Old', remark: 'New', f2: 'Reef' } as never], 'user');
  await own.ask(await own.open());
  // No two fields get one name.
  expect(spoken(own.calls[0]!.body).replaceAll('\\', '')).toContain('{"title":"Harbour lantern tender","Berth no.":"12","Sails to":"Skerry","Remark":"Old","Note":"New","sails  to":"Reef"}');
  const found = results(own.calls[1]!.body)[0]!.replaceAll('\\', '');
  expect(found).toContain('"Works at":"Copper Mill"');
  expect(found).not.toContain('"place":');
});
