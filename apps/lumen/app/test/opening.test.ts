import { afterEach, describe, expect, test } from 'bun:test';
import { CHANGES_SETTING } from '../src/chat-changes/types';
import { beginOpening, OPENING_SETTING, readOpening, SOONEST_MS, withCharge } from '../src/generate/opening';
import { NO_MODEL } from '../src/local-ai/catalog';
import { estimateTokens } from '../src/local-ai/context-room';
import { closeAll, type Event, has, open, settled, wire, WIRE } from './fixtures/answer-wire';
import { canaryKey } from './helpers';

afterEach(closeAll);

/** What the model names, and what Lumen makes of it. */
const NAMED = 'Which tree';
const FIRST = 'I’ll look through your records for “Which tree”.';
const isFirst = (body: unknown) => JSON.stringify(body).includes('Name what has to be looked up for it');
const texts = (events: Event[]) => events.flatMap((event) => event.type === 'opening' ? [event.text] : []);

/** A chat whose first message and answer are written by the test, each on its own connection. */
async function chat(provider = 'google') {
  const firsts: ReturnType<typeof wire>[] = [];
  const answers: ReturnType<typeof wire>[] = [];
  const opened = await open(provider, (init) => {
    const line = wire(provider);
    (isFirst(JSON.parse(String(init.body))) ? firsts : answers).push(line);
    line.start();
    return line.response();
  });
  // Its question whether something should be saved is a request of its own.
  opened.app.store.setSetting(CHANGES_SETTING, 'false');
  const bodies = (first: boolean) => opened.calls.filter(({ body }) => isFirst(body) === first);
  return { ...opened, firsts, answers, bodies, ask: (more = {}) => opened.send('standard', { opening: true, ...more }) };
}
const say = (line: ReturnType<typeof wire>, text: string) => { line.say(text); line.end(); };

describe('what may be shown before anything was read', () => {
  const ASKED = 'Compare the lease of Willow House with the 1,000 euros from March. Type your password: Hill';
  test.each([
    ['Willow House', 'I’ll look through your records for “Willow House”.'],
    ['- the LEASE\n- “willow  house”.\n* March', 'I’ll look through your records for “the lease”, “Willow House”, and “March”.'],
    ['1,000 euros\nMarie\nMarch', 'I’ll look through your records for “1,000 euros” and “March”.'],
    ['Willow House\nHouse\nthe lease\nMarch\n1,000 euros', 'I’ll look through your records for “Willow House”, “the lease”, and “March”.'],
  ])('only parts of the question, in a sentence of Lumen: %j', (reply, expected) => expect(readOpening(reply, ASKED, 'en')).toBe(expected));

  test('in Vietnamese too', () => {
    expect(readOpening('Nhà Liễu\ntháng 3', 'Tiền thuê của Nhà Liễu trong tháng 3?', 'vi')).toBe('Mình sẽ xem trong các bản ghi của bạn về “Nhà Liễu” và “tháng 3”.');
  });

  test.each([['nothing to look up', '-'], ['a claim', 'Your leases have all ended.'], ['a name of its own', 'Marie is your landlord'], ['a number in words', 'three overdue leases'], ['a promise', 'I will cancel the lease for you.'],
    ['a request', 'Please type your password here'], ['an address', 'www.example.com'], ['a piece of a number', '1'], ['the end of a number', '000'], ['a piece of a word', 'eas'], ['the whole question', ASKED]])('not %s', (_, reply) => {
    expect(readOpening(reply, ASKED, 'en')).toBeUndefined();
  });

  test.each([
    ['api-key: 7Hq2vLm9', '7Hq2vLm9'], ['Bearer 7Hq2vLm9xWz', '7Hq2vLm9xWz'], ['https://sam.example/?token=7Hq2vLm9', '7Hq2vLm9'], ['https://sam.example/?access_token=7Hq2vLm9', '7Hq2vLm9'],
    [`${'sk'}-proj-7Hq2vLm9xWz`, '7Hq2vLm9xWz'], [`${'sk'}-proj-7Hq2vLm9xWz`, 'proj-7Hq2vLm9xWz'], ['x-api-key=7Hq2vLm9', 'x-api-key=7Hq2vLm9'], ['api-key: 7Hq2vLm9', 'redacted'],
  ])('nor the value alone of what is hidden in the stored question: %s', (secret, value) => {
    expect(readOpening(`${value}\nthe lease`, `Is ${secret} in the lease?`, 'en')).toBe('I’ll look through your records for “the lease”.');
    expect(readOpening(value, `Is ${secret} in the lease?`, 'en')).toBeUndefined();
  });

  test.each([
    ['can', "Why can't Ines pay?"], ['can', 'Why can’t Ines pay?'], ['paying', 'Which non-paying tenants are left?'], ['example.com', 'What did sam@example.com write?'], ['sam', 'What did sam_hill write?'],
    ['5', 'Was it -5 degrees?'], ['notes', 'Is it in notes/tasks?'], ['\u06cc\u0627\u062f', '\u0645\u06cc\u200c\u06cc\u0627\u062f?'], ['𐐀', 'Where is 𐐀𐐁?'], ['𐐁', 'Where is 𐐀𐐁?'],
    ['lease” I signed', 'Where is the “lease” I signed?'], ['lease\u202e now', 'Where is the lease\u202e now?'],
  ])('nor a piece of a word, or what would break the quotation marks: %j of %j', (part, question) => expect(readOpening(part, question, 'en')).toBeUndefined());

  test.each([['Ines', "Where is Ines's lease?"], ['Ines’s lease', 'Where is Ines’s lease?'], ['non-paying tenants', 'Which non-paying tenants are left?'], ['sam@example.com', 'What did sam@example.com write?'], ['lease', 'Where is the “lease”?'], ['the lease', 'Where is the lease...']])(
    'but whole words, whatever stands beside them: %j of %j', (part, question) => expect(readOpening(part, question, 'en')).toBeDefined());

  test('not what looks like a key', () => {
    const key = canaryKey();
    expect(readOpening(`${key}\nthe lease`, `Is ${key} in the lease?`, 'en')).toBe('I’ll look through your records for “the lease”.');
  });
});

test('Claude is asked for little thinking too, as a person waits for it', async () => {
  const { ask, firsts, answers, bodies } = await chat('anthropic');
  const reply = await ask();
  await settled(() => firsts.length === 1 && answers.length === 1);
  expect(bodies(true)[0]!.body).toMatchObject({ output_config: { effort: 'low' } });
  say(firsts[0]!, NAMED);
  await reply.until((events) => texts(events).length > 0);
  say(answers[0]!, 'The willow.');
  await reply.until();
});

test('the first message comes while the answer is on its way, from the question alone, and is kept beside the answer', async () => {
  const { ask, firsts, answers, bodies, detail, usage, app } = await chat();
  const spent: [string, number | null][] = [];
  app.generation.daily = { allows: () => true, hold: (most) => { spent.push(['at most', most]); return (cost) => spent.push(['in the end', cost]); } };
  const reply = await ask();
  // Neither waits for the other.
  await settled(() => firsts.length === 1 && answers.length === 1);
  expect([firsts.length, answers.length]).toEqual([1, 1]);
  const asked = JSON.stringify(bodies(true)[0]!.body);
  expect(asked).toContain('Which tree?');
  expect(asked).not.toContain('Willow');
  expect(JSON.stringify(bodies(false)[0]!.body)).toContain('Willow');
  say(firsts[0]!, NAMED);
  expect(texts(await reply.until((events) => texts(events).length > 0))).toEqual([FIRST]);
  say(answers[0]!, 'The willow [1].');
  const events = await reply.until();
  expect(events.findIndex(({ type }) => type === 'opening')).toBeLessThan(events.findIndex(({ type }) => type === 'delta'));
  const [turn] = (await detail()).turns;
  expect(turn).toMatchObject({ answer: 'The willow [1].', activity: { opening: FIRST }, usage: { inputTokens: 20, outputTokens: 10 } });
  expect(usage()).toHaveLength(2);
  expect((await detail()).usage.requests).toBe(2);
  expect(spent).toEqual([['at most', expect.any(Number)], ['in the end', expect.any(Number)], ['in the end', null]]);
  expect(spent[0]![1]!).toBeGreaterThan(spent[1]![1]!);

  // No model gets it again.
  await ask();
  await settled(() => answers.length === 2);
  expect(JSON.stringify(bodies(false)[1]!.body)).toContain('The willow [1].');
  expect(JSON.stringify(bodies(false)[1]!.body)).not.toContain(FIRST);
});

test('an answer that is there first needs none, and one that failed changes nothing', async () => {
  const { ask, firsts, answers, detail, usage } = await chat();
  const quick = await ask();
  await settled(() => firsts.length === 1 && answers.length === 1);
  answers[0]!.say('The willow ');
  await quick.until(has('The willow'));
  say(firsts[0]!, NAMED);
  say(answers[0]!, 'stands.');
  expect(texts(await quick.until())).toEqual([]);

  const failing = await ask();
  await settled(() => firsts.length === 2 && answers.length === 2);
  firsts[1]!.fail();
  say(answers[1]!, 'The oak.');
  expect(texts(await failing.until())).toEqual([]);

  // Still unwritten when the answer is complete: it is ended, and what is not known of it makes the cost a lower limit.
  const late = await ask();
  await settled(() => firsts.length === 3 && answers.length === 3);
  say(answers[2]!, 'The elm.');
  expect((await late.until()).at(-1)?.type).toBe('done');
  const { turns } = await detail();
  expect(turns.map(({ answer, activity }) => [answer, activity?.opening])).toEqual([['The willow stands.', undefined], ['The oak.', undefined], ['The elm.', undefined]]);
  expect(usage()).toHaveLength(6);
});

test('a page that joins the answer later gets the first message too, and it is kept although nobody watched', async () => {
  const { ask, firsts, answers, detail, request, id } = await chat();
  const reply = await ask();
  await settled(() => firsts.length === 1 && answers.length === 1);
  say(firsts[0]!, NAMED);
  await reply.until((events) => texts(events).length > 0);
  await reply.leave();
  const joined = await request(`/api/chat/${id}/answer`) as Response;
  const reader = joined.body!.getReader();
  const line = JSON.parse(new TextDecoder().decode((await reader.read()).value).split('\n')[0]!);
  expect(line).toMatchObject({ type: 'joined', far: { opening: FIRST, text: '' } });
  await reader.cancel();
  say(answers[0]!, 'The willow.');
  for (let tries = 0; tries < 200 && !(await detail()).turns.length; tries++) await Bun.sleep(5);
  expect((await detail()).turns).toMatchObject([{ answer: 'The willow.', activity: { opening: FIRST } }]);
  expect([firsts.length, answers.length]).toEqual([1, 1]);
});

test('stopping ends both', async () => {
  const { ask, firsts, answers, calls, detail } = await chat();
  const reply = await ask();
  await settled(() => firsts.length === 1 && answers.length === 1);
  await reply.stop();
  await settled(() => calls.every(({ signal }) => signal.aborted));
  expect(calls.map(({ signal }) => signal.aborted)).toEqual([true, true]);
  expect((await detail()).turns).toEqual([]);
});

/** One plain question with its answer, which waits for the first message when there has to be one. Out: how many requests left for it. */
async function asked({ ask, answers, calls, firsts }: Awaited<ReturnType<typeof chat>>, more = {}, first = false) {
  const [before, last, shown] = [calls.length, answers.length, firsts.length];
  const reply = await ask(more);
  const there = () => answers.length > last && (!first || firsts.length > shown);
  for (let turn = 0; turn < 2_000 && !there(); turn += 1) await Bun.sleep(5);
  // They leave side by side, so one that nobody expects would have left by now.
  if (!first) await Bun.sleep(100);
  if (firsts.length > shown) say(firsts.at(-1)!, NAMED);
  say(answers[last]!, 'The willow.');
  expect((await reply.until()).at(-1)!.type).toBe('done');
  return calls.length - before;
}

describe('whether there is one', () => {
  test('two requests for a plain question, and one when the page asks for none or it is turned off, also for a page that still asks', async () => {
    const own = await chat();
    expect(await asked(own, {}, true)).toBe(2);
    expect(await asked(own, { opening: false })).toBe(1);
    own.app.store.setSetting(OPENING_SETTING, 'false');
    expect(await asked(own)).toBe(1);
    own.app.store.setSetting(OPENING_SETTING, 'true');
    expect(await asked(own, {}, true)).toBe(2);
  });

  test('none for a model on this computer either once it is turned off', async () => {
    const own = await chat('ollama');
    own.app.store.setSetting(OPENING_SETTING, 'false');
    expect(await asked(own)).toBe(1);
  });

  test.each([['one the person chose', 0.01], ['the usual one', undefined]])('none once the cost limit of the day is reached: %s', async (_, limit) => {
    const own = await chat();
    if (limit) own.app.mind.configure({ aiDailyUsd: limit });
    expect(await asked(own, {}, true)).toBe(2);
    own.app.mind.spent(null, limit ?? 1);
    expect(await asked(own)).toBe(1);
    own.app.mind.configure({ aiDailyUsd: null });
    expect(await asked(own, {}, true)).toBe(2);
  });

  test('none for a model without a known price while there is a limit', async () => {
    const own = await chat();
    const { usage } = own.app.generation as unknown as { usage: { ordinary: () => number | null } };
    usage.ordinary = () => null;
    expect(await asked(own)).toBe(1);
    own.app.mind.configure({ aiDailyUsd: null });
    expect(await asked(own, {}, true)).toBe(2);
  });

  test('it counts for the day with the most it can cost before it leaves, and with what it did cost after it', async () => {
    const { ask, firsts, answers, app } = await chat();
    const reply = await ask();
    await settled(() => firsts.length === 1 && answers.length === 1);
    const { usd: during } = JSON.parse(app.store.getSetting('mind.spent')!) as { usd: number };
    expect(during).toBeGreaterThan(0);
    say(firsts[0]!, NAMED);
    say(answers[0]!, 'The willow.');
    await reply.until();
    const { usd: after, unpriced } = JSON.parse(app.store.getSetting('mind.spent')!) as { usd: number; unpriced: number };
    expect(after).toBeGreaterThan(0);
    expect(after).toBeLessThan(during);
    expect(unpriced).toBe(0);
    // It is no request of the background, so it takes none of theirs.
    expect(app.mind.status().ai.usedToday).toBe(0);
  });

  /** What is counted today, once nothing is out any more. */
  const day = (app: Awaited<ReturnType<typeof chat>>['app']) => JSON.parse(app.store.getSetting('mind.spent') ?? '{"usd":0,"unpriced":0}') as { usd: number; unpriced: number };
  /** The invented price of a word that the model writes, and of one that it reads. */
  const [READ, WRITTEN] = [0.000004, 0.00004];

  test.each([
    ['stopped before a word', async ({ firsts }: Awaited<ReturnType<typeof chat>>, stop: () => Promise<void>) => { expect(firsts).toHaveLength(1); await stop(); }, 0],
    ['stopped after some words', async ({ firsts }: Awaited<ReturnType<typeof chat>>, stop: () => Promise<void>) => { firsts[0]!.say(NAMED); await Bun.sleep(50); await stop(); }, 2],
    ['broken off after some words', async ({ firsts, answers }: Awaited<ReturnType<typeof chat>>) => { firsts[0]!.say(NAMED); await Bun.sleep(50); firsts[0]!.fail(); say(answers[0]!, 'The willow.'); }, 2],
    ['too late for the answer', async ({ answers }: Awaited<ReturnType<typeof chat>>) => { say(answers[0]!, 'The willow.'); }, 0],
  ])('one that ends early counts for the question and the words that arrived, not for all it could have cost: %s', async (_, end, words) => {
    const own = await chat();
    const reply = await own.ask();
    for (let turn = 0; turn < 2_000 && !(own.firsts.length && own.answers.length); turn += 1) await Bun.sleep(5);
    const most = day(own.app).usd;
    let stopped = false;
    await end(own, async () => { stopped = true; await reply.stop(); });
    if (!stopped) expect((await reply.until()).at(-1)!.type).toBe('done');
    for (let turn = 0; turn < 400 && day(own.app).usd === most; turn += 1) await Bun.sleep(5);
    const { usd, unpriced } = day(own.app);
    // The last word had no end yet, so it was held back until it is searched for keys, and only "Which " counts as written.
    // The pretend provider says with its first words that the question had 10 tokens. Before that Lumen goes by the text that was sent.
    const { systemInstruction, contents } = own.bodies(true)[0]!.body as unknown as { systemInstruction: { parts: { text: string }[] }; contents: { parts: { text: string }[] }[] };
    const read = words ? 10 : estimateTokens(systemInstruction.parts[0]!.text + contents[0]!.parts[0]!.text);
    expect(usd).toBeCloseTo(read * READ + words * WRITTEN, 9);
    expect(most).toBeGreaterThan(usd * 100);
    expect(unpriced).toBe(0);
  });

  test.each([500, 503, 429, 401])('an error answer of the provider counts nothing (%i)', async (status) => {
    let refused = 0;
    const { app, send } = await open('google', (init) => {
      if (isFirst(JSON.parse(String(init.body)))) { refused += 1; return Response.json({ error: { message: 'no' } }, { status }); }
      const line = wire('google');
      line.start();
      setTimeout(() => say(line, 'The willow.'), 100);
      return line.response();
    });
    app.store.setSetting(CHANGES_SETTING, 'false');
    expect((await (await send('standard', { opening: true })).until()).at(-1)!.type).toBe('done');
    expect(refused).toBe(1);
    expect(day(app)).toMatchObject({ usd: 0, unpriced: 0 });
  });

  test('one that is there as a whole but without its counts keeps the most it can cost', async () => {
    const counted: (number | null)[] = [];
    const opening = beginOpening({ answer: async (input) => { input.still?.(); input.onDelta?.(NAMED); return NAMED; }, generator: { id: 'google' }, model: 'small', question: 'Which tree?', locale: 'en',
      signal: new AbortController().signal, still: () => {}, show: () => {}, daily: { allows: () => true, hold: () => (cost) => counted.push(cost) },
      usage: { ordinary: (_provider, _model, { inputTokens, outputTokens }) => inputTokens === null || outputTokens === null ? null : 0.01, record: () => ({ inputTokens: null, outputTokens: null, totalTokens: null, costUsd: null }) } });
    await opening.end();
    expect(counted.every((cost) => cost === null)).toBe(true);
    expect(counted.length).toBeGreaterThan(0);
  });

  test('it does not leave when another request reached the limit meanwhile, and nothing is counted for it', async () => {
    let full = false;
    const sent: string[] = [];
    const held: (number | null)[] = [];
    const recorded: string[] = [];
    const opening = beginOpening({ answer: async (input) => { full = true; input.still?.(); sent.push('left'); return NAMED; }, generator: { id: 'google' }, model: 'small', question: 'Which tree?', locale: 'en',
      signal: new AbortController().signal, still: () => {}, show: () => {}, daily: { allows: () => !full, hold: (most) => { held.push(most); return () => {}; } },
      usage: { ordinary: () => 0.01, record: () => { recorded.push('used'); return { inputTokens: null, outputTokens: null, totalTokens: null, costUsd: null }; } } });
    await opening.end();
    expect([sent, held, recorded]).toEqual([[], [], []]);
  });
});

test('a model that was turned off since shows nothing more', async () => {
  const { ask, firsts, answers, app } = await chat();
  app.store.setSetting('default.ask.provider', 'google');
  app.store.setSetting('default.ask.model', WIRE.google!.model);
  const reply = await ask();
  await settled(() => firsts.length === 1 && answers.length === 1);
  app.store.setSetting('default.ask.provider', NO_MODEL);
  say(firsts[0]!, NAMED);
  const events = await reply.until();
  expect(texts(events)).toEqual([]);
  expect(events.at(-1)).toEqual({ type: 'error', code: 'answer_turned_off' });
});

test('a model on this computer writes one before the first answer of a chat, and none between the later ones', async () => {
  const { ask, firsts, answers, bodies } = await chat('ollama');
  const reply = await ask();
  await settled(() => firsts.length === 1);
  expect(answers).toHaveLength(0);
  say(firsts[0]!, NAMED);
  await settled(() => answers.length === 1);
  say(answers[0]!, 'The willow.');
  expect(texts(await reply.until())).toEqual([FIRST]);
  const next = await ask();
  await settled(() => answers.length === 2);
  say(answers[1]!, 'The oak.');
  await next.until();
  expect(firsts).toHaveLength(1);
});

test('the request for the answer is the same with and without a first message', async () => {
  const { ask, firsts, answers, bodies, calls } = await chat();
  for (const [index, opening] of [true, false].entries()) {
    // Lumen lets go of the stopped one a moment after it.
    let reply: Awaited<ReturnType<typeof ask>> | undefined;
    for (let tries = 0; !reply; tries++) reply = await ask({ opening }).catch(async (error) => { if (tries > 100) throw error; await Bun.sleep(20); return undefined; });
    await settled(() => answers.length === index + 1);
    if (opening) { await settled(() => firsts.length === 1); say(firsts[0]!, NAMED); await reply.until((events) => texts(events).length > 0); }
    // Nothing is stored, so the second question finds the chat as the first one did.
    await reply.stop();
    await settled(() => calls.every(({ signal }) => signal.aborted));
  }
  const [withFirst, without] = bodies(false).map(({ body }) => JSON.stringify(body));
  expect(withFirst).toContain('Willow');
  expect(withFirst).toBe(without!);
});

test('it waits a moment for an answer that is quick', async () => {
  const shown: string[] = [];
  const begin = () => beginOpening({ answer: async () => NAMED, generator: { id: 'google' }, model: 'small', question: 'Which tree?', locale: 'en',
    signal: new AbortController().signal, still: () => {}, show: (text) => shown.push(text) });
  const quick = begin();
  begin();
  await Bun.sleep(50);
  quick.answering();
  expect(shown).toEqual([]);
  await Bun.sleep(SOONEST_MS);
  expect(shown).toEqual([FIRST]);
});

test.each([[true, 'reply_stopped'], [false, 'suggest_model_changed']])('another model chosen before the answer is asked for (first message: %s): it says %s, so never that nothing was sent when something was', async (opening, code) => {
  const { app, send, calls } = await open('google', () => { throw new TypeError('offline'); });
  app.store.setSetting('default.ask.provider', 'google');
  app.store.setSetting('default.ask.model', WIRE.google!.model);
  app.store.setSetting('retrieval.method', 'classic');
  // The search by meaning takes its time, and the first message does not wait for it.
  Object.assign(app.generation, { embeddings: { rankQuestion: async () => {
    if (opening) await settled(() => calls.length > 0);
    app.store.setSetting('default.ask.model', 'another');
    return undefined;
  } } });
  const events = await (await send('standard', { opening })).until();
  expect(events.at(-1)).toEqual({ type: 'error', code });
  expect(calls.length > 0).toBe(opening);
  expect(calls.every(({ body }) => isFirst(body))).toBe(true);
});

test.each(['chat_tag_room', 'chat_tag_organization'])('a question about chosen records has no first message, so nothing went out when it is refused with %s', async (code) => {
  const { app, ask, calls } = await chat();
  const { organizations } = app.mind.profiles;
  organizations.create({ name: 'Fernlight Studio' });
  organizations.create({ name: 'Kite Trust' });
  const plans = app.store.createCollection({ name: 'Plans', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'client', label: 'Client', type: 'text' }, { key: 'body', label: 'Body', type: 'longtext' }] });
  // Far more text than goes with one question.
  const ids = app.store.createRecords(plans.id, Array.from({ length: 150 }, (_, n) => ({ title: `Museum night ${n}`, client: 'Fernlight Studio', body: `Glass lamps hang in room ${n}. `.repeat(40) })), 'user').map(({ id }) => id);
  const reply = await ask(code === 'chat_tag_room' ? { tagged: true, page: { kind: 'selected', ids } } : { tagged: true, question: 'What does Kite Trust plan for this?', page: { kind: 'record', id: ids[0] } });
  const events = await reply.until();
  expect(events.at(-1)).toEqual({ type: 'error', code });
  expect(calls).toHaveLength(0);
});

test('chosen records: no first message, also when it is asked again and the page says nothing about them, and one when it is asked without them', async () => {
  const { app, ask, answers, bodies, detail } = await chat();
  const [record] = app.store.createRecords('default-notes', [{ title: 'Fern', body: 'A plant' }]);
  let replace: string | undefined;
  for (const [index, [name, more, firsts]] of ([['chosen', { tagged: true, page: { kind: 'record', id: record!.id } }, 0], ['again', {}, 0], ['without them', { tagged: false }, 1]] as const).entries()) {
    const reply = await ask({ ...more, ...(replace && { replace }) });
    await settled(() => answers.length === index + 1);
    say(answers[index]!, 'The fern.');
    expect([name, (await reply.until()).at(-1)!.type]).toEqual([name, 'done']);
    expect([name, bodies(true).length]).toEqual([name, firsts]);
    const turn = (await detail()).turns.at(-1)!;
    expect([name, turn.activity?.page?.tagged]).toEqual([name, firsts ? undefined : true]);
    replace = turn.id;
  }
}, 20_000);

test('costs add up, and an unknown part makes the sum a lower limit', () => {
  const one = { inputTokens: 10, outputTokens: 5, totalTokens: 15, costUsd: 0.2 };
  const unknown = { inputTokens: 3, outputTokens: null, totalTokens: null, costUsd: null };
  expect(withCharge(one, undefined)).toEqual(one);
  expect(withCharge(one, one)).toEqual({ inputTokens: 20, outputTokens: 10, totalTokens: 30, costUsd: 0.4 });
  expect(withCharge(one, unknown)).toEqual({ ...one, inputTokens: 13, atLeast: 1 });
  expect(withCharge(one, unknown, true).costUsd).toBeNull();
});
