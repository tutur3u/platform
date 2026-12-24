// What happens to a card and its answer afterwards. Everything is invented.
import { afterEach, describe, expect, test } from 'bun:test';
import type { AskPick } from '../src/chat-asks/types';
import { answerText } from '../src/chat-asks/words';
import { type Call, asks, says, spoken } from './fixtures/lookup-wire';
import { cleanUp, code, search, town } from './fixtures/lookup-town';
import { changesSetup } from './chat-changes-setup';

afterEach(cleanUp);
const ask = (question: string, options?: string[], more: object = {}): Call => ({ name: 'ask_person', input: { questions: [{ kind: options ? 'single' : 'yes_no', question, ...(options && { options: options.map((label) => ({ label })) }) }], ...more } });

describe('a chat that was limited after the card came', () => {
  const start = async () => {
    const own = await town('google', [() => asks('google', [search('Zephyrine Okonkwo')], 1), () => asks('google', [ask('Do you mean Zephyrine Okonkwo?', ['Zephyrine Okonkwo', 'Somebody else'])], 2), () => says('google', 'Fine.')], { asShipped: true });
    const secret = own.store.createCollection({ name: 'Private circle', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'about', label: 'About', type: 'text' }] }).id;
    const id = own.add(secret, { title: 'Zephyrine Okonkwo', about: 'Knows the code of the lighthouse.' });
    const chat = await own.open();
    expect(code(await own.ask(chat, 'What do we know about Zephyrine?'))).toBe('done');
    const card = (await own.detail(chat)).turns[0]!.activity!.ask!;
    expect(card).toBeDefined();
    return { own, chat, card, id };
  };
  const limit = (own: Awaited<ReturnType<typeof start>>['own'], chat: string) => own.request(`/api/chat/${chat}`, { scope: { kind: 'collections', ids: [own.places] } }, 'PATCH');
  test('control: an ordinary message then sends no name from outside', async () => {
    const { own, chat } = await start();
    await limit(own, chat);
    expect(code(await own.ask(chat, 'Go on, please.'))).toBe('done');
    const sent = spoken(own.calls.at(-1)!.body);
    expect(sent).not.toContain('Okonkwo');
  });
  test.each<[string, AskPick[]]>([['You decide', [{}]], ['an option', [{ picked: [0] }]]])('the card answered with %s sends no name from outside', async (what, picks) => {
    const { own, chat, card } = await start();
    await limit(own, chat);
    const shown = (await own.detail(chat)).turns[0]!.activity!.ask;
    const before = own.calls.length;
    let end = '';
    try { end = code(await own.ask(chat, answerText(card, picks, 'en'), undefined, { answers: picks, locale: 'en' })); } catch (error) { end = (error as { code: string }).code; }
    // Neither offered nor taken, and nothing leaves.
    expect([shown, end, own.calls.length]).toEqual([undefined, 'chat_ask_closed', before]);
  });
  test('answered before the limit, the stored answer stays out afterwards', async () => {
    const { own, chat, card } = await start();
    expect(code(await own.ask(chat, answerText(card, [{}], 'en'), undefined, { answers: [{}], locale: 'en' }))).toBe('done');
    await limit(own, chat);
    await own.ask(chat, 'Go on, please.');
    expect(spoken(own.calls.at(-1)!.body)).not.toContain('Okonkwo');
  });
  test.each([['before', 1], ['after', 2]])('linked records were left out again %s the card was answered', async (_, stage) => {
    const name = 'Zephyrine Okonkwo';
    const own = await town('google', [() => asks('google', [ask(`Do you mean ${name}?`, [name, 'Somebody else'])], 1), () => says('google', 'Fine.')], { asShipped: true });
    const secret = own.store.createCollection({ name: 'Private circle', fields: [{ key: 'title', label: 'Title', type: 'text' }] }).id;
    own.add(secret, { title: name });
    own.add(own.places, { title: 'Old lighthouse', about: `Its lamp is cleaned by [[${name}]].` });
    const chat = await own.open({ kind: 'collections', ids: [own.places] });
    await own.request(`/api/chat/${chat}`, { linked: true }, 'PATCH');
    expect(code(await own.ask(chat, 'Who cleans the lamp of the old lighthouse?'))).toBe('done');
    const card = (await own.detail(chat)).turns[0]!.activity!.ask!;
    expect(card).toBeDefined();
    const picks: AskPick[] = [{ picked: [0] }], message = answerText(card, picks, 'en');
    if (stage === 2) expect(code(await own.ask(chat, message, undefined, { answers: picks, locale: 'en' }))).toBe('done');
    await own.request(`/api/chat/${chat}`, { linked: false }, 'PATCH');
    expect((await own.detail(chat)).turns[0]!.activity!.ask).toBeUndefined();
    const before = own.calls.length;
    if (stage === 1) {
      await expect(own.ask(chat, message, undefined, { answers: picks, locale: 'en' })).rejects.toMatchObject({ code: 'chat_ask_closed' });
      expect(own.calls).toHaveLength(before);
    }
    expect(code(await own.ask(chat, 'And the old lighthouse?'))).toBe('done');
    const sent = spoken(own.calls.at(-1)!.body);
    expect(sent).toContain('Its lamp is cleaned by');
    expect(sent).not.toContain('Okonkwo');
  });
  test('a title that a model wrote on a card is not one that the person said', async () => {
    const name = 'Zephyrine Okonkwo';
    const own = await town('google', [() => asks('google', [ask('Whom do you mean?', [name, 'Somebody else'])], 1), () => says('google', 'Fine.')], { asShipped: true });
    const secret = own.store.createCollection({ name: 'Private circle', fields: [{ key: 'title', label: 'Title', type: 'text' }] }).id;
    own.add(secret, { title: name });
    own.add(own.places, { title: 'Old lighthouse', about: `Its lamp is cleaned by [[${name}]].` });
    const chat = await own.open({ kind: 'collections', ids: [own.places] });
    await own.ask(chat, 'Who cleans the lamp?');
    const card = (await own.detail(chat)).turns[0]!.activity!.ask!, picks: AskPick[] = [{ picked: [0] }];
    let running: unknown;
    expect(code(await own.ask(chat, answerText(card, picks, 'en'), async () => { running ??= await own.request('/api/answers'); }, { answers: picks, locale: 'en' }))).toBe('done');
    // Another page that finds this answer knows that it is one to a card.
    expect(running).toMatchObject([{ chat, answers: picks }]);
    expect(code(await own.ask(chat, 'What about the old lighthouse?'))).toBe('done');
    for (const { body } of own.calls) expect(spoken(body)).not.toContain(`[[${name}]]`);
    // Control: once the person says the name, it stays.
    expect(code(await own.ask(chat, `Does ${name} clean the old lighthouse?`))).toBe('done');
    expect(own.calls.map(({ body }) => spoken(body)).join('\n')).toContain(`[[${name}]]`);
  });
  test('an answer to a card goes out once, without a first message about words that a model wrote', async () => {
    const first = (body: Record<string, unknown>) => spoken(body).includes('Name what has to be looked up for it');
    let round = 0;
    const own = await town('google', [async ({ body }) => {
      if (first(body)) return says('google', 'the lamp');
      if (++round === 1) return asks('google', [ask('Which lamp do you mean?', ['The one at the pier', 'Another one'])], 1);
      // Long enough for a first message to come.
      await Bun.sleep(2_500);
      return says('google', 'Fine.');
    }], { asShipped: true });
    const chat = await own.open();
    await own.ask(chat, 'Who cleans the lamp?', undefined, { opening: true });
    const picks: AskPick[] = [{ picked: [0] }], message = answerText((await own.detail(chat)).turns[0]!.activity!.ask!, picks, 'en');
    const before = own.calls.length;
    expect(code(await own.ask(chat, message, undefined, { answers: picks, locale: 'en', opening: true }))).toBe('done');
    expect(own.calls.length).toBe(before + 1);
    expect((await own.detail(chat)).turns.at(-1)!.activity!.opening).toBeUndefined();
    // Control: an ordinary message has one.
    await own.ask(chat, 'What about the lamp at the pier?', undefined, { opening: true });
    expect(own.calls.slice(before + 1).filter(({ body }) => first(body))).toHaveLength(1);
  });
  test('the name of the chat, which a model can have written, is in no request and lets no title through', async () => {
    const name = 'Zephyrine Okonkwo';
    const own = await town('google', [() => asks('google', [ask('Which lamp do you mean?', ['The one at the pier', 'Another one'])], 1), () => says('google', 'Fine.')], { asShipped: true });
    const secret = own.store.createCollection({ name: 'Private circle', fields: [{ key: 'title', label: 'Title', type: 'text' }] }).id;
    own.add(secret, { title: name });
    own.add(own.places, { title: 'Old lighthouse', about: `Its lamp is cleaned by [[${name}]].` });
    const chat = await own.open({ kind: 'collections', ids: [own.places] });
    await own.ask(chat, 'Who cleans the lamp?');
    await own.request(`/api/chat/${chat}`, { title: `Lamps of ${name}` }, 'PATCH');
    const { thread, turns } = await own.detail(chat);
    expect(thread.title).toBe(`Lamps of ${name}`);
    const picks: AskPick[] = [{ picked: [0] }];
    expect(code(await own.ask(chat, answerText(turns[0]!.activity!.ask!, picks, 'en'), undefined, { answers: picks, locale: 'en' }))).toBe('done');
    expect(code(await own.ask(chat, 'What about the old lighthouse?'))).toBe('done');
    expect(own.calls.length).toBeGreaterThan(2);
    const said = own.calls.map(({ body }) => spoken(body)).join('\n');
    expect(said).toContain('Its lamp is cleaned by');
    expect(said).not.toContain('Okonkwo');
  });
  test('the record was deleted in the ordinary way after the card came', async () => {
    const { own, chat, card, id } = await start();
    own.store.deleteRecord(id);
    const before = own.calls.length;
    const shown = (await own.detail(chat)).turns[0]!.activity!.ask;
    let end = '';
    try { end = code(await own.ask(chat, answerText(card, [{}], 'en'), undefined, { answers: [{}], locale: 'en' })); } catch (error) { end = (error as { code: string }).code; }
    // Neither offered nor taken, and nothing leaves.
    expect([shown, end, own.calls.length]).toEqual([undefined, 'chat_ask_closed', before]);
  });
});

describe('organizations named only by the card', () => {
  const run = async (first: string, call: Call, answer: string | AskPick[]) => {
    const own = await town('google', [() => asks('google', [call], 1), () => says('google', 'Fine.')], { asShipped: true });
    for (const [name, goal] of [['Fernlight Studio', 'Paint forty lamps'], ['Kite Trust', 'Teach forty sailors to knit']] as const) own.app.mind.profiles.organizations.create({ name, status: 'active', goals: goal });
    const chat = await own.open();
    expect(code(await own.ask(chat, first))).toBe('done');
    const card = (await own.detail(chat)).turns[0]!.activity!.ask!;
    const end = typeof answer === 'string' ? await own.ask(chat, answer) : await own.ask(chat, answerText(card, answer, 'en'), undefined, { answers: answer, locale: 'en' });
    const sent = spoken(own.calls.at(-1)!.body);
    return { end: code(end), Fernlight: sent.includes('forty lamps'), Kite: sent.includes('forty sailors') };
  };
  const goals = 'What are the goals of my organizations?';
  const about = 'What are the goals of Fernlight Studio?';
  test('No to "only Kite Trust?" does not leave out all but Kite Trust', async () => {
    const card = ask('Do you mean only Kite Trust?');
    const typed = await run(goals, card, 'No');
    const pressed = await run(goals, card, [{ picked: [1] }]);
    expect(pressed).toEqual(typed);
  });
  test('No to "Kite Trust as well?" keeps to Fernlight Studio', async () => {
    const card = ask('Should Kite Trust be in it as well?');
    const typed = await run(about, card, 'No');
    const pressed = await run(about, card, [{ picked: [1] }]);
    expect(pressed.Fernlight).toBe(true);
    expect(pressed.Kite && !typed.Kite).toBe(false);
  });
  test('choosing one of two sends only that one', async () => {
    const card = ask('Fernlight Studio or Kite Trust?', ['Fernlight Studio', 'Kite Trust']);
    const typed = await run(goals, card, 'Fernlight Studio');
    const pressed = await run(goals, card, [{ picked: [0] }]);
    expect(pressed).toEqual(typed);
  });
});

test('a model that only ever asks is stopped, and each request is counted once', async () => {
  let n = 0;
  const own = await town('google', [() => asks('google', [ask(`Which one, ${++n}?`)], n)], { asShipped: true });
  const chat = await own.open();
  await own.ask(chat, 'Can you call the keeper?');
  const first = own.calls.length;
  const events = await own.ask(chat, 'Just do it.');
  expect(own.usage()).toHaveLength(own.calls.length);
  expect(own.calls.length).toBeLessThan(15);
});

test('a changed answer whose reply fails, or which another window overtook, removes nothing', async () => {
  let fail = false;
  let n = 0;
  const own = await town('google', [() => fail ? Response.json({ error: { message: 'no' } }, { status: 500 }) : ++n === 1 ? asks('google', [ask('Do it?')], 1) : says('google', `Reply ${n}`)], { asShipped: true });
  const chat = await own.open();
  await own.ask(chat, 'Plan it');
  const card = (await own.detail(chat)).turns[0]!.activity!.ask!;
  await own.ask(chat, answerText(card, [{ picked: [0] }], 'en'), undefined, { answers: [{ picked: [0] }], locale: 'en' });
  const old = await own.detail(chat);
  await own.ask(chat, 'And then?');
  const replace = old.turns[1]!.id;
  const again = { answers: [{ picked: [1] }], locale: 'en', replace };
  const seen = { scope: old.thread.scope, studio: old.studio, latest: { id: old.turns[1]!.id, createdAt: old.turns[1]!.createdAt } };
  const calls = own.calls.length;
  let stale = '';
  try { await own.ask(chat, answerText(card, [{ picked: [1] }], 'en'), undefined, { ...again, observed: seen }); } catch (error) { stale = (error as { code: string }).code; }
  expect(stale).toBe('chat_stale');
  expect(own.calls.length).toBe(calls);
  fail = true;
  await own.ask(chat, answerText(card, [{ picked: [1] }], 'en'), undefined, again);
  expect((await own.detail(chat)).turns).toHaveLength(3);
});

test('a key typed on a card is treated as one in the message box, and the chat does not keep it', async () => {
  const key = `sk-${'a1'.repeat(16)}`;
  const run = async (card: boolean) => {
    const own = await town('google', [() => asks('google', [{ name: 'ask_person', input: { questions: [{ kind: 'text', question: 'Which code?' }] } }], 1), () => says('google', 'Fine.')], { asShipped: true });
    const chat = await own.open();
    await own.ask(chat, 'Help me plan the week.');
    const asked = (await own.detail(chat)).turns[0]!.activity!.ask!;
    const picks = [{ text: `It is ${key}` }];
    let end = '';
    try { end = code(card ? await own.ask(chat, answerText(asked, picks, 'en'), undefined, { answers: picks, locale: 'en' }) : await own.ask(chat, `It is ${key}`)); } catch (error) { end = (error as { code: string }).code; }
    return { end, sent: own.calls.some(({ body }) => JSON.stringify(body).includes(key)), kept: JSON.stringify(await own.detail(chat)).includes(key) };
  };
  const typed = await run(false);
  expect(typed.kept).toBe(false);
  expect(await run(true)).toEqual(typed);
});

test('with learning on by itself, words on a card change no record, as the card says', async () => {
  const run = (question: string, answers?: AskPick[]) => {
    const at = changesSetup();
    try {
      at.contact('Mai Tran');
      at.place('Harbour Clinic');
      at.learning.saveSettings({ mode: 'auto' });
      const chat = at.chat();
      const before = at.everything();
      const turn = at.chats.append(chat, { question, answer: 'Fine.', sources: [], provider: 'fixture', model: 'small', activity: { mode: 'standard', steps: [], ...(answers && { answers }) } }).turns.at(-1)!;
      at.learning.scan(chat, turn.id, true);
      return { changed: at.everything() !== before, offered: at.learning.list(turn.id).items.map(({ status }) => status) };
    } finally { at.close(); }
  };
  const words = 'Mai Tran works at Harbour Clinic. Remember that the budget is 500 euros.';
  const picks: AskPick[] = [{ text: words }];
  const message = answerText({ questions: [{ kind: 'text', question: 'What should I know?' }] }, picks, 'en');
  // The same message without a card does change records, so this looks at the right thing.
  expect(run(message).changed).toBe(true);
  const card = run(message, picks);
  expect(card.changed).toBe(false);
  expect(card.offered).toContain('proposed');
  // Only a choice: nothing of the person's own.
  const choice: AskPick[] = [{ picked: [0] }];
  const chosen = answerText({ questions: [{ kind: 'single', question: 'Is it so that Mai Tran works at Harbour Clinic?', options: [{ label: 'Remember that Mai Tran works at Harbour Clinic.' }, { label: 'No' }] }] }, choice, 'en');
  expect(run(chosen, choice)).toEqual({ changed: false, offered: [] });
});
