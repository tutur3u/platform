import { afterEach, beforeEach, expect, test } from 'bun:test';
import { asking, checkAsk, checkPicks, picksSchema } from '../src/chat-asks/check';
import { ASK_REFUSED, ASK_RULES, ASK_TOOL } from '../src/chat-asks/tool';
import { ANSWER_LIMIT, ASK_LIMITS, type AskPick, type AskQuestion, cardOf } from '../src/chat-asks/types';
import { beganWith } from '../src/chat-asks/language';
import { AskSession } from '../src/chat-asks/session';
import { fixedRules, TOOL_RULES } from '../src/generate/ask-rules';
import { limitsText } from '../src/chat-asks/values';
import { answerText, askText } from '../src/chat-asks/words';
import { ownWords } from '../src/chat-changes/words';
import { ChatStore } from '../src/chat/store';
import { type ChatTurn, observedChat } from '../src/chat/types';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { LumenError } from '../src/errors';
import { extractLearning } from '../src/learning/extract';
import type { GenerationService } from '../src/generate/service';
import { ModelCatalog } from '../src/model-catalog/service';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { temporaryHome } from './helpers';

const which = { kind: 'single', question: 'Which Mai do you mean?', options: [{ label: 'Mai Tran', note: 'Harbour Clinic' }, { label: 'Mai Pham' }], recommended: ['mai tran'] };
const days = { kind: 'multiple', question: 'Which days fit?', options: [{ label: 'Monday' }, { label: 'Tuesday' }, { label: 'Friday' }] };
const budget = { kind: 'text', question: 'What is the budget?' };
const outside = { kind: 'yes_no', question: 'Should it be outside?', recommended: ['yes'] };
const call = { questions: [which, days, budget, outside] };
const card = (input: unknown = call) => { const found = checkAsk(input, []); if (found.state !== 'card') throw new Error(found.state); return found.questions; };
const turnWith = (questions?: AskQuestion[], more: object = {}) => ({ id: 'x', question: 'q', answer: 'a', sources: [], provider: 'p', model: 'm', createdAt: 1,
  activity: { mode: 'standard', steps: [], ...(questions && { ask: { questions, tail: 0 } }), ...more } }) as ChatTurn;

test('a sound call becomes a card with the four kinds of question', () => {
  expect(card()).toEqual([
    { kind: 'single', question: which.question, options: [{ label: 'Mai Tran', note: 'Harbour Clinic', recommended: true }, { label: 'Mai Pham' }] },
    { kind: 'multiple', question: days.question, options: days.options },
    { kind: 'text', question: budget.question },
    // It recommended a yes, which a card never does.
    { kind: 'yes_no', question: outside.question },
  ]);
});

test('a faulty call becomes a question in plain text, and one without a question becomes nothing', () => {
  const faulty = [
    { questions: [{ ...which, kind: 'dropdown' }] }, { questions: [{ ...which, options: [{ label: 'Only one' }] }] },
    { questions: [{ ...which, options: [{ label: 'Same' }, { label: 'same ' }] }] }, { questions: [which, which] },
    { questions: Array.from({ length: ASK_LIMITS.questions + 1 }, (_, at) => ({ kind: 'text', question: `Question ${at}?` })) },
    { questions: [{ kind: 'text', question: 'Long '.repeat(80) }] },
    // More to choose than fits into one message.
    { questions: [0, 1, 2].map((n) => ({ kind: 'multiple', question: `Which ${n}?`, options: Array.from({ length: 8 }, (_, at) => ({ label: `${at} ${'x'.repeat(75)}` })) })) },
  ];
  for (const input of faulty) {
    const found = checkAsk(input, []);
    expect(found.state).toBe('text');
    if (found.state !== 'text') continue;
    const stored = asking('', found, 'en');
    expect(stored.ask).toBeUndefined();
    expect(stored.answer.length).toBeGreaterThan(5);
  }
  for (const input of [undefined, null, 'ask', 7, [], {}, { questions: [] }, { questions: [null, 3, { kind: 'text' }] }, { questions: [{ kind: 'text', question: ' \u200b ' }] }]) {
    expect(checkAsk(input, [])).toEqual({ state: 'refused', why: 'empty' });
  }
  const loop: Record<string, unknown> = {};
  loop.questions = loop;
  expect(checkAsk(loop, [])).toEqual({ state: 'refused', why: 'empty' });
});

test('a card shows words only: no link, no picture and no sign that turns text around', () => {
  const [question] = card({ questions: [{ kind: 'single', question: 'Look at ![a](https://evil.example/x.png) [this](https://evil.example)\u202e now?\nSecond line',
    options: [{ label: 'https://evil.example/a' }, { label: '<img src=x onerror=1> **B**' }] }] });
  const all = JSON.stringify(question);
  for (const sign of ['https', '![', '](', '<img', '\u202e', '\\n']) expect(all).not.toContain(sign);
  const text = askText([{ kind: 'single', question: 'Is [x](y) a <b>?', options: [{ label: '# One' }, { label: '1. Two' }] }], 'en');
  expect(text).toContain('\\[x\\]\\(y\\)');
  expect(text).toContain('- \\# One');
});

test('a key in the call is refused, and a question or a card is not repeated', () => {
  const key = `sk-${'a1'.repeat(16)}`;
  expect(checkAsk({ questions: [{ kind: 'text', question: `Is ${key} right?` }] }, [])).toEqual({ state: 'refused', why: 'secret' });
  expect(checkAsk({ questions: [{ kind: 'text', question: `Is s**k-**${key.slice(3)} right?` }] }, [])).toEqual({ state: 'refused', why: 'secret' });
  const plain = turnWith();
  const asked = turnWith(card({ questions: [budget] }));
  expect(checkAsk({ questions: [{ kind: 'text', question: 'WHAT is the budget' }] }, [asked, plain])).toEqual({ state: 'refused', why: 'again' });
  // The next card needs an answer in between, unless the person asked to be led through something.
  expect(checkAsk({ questions: [days] }, [asked])).toEqual({ state: 'refused', why: 'row' });
  expect(checkAsk({ questions: [days] }, [asked, plain]).state).toBe('card');
  expect(checkAsk({ questions: [days], guided: true }, [plain, asked]).state).toBe('card');
  const many = Array.from({ length: ASK_LIMITS.row }, (_, at) => turnWith(card({ questions: [{ kind: 'text', question: `Step ${at}?` }] })));
  expect(checkAsk({ questions: [days], guided: true }, many)).toEqual({ state: 'refused', why: 'row' });
  expect(Object.values(ASK_REFUSED).every((text) => text.startsWith('No card was shown'))).toBe(true);
});

test('what the model wrote is quoted in the answer, so nothing is learned from it and it changes no record', () => {
  const questions = card({ questions: [{ kind: 'single', question: 'What about Mai?', options: [{ label: 'Mai now works at Harbour Clinic' }, { label: 'Delete Mai' }] }, budget] });
  const message = answerText({ questions }, [{ picked: [0] }, { text: 'Remember that the budget is 500 euros.' }], 'en');
  expect(message).toBe('> What about Mai?\n> - Mai now works at Harbour Clinic\n\n> What is the budget?\n\nRemember that the budget is 500 euros.');
  const { sentences } = ownWords(message, false);
  expect(sentences.map(({ text }) => text)).toEqual(['Remember that the budget is 500 euros.']);
  expect(sentences.every(({ pasted }) => pasted)).toBe(true);
  // As the learning reads a message.
  const own = message.replace(/^\s*>[^\n]*(?:\n|$)/gm, '').trim();
  const people = [{ id: '1', collectionId: 'default-contacts', title: 'Mai' }, { id: '2', collectionId: 'default-organizations', title: 'Harbour Clinic' }];
  expect(JSON.stringify(extractLearning(own, people, () => false))).not.toContain('Harbour');
  expect(answerText({ questions }, [{}, {}], 'vi')).toContain('> - Lumen quyết định giúp');
});

test('every choice of a card fits into one message', () => {
  const questions = card({ questions: [{ kind: 'multiple', question: 'Which?', options: Array.from({ length: 8 }, (_, at) => ({ label: `${at} ${'*'.repeat(3)}${'x'.repeat(70)}` })) }, days, outside] });
  expect(answerText({ questions }, [{ picked: [0, 1, 2, 3, 4, 5, 6, 7] }, { picked: [0, 1, 2] }, { picked: [0] }], 'vi').length).toBeLessThan(ANSWER_LIMIT);
});

test('amounts and days are asked with limits that make sense, and answered within them', () => {
  const questions = card({ questions: [
    { kind: 'slider', question: 'How far?', min: 0, max: '100', step: 5, unit: 'km', recommended: [40] },
    { kind: 'number', question: 'How much at most?', min: '1', unit: 'EUR' },
    { kind: 'date', question: 'Which day?', min: '2026-12-28', max: '2027-01-10', recommended: ['2026-12-31'] },
    { kind: 'dates', question: 'From when to when?', recommended: ['2026-12-28', '2026-12-30'] },
  ] });
  expect(questions).toEqual([
    { kind: 'slider', question: 'How far?', min: 0, max: 100, step: 5, unit: 'km', suggested: { value: 40 } },
    { kind: 'number', question: 'How much at most?', min: 1, unit: 'EUR' },
    { kind: 'date', question: 'Which day?', min: '2026-12-28', max: '2027-01-10', suggested: { value: '2026-12-31' } },
    { kind: 'dates', question: 'From when to when?', suggested: { value: '2026-12-28', until: '2026-12-30' } },
  ]);
  expect(cardOf({ questions, tail: 0 })!.questions).toEqual(questions);
  expect(askText(questions, 'en')).toContain('**How far?**\nFrom 0 km to 100 km\n- 40 km (recommended)');
  expect(askText(questions, 'en')).toContain('**Which day?**\nFrom Monday, 28 December 2026 to Sunday, 10 January 2027\n- Thursday, 31 December 2026 (recommended)');
  expect(askText(questions, 'vi')).toContain('- Thứ Năm, ngày 31 tháng 12 năm 2026 (nên chọn)');
  // Nobody has to be told that an amount is not below 0, until they enter one.
  const least: AskQuestion = { kind: 'number', question: 'How much?', min: 0 };
  expect([limitsText(least, 'en'), limitsText({ ...least, max: 90 }, 'en'), limitsText(least, 'en', String, true), limitsText({ ...least, min: 5 }, 'en')]).toEqual(['', 'At most 90', 'At least 0', 'At least 5']);
  const picks: AskPick[] = [{ value: 35 }, { value: 1500.5 }, { value: '2026-12-29' }, { value: '2026-12-28', until: '2026-12-30' }];
  const message = answerText({ questions }, picks, 'en');
  expect(message).toBe('> How far?\n> - 35 km\n\n> How much at most?\n> - 1500.5 EUR\n\n> Which day?\n> - Tuesday, 29 December 2026\n\n> From when to when?\n> - Monday, 28 December 2026 to Wednesday, 30 December 2026');
  expect(checkPicks(picksSchema.parse(picks), turnWith(questions), message)).toEqual(picks);
  expect(answerText({ questions: [{ kind: 'number', question: 'How cold?', unit: '°C' }] }, [{ value: -1.5 }], 'en')).toBe('> How cold?\n> - -1.5 °C');
  const refused: AskPick[] = [{ value: 101 }, { value: -1 }, { value: '35' }, { value: Number.NaN }, { value: 35, until: '2026-12-30' }, { value: 35, text: 'or so' }, { value: 35, picked: [0] }, { until: '2026-12-30' }];
  for (const wrong of refused) {
    const all = [wrong, ...picks.slice(1)];
    expect(() => checkPicks(all, turnWith(questions), answerText({ questions }, all, 'en'))).toThrow();
  }
  for (const wrong of [{ value: '2026-12-30', until: '2026-12-28' }, { value: '2026-02-31' }, { value: 7 }]) {
    const all = [...picks.slice(0, 3), wrong];
    expect(() => checkPicks(all, turnWith(questions), answerText({ questions }, all, 'en'))).toThrow();
  }
  // An amount belongs to a question for one.
  expect(() => checkPicks([{ value: 3 }], turnWith(card({ questions: [which] })), '> Which Mai do you mean?\n> - 3')).toThrow();
});

test('a long question keeps its end, where it asks', () => {
  const question = `${'I found two people called Mai in your records, and both work close to the harbour. '.repeat(2)}Which one helped you?`;
  const text = answerText({ questions: [{ kind: 'text', question }, { kind: 'text', question: 'When?' }, { kind: 'text', question: 'Where?' }, { kind: 'text', question: 'Why?' }] }, [{}, {}, {}, {}], 'en');
  expect(text.split('\n')[0]).toMatch(/^> ….*Which one helped you\?$/);
  expect(answerText({ questions: [{ kind: 'text', question }] }, [{}], 'en')).toContain(question);
});

test('an option that says what the card says itself is left out, and an answer is taken in either language', () => {
  const [question] = card({ questions: [{ ...which, options: [...which.options, { label: 'You decide.' }, { label: 'Ý khác' }] }] });
  expect(question!.options!.map(({ label }) => label)).toEqual(['Mai Tran', 'Mai Pham']);
  const yes = [{ kind: 'yes_no' as const, question: 'Outside?' }];
  for (const locale of ['en', 'vi'] as const) expect(checkPicks([{ picked: [0] }], turnWith(yes), answerText({ questions: yes }, [{ picked: [0] }], locale))).toEqual([{ picked: [0] }]);
});

test('limits that make no sense are left out, and a slider without two ends is a number', () => {
  const [one, two, three, four] = card({ questions: [
    { kind: 'slider', question: 'One?', min: 5 }, { kind: 'number', question: 'Two?', min: 9, max: 3, recommended: ['many'] },
    { kind: 'date', question: 'Three?', min: '2026-02-31', max: 'soon' }, { kind: 'slider', question: 'Four?', min: 0, max: 1_000_000, step: 1, recommended: ['2000000'] },
  ] });
  expect(one).toEqual({ kind: 'number', question: 'One?', min: 5 });
  expect(two).toEqual({ kind: 'number', question: 'Two?' });
  expect(three).toEqual({ kind: 'date', question: 'Three?' });
  expect(four).toEqual({ kind: 'slider', question: 'Four?', min: 0, max: 1_000_000, step: 10_000 });
});

test('a card with a kind only a newer Lumen knows is answered in words, and a damaged one is none', () => {
  expect(cardOf({ questions: [{ kind: 'map', question: 'Where?' }], tail: 4 })).toEqual({ questions: [{ kind: 'text', question: 'Where?' }], tail: 4 });
  expect(cardOf({ questions: [{ kind: 'slider', question: 'How much?', min: 1 }], tail: 4 })).toEqual({ questions: [{ kind: 'text', question: 'How much?' }], tail: 4 });
  for (const damaged of [undefined, null, {}, { questions: [] }, { questions: 'x' }, { questions: [null] }, { questions: [{ kind: 'text' }] }]) expect(cardOf(damaged)).toBeUndefined();
});

test('the tool and its rules say the limits', () => {
  expect(ASK_TOOL.parameters.required).toEqual(['language', 'deletes', 'questions']);
  expect(ASK_TOOL.parameters.properties.questions.items.properties.kind.enum).toEqual(['single', 'multiple', 'text', 'yes_no', 'number', 'slider', 'date', 'dates']);
  expect(ASK_RULES).toContain('never permission');
});

let temp: ReturnType<typeof temporaryHome>;
let store: Store;
let chats: ChatStore;
let thread: string;
let seen: { question: string }[] = [];
const sentWith: boolean[] = [];
const generation = { describe: () => ({ local: false }), ask: async (request: { question: string }) => { seen.push(request); return { answer: 'Done', sources: [] }; } } as unknown as GenerationService;
const changes = { sending: (typed: boolean) => { sentWith.push(typed); return { typed } as never; }, answered: () => {} };
beforeEach(() => {
  temp = temporaryHome();
  store = new Store(openDatabase(':memory:'));
  chats = new ChatStore(store, new UsageStore(store.db, new ModelCatalog(temp.home)));
  thread = chats.create({}).id;
  seen = [];
  sentWith.length = 0;
  const { answer, ask } = asking('I found two people.', { state: 'card', questions: card() }, 'en');
  chats.append(thread, { question: 'Plan a day with Mai', provider: 'fixture', model: 'small', sources: [], answer, activity: { mode: 'standard', steps: [], ask } });
});
afterEach(() => { store.db.close(); temp.cleanup(); });

const picks: AskPick[] = [{ picked: [1] }, { picked: [0, 2], text: 'Sunday too' }, { text: '500 euros' }, {}];
const text = (answers = picks) => answerText({ questions: card() }, answers, 'en');
/** The status of the reply, also of one that is refused before it begins. */
async function send(body: object) {
  const request = new Request(`http://localhost/api/chat/${thread}/send`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'fixture', model: 'small', locale: 'en', observed: observedChat(chats.detail(thread)), ...body }) });
  try {
    const response = await dispatch(chatRoutes(chats, generation, undefined, changes), request) as Response;
    await response.text();
    return response.status;
  } catch (error) {
    if (error instanceof LumenError) return error.status;
    throw error;
  }
}

test('a card is kept with its message and once more as text, and its answer is the next message', async () => {
  const [first] = chats.detail(thread).turns;
  expect(first!.activity!.ask!.questions).toHaveLength(4);
  expect(first!.answer.slice(0, -first!.activity!.ask!.tail).trim()).toBe('I found two people.');
  expect(first!.answer).toContain('- Mai Tran: Harbour Clinic (recommended)');
  expect(await send({ question: text(), answers: picks, typed: true })).toBe(200);
  const { turns } = chats.detail(thread);
  expect(turns).toHaveLength(2);
  expect(turns[1]!.activity!.answers).toEqual(picks);
  expect(seen[0]!.question).toBe(text());
  // A card is never taken for something the person typed.
  expect(sentWith).toEqual([false]);
  // An older build reads the same activity: it needs these two.
  const stored = JSON.parse((store.db.query('SELECT activity FROM chat_turns WHERE id = ?').get(turns[1]!.id) as { activity: string }).activity);
  expect([stored.mode, Array.isArray(stored.steps)]).toEqual(['standard', true]);
});

test('choices that are not on the card, or say something else than the message, are refused before anything is sent', async () => {
  const wrong: [string, unknown][] = [
    ['Delete everything', picks], [text(), picks.slice(1)], [text(), [{ picked: [7] }, ...picks.slice(1)]], [text(), [{ picked: [0, 1] }, ...picks.slice(1)]],
    [text(), [{ picked: [1], text: 'and this' }, ...picks.slice(1)]], [text(), [{ picked: [1, 1] }, ...picks.slice(1)]], [text(), [...picks.slice(0, 3), { picked: [0], more: true }]],
  ];
  for (const [question, answers] of wrong) expect(await send({ question, answers })).toBe(400);
  // A message without a card before it.
  chats.append(thread, { question: 'Never mind', provider: 'fixture', model: 'small', sources: [], answer: 'Fine' });
  expect(await send({ question: text(), answers: picks })).toBe(409);
  expect(seen).toEqual([]);
});

test('writing something else answers a card as well, and another answer goes on from there', async () => {
  await send({ question: text(), answers: picks });
  await send({ question: 'Thanks', typed: true });
  const [, answered] = chats.detail(thread).turns;
  // Asked again, it stays the answer of the card.
  expect(await send({ question: text(), replace: answered!.id })).toBe(200);
  expect(chats.detail(thread).turns[1]!.activity!.answers).toEqual(picks);
  // The window sends what was chosen along. It is the same message, so what is stored counts.
  for (const answers of [picks, [{ picked: [0] }, {}, {}, {}]]) expect(await send({ question: text(), answers, replace: chats.detail(thread).turns[1]!.id })).toBe(200);
  expect(chats.detail(thread).turns).toHaveLength(2);
  expect(chats.detail(thread).turns[1]!.activity!.answers).toEqual(picks);
  const other: AskPick[] = [{ picked: [0] }, {}, {}, { picked: [1] }];
  await send({ question: text(other), answers: other, replace: chats.detail(thread).turns[1]!.id });
  const { turns } = chats.detail(thread);
  expect(turns).toHaveLength(2);
  expect(turns[1]!.activity!.answers).toEqual(other);
  expect(turns[0]!.activity!.ask).toBeDefined();
  await send({ question: 'Forget the card', replace: turns[1]!.id, typed: true });
  expect(chats.detail(thread).turns[1]!.activity!.answers).toBeUndefined();
});

test('a card that may name a deleted record takes no answer any more', async () => {
  const [first] = chats.detail(thread).turns;
  for (const unread of [true, 'answer'] as const) {
    store.db.query('UPDATE chat_turns SET activity = ? WHERE id = ?').run(JSON.stringify({ ...first!.activity, unread }), first!.id);
    expect(chats.detail(thread).turns[0]!.activity!.ask).toBeUndefined();
    expect(await send({ question: text(), answers: picks })).toBe(409);
  }
  expect(seen).toEqual([]);
});

test('a card in another language than the message is not shown, and its text follows the message', () => {
  const vietnamese = { questions: [{ kind: 'number', question: 'Bạn có thể dành ra bao nhiêu tiền mỗi tháng?', min: 5, unit: 'EUR' }] };
  const english = { questions: [{ kind: 'number', question: 'How much can you put aside each month?', min: 5, unit: 'EUR' }] };
  const one = (question: string, ...options: string[]) => ({ questions: [{ kind: options.length ? 'single' : 'yes_no', question, ...(options.length && { options: options.map((label) => ({ label })) }) }] });
  const ask = 'Help me save for a trip and ask me how much I can put aside.';
  const run = (message: string, page: 'en' | 'vi', ...calls: object[]) => {
    const session = new AskSession([], page, message);
    return [...calls.map((call) => session.call('ask_person', call, '', false)!), session.card];
  };
  // The tool is gone after the first one, so not even a right one makes a card any more.
  expect(run(ask, 'en', vietnamese, english)).toEqual(['without', { result: { error: expect.stringContaining('Ask in words') } }, undefined]);
  expect(run(ask, 'en', english)[0]).toEqual({ answer: '**How much can you put aside each month?**\nAt least 5 EUR' });
  expect(run('Giúp tôi tiết kiệm tiền cho chuyến đi, hãy hỏi tôi từng điều một.', 'en', one('Which budget should the whole journey have?', 'Small', 'Large'))[0]).toBe('without');
  expect(run('Giúp tôi tiết kiệm tiền cho chuyến đi, hãy hỏi tôi từng điều một.', 'en', vietnamese)[0]).toEqual({ answer: '**Bạn có thể dành ra bao nhiêu tiền mỗi tháng?**\nÍt nhất 5 EUR' });
  // Languages that nothing here has a list of.
  const guide = 'Guide me step by step to choose a present for my friend. Ask me one thing at a time.';
  for (const card of [one('Quel budget souhaitez-vous prévoir pour le cadeau ?', 'Moins de 20 €', 'Plus de 100 €'), one('Ele aparece no registro. Você quer continuar?'),
    one('¿Cuánto quieres gastar?', 'Poco', 'Mucho'), one('Which one?', 'Something for baking', 'Ein Buch über Brot'), { questions: [{ kind: 'number', question: 'How much each month?', unit: 'đồng' }] }]) expect([card, run(guide, 'en', card)[0]]).toEqual([card, 'without']);
  // Names keep their letters.
  expect(run(guide, 'en', one('Is it for José or for Trần Thu Hà?', 'José', 'Trần Thu Hà'))[0]).toHaveProperty('answer');
  expect(run('Help me choose a place to meet Mai next week.', 'en', one('Is it Đà Nẵng or Huế?', 'Đà Nẵng', 'Huế'))[0]).toHaveProperty('answer');
  // Names in a Vietnamese question do not make it one that may be shown.
  expect(run(guide, 'en', one('Bạn muốn đi Đà Nẵng hay Huế?', 'Đà Nẵng', 'Huế'))[0]).toBe('without');
  // Quoted words are not the person's, and a few words tell no language.
  expect(run('> Bạn thích món quà nào?\n> - Sách\n\nok', 'en', english)[0]).toHaveProperty('answer');
  expect(run('Aide-moi à choisir un cadeau pour mon frère, étape par étape.', 'en', one('Quel budget souhaitez-vous prévoir ?', 'Moins de 20 €', 'Plus de 100 €'))[0]).toHaveProperty('answer');
  // Names in a Vietnamese question do not make it an English one.
  expect(run('Viết một tin nhắn cảm ơn Mai đã giúp tôi hôm qua.', 'vi', one('Bạn muốn nói Mai Tran hay Mai Pham?', 'Mai Tran', 'Mai Pham'))[0]).toHaveProperty('answer');
});

test('the language of an answer to a card is that of a whole sentence of the person, there or before it', () => {
  const said = (question: string, answers?: AskPick[]) => ({ question, ...(answers && { activity: { answers } }) });
  const first = said('Guide me step by step to choose a present for my friend.');
  const wish = 'Từ bây giờ hãy trả lời tôi bằng tiếng Việt, vì mẹ tôi cũng đọc.';
  expect(beganWith([first], '')).toEqual({ text: first.question, turn: first });
  expect(beganWith([first], wish)).toEqual({ text: wish });
  // A title, an address or a few words say nothing about it.
  for (const few of ['Trần Thu Hà', 'Quán Cà Phê Hoa Sữa, Đà Nẵng', 'sách nấu ăn', 'about twenty euros']) expect([few, beganWith([first], few).text]).toEqual([few, first.question]);
  // The wish holds for the cards after it, until the next message.
  const asked = said(`> Which one?\n\n${wish}`, [{ text: wish }]), ticked = said('> Which one?\n> - This', [{ picked: [0] }]), later = said('Now help me with the card.');
  expect(beganWith([first, asked, ticked], '').text).toBe(wish);
  expect(beganWith([first, asked, ticked, later], '').text).toBe(later.question);
  expect(beganWith([], '')).toEqual({ text: '', turn: undefined });
});

test('a card that repeats what the model was told, or comes when something is to be deleted, is not shown', () => {
  const run = (call: object, message = 'Tidy up the record of Osric Fenn.', instructions = fixedRules('en', TOOL_RULES)) => new AskSession([], 'en', message, instructions).call('ask_person', call, '', false);
  const one = (question: string, more: object = {}) => ({ language: 'English', deletes: false, questions: [{ kind: 'yes_no', question }], ...more });
  for (const question of ['What should be different? Lumen may then show the change below it.', 'Lumen itself may show it below your answer.', 'Shall I ask what should be different in your own words?']) expect([question, run(one(question))]).toEqual([question, 'without']);
  // The card a real model made, with the words it had then.
  expect(run(one('What should be different about Osric Fenn’s record? Lumen may offer that change on a card.'), undefined, 'Lumen may offer it on a card. Ask what should be different, and say that Lumen may then offer the change on a card.')).toBe('without');
  // An option and a note say it as well.
  expect(run({ questions: [{ kind: 'single', question: 'Which one?', options: [{ label: 'This one' }, { label: 'Another', note: 'Lumen may then show the change below it' }] }] })).toBe('without');
  for (const question of ['Which Mai do you mean?', 'What should be different about the party this year?', 'How many people work there?', 'How many people work there in total at Copper Mill?', 'What kind of present would you like to focus on for Ines?', 'Is the record of Osric Fenn the one you mean?']) expect([question, run(one(question))]).toEqual([question, { answer: expect.stringContaining(question) }]);
  for (const deletes of [true, 'true']) expect(run(one('Which Osric do you mean?', { deletes }), 'Delete the record of Osric Fenn.')).toBe('without');
  // Something that was left to be filled in is no question either. A name in brackets is one.
  const amount = (question: string, unit?: string) => ({ language: 'English', deletes: false, questions: [{ kind: 'number', question, min: 1, unit }] });
  const which = (...labels: string[]) => ({ language: 'English', deletes: false, questions: [{ kind: 'single', question: 'Which one do you mean?', options: labels.map((label) => ({ label })) }] });
  for (const call of [amount('What is your budget?', '[currency]'), amount('How many [items] do you need?'), amount('What does <name> need?'), amount('How much for {item}?'), which('[Option 1]', '[Option 2]')]) expect([call, run(call)]).toEqual([call, 'without']);
  for (const call of [amount('What is your budget?', 'EUR'), amount('How many do you need [1]?'), amount('Is it < 5 or > 10?'), which('[Draft] Budget', 'Budget')]) expect([call, run(call)]).toEqual([call, { answer: expect.any(String) }]);
  // Whatever the reason was, an answer goes on without the tool only once.
  const wrong = [one('Bạn có thể dành ra bao nhiêu tiền mỗi tháng?'), one('Lumen itself may show it below your answer.'), one('Which Osric do you mean?', { deletes: true })];
  for (const first of wrong) for (const second of wrong) {
    const session = new AskSession([], 'en', 'Tidy up the record of Osric Fenn for me this week.', fixedRules('en', TOOL_RULES));
    expect([first, second].map((call) => session.call('ask_person', call, '', false))).toEqual(['without', { result: { error: expect.stringContaining('Ask in words') } }]);
  }
});
