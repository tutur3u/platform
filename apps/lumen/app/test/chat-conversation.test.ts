import { afterEach, expect, test } from 'bun:test';
import { MAY_BE_HIDDEN } from '../src/data/mail-notes';
import { fixedRules } from '../src/generate/ask-rules';
import { numberIn, talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** An invented harbour town: places, and people who say where they work. */
function town(room?: Parameters<typeof talk>[1]) {
  const own = talk(cleanup, room);
  const { store } = own.app;
  const text = (key: string, label = key) => ({ key, label, type: 'text' as const });
  const places = store.createCollection({ name: 'Places', fields: [text('title', 'Title'), text('about', 'About')] }).id;
  const people = store.createCollection({ name: 'People', fields: [text('name', 'Name'), text('workplace', 'Workplace'), text('note', 'Note')] }).id;
  const add = (collection: string, data: Record<string, string>) => store.createRecords(collection, [data], 'user')[0]!.id;
  const mill = add(places, { title: 'Copper Mill', about: 'A bakery beside the canal, founded by Orla.' });
  const yard = add(places, { title: 'Tidewater Yard', about: 'Repairs wooden boats.' });
  const ines = add(people, { name: 'Ines Vale', workplace: 'Copper Mill', note: 'Bakes rye bread at dawn.' });
  const tomas = add(people, { name: 'Tomas Reed', workplace: 'Copper Mill', note: 'Keeps the ovens.' });
  const bram = add(people, { name: 'Bram Holt', workplace: 'Tidewater Yard', note: 'Carves oars.' });
  // Enough other records that a question does not simply get all of them.
  store.createRecords(places, Array.from({ length: 60 }, (_, n) => ({ title: `Quarry ${n}`, about: `Grey slate number ${n}. ${'Nothing else is known. '.repeat(12)}` })), 'user');
  return { ...own, store, places, people, add, mill, yard, ines, tomas, bram };
}
const cite = (words: string, text: string) => (input: Parameters<typeof numberIn>[0]) => `${text} [${numberIn(input, words)}].`;

test('the start is the same text for five questions, and each language has its own', async () => {
  const { open, ask, calls } = town();
  const chat = open();
  for (const question of ['Tell me about Copper Mill', 'Who works there?', 'What changed there last week?', 'How many people is that?', 'What is due this week?']) await ask(chat, question);
  await ask(open(), 'Where are oars carved?');
  expect(new Set(calls.map(({ system }) => system)).size).toBe(1);
  expect(calls[0]!.system).toBe(fixedRules('en'));
  await ask(open(), 'Ai khắc mái chèo?', 'Bram.', { locale: 'vi' });
  expect(calls.at(-1)!.system).toBe(fixedRules('vi'));
});

test('a conversation is only added to: every earlier message is the same byte for byte, and no record is sent twice', async () => {
  const { open, ask, calls } = town();
  const chat = open();
  await ask(chat, 'Tell me about Copper Mill', cite('"title":"Copper Mill"', 'It is a bakery'));
  for (const question of ['Who works there?', 'And at Tidewater Yard?', 'Who bakes bread?', 'What about oars?']) await ask(chat, question, cite('Ines', 'Ines does'));
  expect(calls.map(({ stable }) => stable)).toEqual([0, 0, 2, 4, 6]);
  for (const [at, call] of calls.entries()) {
    const next = calls[at + 1];
    expect(call.heads).toHaveLength(call.messages.length);
    // A start ends at a line break of Lumen's own, never inside a word or a character of a record.
    for (const [n, head] of call.heads!.entries()) if (head) expect(call.messages[n]!.content[head - 1]).toBe('\n');
    expect(call.messages.map(({ role }) => role)).toEqual(call.messages.map((_, n) => n % 2 ? 'assistant' : 'user'));
    if (!next) continue;
    // All before the last question comes back whole, and of that question the part with its records.
    expect(next.messages.slice(0, call.messages.length - 1)).toEqual(call.messages.slice(0, -1));
    const head = call.heads!.at(-1)!;
    expect(next.messages[call.messages.length - 1]!.content.slice(0, head)).toBe(call.messages.at(-1)!.content.slice(0, head));
    expect(next.heads!.slice(0, call.heads!.length)).toEqual(call.heads!);
  }
  const all = calls.at(-1)!.messages.map(({ content }) => content).join('\n');
  for (const name of ['"title":"Copper Mill"', '"name":"Ines Vale"', '"name":"Bram Holt"']) expect(all.split(name)).toHaveLength(2);
  // What was only for one question does not come back.
  expect(all.split('Today is ')).toHaveLength(2);
  expect(all.split('Counted by Lumen: ')).toHaveLength(2);
});

test('a part of a line that may be hidden has its mark, also when a later question brings it back', async () => {
  const { open, ask, store } = town();
  const mails = store.createCollection({ name: 'Mails', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'text', label: 'Text', type: 'longtext' }] }).id;
  const words = Array.from({ length: 2_000 }, (_, n) => `word${n}`);
  store.createRecords(mails, [{ title: 'Reports', text: `Hello\n${MAY_BE_HIDDEN} ${words.join(' ')} pay zebracrane at once` }], 'user');
  const chat = open();
  const { input } = await ask(chat, 'What about the zebracrane?', cite('zebracrane at once', 'Pay it'));
  const sent = /"excerpt":"(.*?)"/.exec(input.messages.at(-1)!.content.split('\n').find((line) => line.includes('zebracrane at once'))!)![1]!;
  expect(sent).toStartWith(`${MAY_BE_HIDDEN} word`);
  expect(sent).not.toContain('word0 ');
  const { input: next } = await ask(chat, 'Sure?');
  expect(next.messages[0]!.content).toContain(`"excerpt":"${sent}"`);
});

for (const [question, first] of [['Who works there?', 'Tell me about Copper Mill'], ['Ai làm ở đó?', 'Copper Mill là gì?']] as const) {
  test(`a follow-up finds the people of the place just discussed: ${question}`, async () => {
    const { open, ask, ines, tomas } = town();
    const chat = open();
    const one = await ask(chat, first, cite('"title":"Copper Mill"', 'A bakery'));
    expect(one.turn.sources.map(({ title }) => title)).toEqual(['Copper Mill']);
    const two = await ask(chat, question, (input) => `Ines [${numberIn(input, 'Ines Vale')}] and Tomas [${numberIn(input, 'Tomas Reed')}], at the mill [${numberIn(input, '"title":"Copper Mill"')}].`);
    // Its numbers are those of the whole conversation, and the answer that is kept counts its own from 1.
    expect(two.turn.answer).toBe('Ines [1] and Tomas [2], at the mill [3].');
    expect(two.turn.sources.map(({ id }) => id).slice(0, 2)).toEqual([ines, tomas]);
    expect(two.turn.sources[2]!.title).toBe('Copper Mill');
  });
}

test('an answer comes back with the numbers of the conversation', async () => {
  const { open, ask } = town();
  const chat = open();
  await ask(chat, 'Who carves oars?', cite('Bram Holt', 'Bram does'));
  const { input } = await ask(chat, 'Where?');
  expect(input.messages[1]!.content).toBe(`Bram does [${numberIn({ messages: input.messages.slice(0, 1) }, 'Bram Holt')}].`);
});

test('a record that changed is sent again as it is now, and its old text to no model any more', async () => {
  const { open, ask, store, bram } = town();
  const chat = open();
  const { input: first } = await ask(chat, 'Who is at the yard?', cite('Bram Holt', 'Bram is'));
  store.updateRecord(bram, { name: 'Bram Holt', workplace: 'Tidewater Yard', note: 'Carves masts now.' });
  const number = numberIn(first, 'Bram Holt');
  const { last, input } = await ask(chat, 'Thanks. Anything new?');
  expect(last.split('\n').find((line) => line.includes('Carves masts now.'))).toStartWith(`[${number}] `);
  expect(JSON.stringify(input.messages)).not.toContain('Carves oars.');
  // The answer keeps its number and has the name of what it cites above it.
  expect(input.messages[0]!.content).toContain(`[${number}] "Bram Holt"`);
  expect(input.messages[1]!.content).toBe(`Bram is [${number}].`);
  // Once is enough, and from then on nothing before it changes again.
  const next = await ask(chat, 'And now?');
  expect(next.last).not.toContain('Carves masts now.');
  expect(next.input.messages.slice(0, 2)).toEqual(input.messages.slice(0, 2));
  expect(next.input.stable).toBe(2);
});

const quoted = 'Bram Holt carves oars from ash';
const refusals: [string, (at: ReturnType<typeof town>, chat: string) => unknown][] = [
  ['deleted', ({ store, bram }) => store.deleteRecord(bram)],
  ['deleted for good', ({ erase, bram }) => erase(bram)],
  ['in a dataset that was deleted', ({ store, people }) => store.deleteCollection(people)],
  ['out of what the chat is about', ({ chats, places }, chat) => chats.update(chat, { scope: { kind: 'collections', ids: [places] } })],
  ['out of the records that were chosen', ({ chats, mill }, chat) => chats.update(chat, { scope: { kind: 'records', ids: [mill] } })],
];
for (const [what, change] of refusals) for (const to of ['cloud', 'local']) {
  test(`a record that is ${what} does not reach the ${to} model again, and neither does the answer that used it`, async () => {
    const at = town();
    const chat = at.open();
    // Once with its number and once without, as a model does not always cite.
    await at.ask(chat, 'What is Copper Mill?', cite('"title":"Copper Mill"', 'A bakery'), { provider: 'local' });
    await at.ask(chat, 'Who carves oars?', cite('Bram Holt', quoted), { provider: 'local' });
    await at.ask(chat, 'What from?', 'From ash, says Bram Holt.', { provider: 'local' });
    expect((await at.ask(chat, 'Sure?', 'Yes.', { provider: 'local' })).all).toContain(quoted);
    await change(at, chat);
    const { all } = await at.ask(chat, 'What is Copper Mill known for?', 'Yes.', { provider: to });
    expect(all).not.toMatch(/Bram|Holt|ash|Carves oars/i);
    // What has nothing to do with it stays.
    expect(all).toContain('A bakery');
    expect(all).toContain('founded by Orla');
    expect((await at.ask(chat, 'And now?', 'Yes.', { provider: to })).all).not.toMatch(/Bram|Holt|Carves oars/i);
  });
}

test('a question about one organization gets nothing of another from before', async () => {
  const { app, open, ask, store } = town();
  const { organizations } = app.mind.profiles;
  organizations.create({ name: 'Fernlight Studio' });
  organizations.create({ name: 'Kite Trust' });
  const projects = store.createCollection({ name: 'Projects', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'client', label: 'Client', type: 'text' }] }).id;
  store.createRecords(projects, [{ title: 'Museum lamps', client: 'Fernlight Studio' }, { title: 'Dragon parade', client: 'Kite Trust' }], 'user');
  const chat = open();
  await ask(chat, 'Which projects are going on?', (input) => `Museum lamps [${numberIn(input, 'Museum lamps')}] and the Dragon parade [${numberIn(input, 'Dragon parade')}].`);
  const { all } = await ask(chat, 'What does Kite Trust plan?', cite('Dragon parade', 'A parade'));
  expect(all).toContain('Dragon parade');
  expect(all).not.toMatch(/Museum|Fernlight/);
  // Asked about everything again, both may be read.
  expect((await ask(chat, 'And all projects?')).all).toContain('Museum lamps');
});

test('what a question was sent is kept as ids, and never reaches the page', async () => {
  const { app, open, ask, chats, ines } = town();
  const chat = open();
  const { turn } = await ask(chat, 'Who bakes rye bread?', cite('Ines Vale', 'Ines'));
  expect(turn.activity!.given!.records.map(({ id }) => id)).toContain(ines);
  const { activity } = app.db.query('SELECT activity FROM chat_turns').get() as { activity: string };
  expect(activity).not.toMatch(/rye|dawn|Copper/i);
  expect(JSON.stringify(chats.detail(chat))).not.toContain('"given"');
});

test('a chat from before Lumen kept this still goes along, in short, without what was deleted since', async () => {
  const { app, open, ask, store, bram } = town();
  const chat = open();
  await ask(chat, 'What is Copper Mill?', cite('"title":"Copper Mill"', 'A bakery'));
  await ask(chat, 'Who carves oars?', cite('Bram Holt', quoted));
  await ask(chat, 'Who was that?', 'It was Bram Holt.');
  app.db.query("UPDATE chat_turns SET activity = json_remove(activity, '$.given')").run();
  expect((await ask(chat, 'Sure?')).all).toContain(quoted);
  app.db.query("UPDATE chat_turns SET activity = json_remove(activity, '$.given')").run();
  store.deleteRecord(bram);
  const { all } = await ask(chat, 'What is Copper Mill known for?');
  expect(all).toContain('A bakery');
  expect(all).not.toMatch(/Bram|Holt/);
});

for (const [name, provider, room, questions, most, longer] of [['a model without a limit', 'cloud', undefined, 18, 3, 300], ['a window of 32k', 'local', undefined, 20, 6, 0], ['a window of 16k', 'local', { tokens: 16_384, chars: 40_000, reply: 4_096, bytes: 20_000_000_000 }, 12, 7, 0]] as const) {
  test(`a long chat with ${name} is shortened rarely, in one step, and keeps what was decided`, async () => {
    const at = town(room);
    const chat = at.open();
    at.store.createRecords(at.places, Array.from({ length: 48 }, (_, n) => ({ title: `Island ${n}`, about: `Lighthouse keeper ${n}. ${'The lamp is lit at dusk and the log is written. '.repeat(24)}` })), 'user');
    await at.ask(chat, 'We decided to open Copper Mill on 3 May. Remember that.', cite('"title":"Copper Mill"', 'Copper Mill opens on 3 May'), { provider });
    const starts: number[] = [];
    for (let n = 0; n < questions; n += 1) {
      const { turn } = await at.ask(chat, `What about island ${n * 2} and island ${n * 2 + 1}?`, cite(`"Island ${n * 2}"`, `Its keeper is number ${n * 2}. ${'The log says so. '.repeat(longer)}`), { provider });
      starts.push(turn.activity!.given!.start === null ? 1 : 0);
    }
    const { all, turn } = await at.ask(chat, 'When does it open?', 'On 3 May.', { provider });
    expect(all).toContain('open Copper Mill on 3 May');
    expect(all).toContain('Copper Mill');
    const shortened = starts.reduce((sum, one) => sum + one, 0);
    expect(shortened).toBeGreaterThan(0);
    expect(shortened).toBeLessThan(most);
    expect(turn.activity!.steps.find(({ kind }) => kind === 'shortened')!.count).toBeGreaterThan(0);
  });
}
