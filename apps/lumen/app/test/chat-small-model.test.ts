// A small model on this computer: every question comes with its own records and all rules at the start.
import { afterEach, expect, test } from 'bun:test';
import { fixedRules } from '../src/generate/ask-rules';
import { GROWS_FROM_BYTES, growsWith } from '../src/generate/request-kind';
import { numberIn, talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const SMALL = { tokens: 32_768, chars: 40_000, reply: 8_192, bytes: 3_300_000_000 };

function town(room: Parameters<typeof talk>[1] = SMALL) {
  const own = talk(cleanup, room);
  const { store } = own.app;
  const text = (key: string, label: string) => ({ key, label, type: 'text' as const });
  const places = store.createCollection({ name: 'Places', fields: [text('title', 'Title'), text('about', 'About')] }).id;
  const people = store.createCollection({ name: 'People', fields: [text('name', 'Name'), text('note', 'Note')] }).id;
  const [mill] = store.createRecords(places, [{ title: 'Copper Mill', about: 'A bakery beside the canal.' },
    ...Array.from({ length: 60 }, (_, n) => ({ title: `Quarry ${n}`, about: `Grey slate number ${n}. ${'Nothing else is known. '.repeat(12)}` }))], 'user').map(({ id }) => id) as [string, ...string[]];
  const [ines] = store.createRecords(people, [{ name: 'Ines Vale', note: 'Bakes rye bread at dawn.' }], 'user').map(({ id }) => id) as [string];
  return { ...own, store, places, people, mill, ines };
}
const local = { provider: 'local' };

test('which models keep earlier records in the conversation', () => {
  expect(growsWith({}, undefined)).toBe(true);
  expect(growsWith({ local: true }, { bytes: GROWS_FROM_BYTES })).toBe(true);
  expect(growsWith({ local: true }, { bytes: GROWS_FROM_BYTES - 1 })).toBe(false);
  // Nobody says how large it is, or what it is loaded with.
  expect(growsWith({ local: true }, {})).toBe(false);
  expect(growsWith({ local: true }, undefined)).toBe(false);
});

test('a small model gets questions and answers as they were, and only the records of this question', async () => {
  const { open, ask } = town();
  const chat = open();
  await ask(chat, 'Who bakes rye bread?', (input) => `Ines Vale does [${numberIn(input, 'Ines Vale')}].`, local);
  const { input, last, turn } = await ask(chat, 'What is Copper Mill?', (input) => `A bakery [${numberIn(input, '"title":"Copper Mill"')}].`, local);
  expect(input.messages.slice(0, -1)).toEqual([{ role: 'user', content: 'Who bakes rye bread?' }, { role: 'assistant', content: 'Ines Vale does [1].' }]);
  expect(last).toContain('A bakery beside the canal.');
  expect(last).not.toContain('The answer above used');
  expect(last).not.toContain('For this question:');
  expect(input.system).toContain('Earlier citation numbers may differ.');
  expect(input.heads).toEqual([0, 0, 0]);
  // The numbers of the answer still open the right records.
  expect(turn.sources.map(({ title }) => title)).toEqual(['Copper Mill']);
  // Nothing says that the chat was shortened, as nothing was.
  expect(turn.activity!.steps.map(({ kind }) => kind as string)).not.toContain('shortened');
});

test('a small model gets five questions at most, and fewer in a short window', async () => {
  for (const [room, most] of [[SMALL, 5], [{ ...SMALL, tokens: 8_192, reply: 2_048 }, 4]] as const) {
    const { open, ask, calls } = town(room);
    const chat = open();
    for (let n = 0; n < 8; n += 1) await ask(chat, `What stands in quarry ${n}?`, `Slate. ${'It is grey and heavy. '.repeat(120)}`, local);
    const { messages } = calls.at(-1)!;
    expect((messages.length - 1) / 2).toBeLessThanOrEqual(most);
    expect(messages.length).toBeGreaterThan(1);
    expect(messages.at(-2)!.content).toStartWith('Slate.');
  }
});

/** The ways a record gets out of reach after it was used. */
const gone: [string, (at: ReturnType<typeof town>, chat: string) => unknown][] = [
  ['deleted', ({ store, ines }) => store.deleteRecord(ines)],
  ['deleted for good', ({ erase, ines }) => erase(ines)],
  ['in a dataset that was deleted', ({ store, people }) => store.deleteCollection(people)],
  ['out of what the chat is about', ({ chats, places }, chat) => chats.update(chat, { scope: { kind: 'collections', ids: [places] } })],
];
const phone = /0912|345|678/;
for (const [what, change] of gone) for (const provider of ['local', 'cloud']) {
  test(`a number that only an answer gave does not reach a ${provider === 'local' ? 'small' : 'cloud'} model again once its record is ${what}`, async () => {
    const at = town();
    at.store.updateRecord(at.ines, { name: 'Ines Vale', note: 'Bakes rye bread at dawn. Phone 0912 345 678.' });
    const chat = at.open();
    const to = { provider };
    await at.ask(chat, 'What is Copper Mill?', (input) => `A bakery [${numberIn(input, '"title":"Copper Mill"')}].`, to);
    // Without a name and without citing, as a small model often answers.
    await at.ask(chat, 'What is the number of the baker?', '0912 345 678.', to);
    // One question and one answer that only repeat it.
    await at.ask(chat, 'Is 0912 345 678 a mobile?', 'Yes.', to);
    await at.ask(chat, 'Which one was it?', 'It is 0912 345 678.', to);
    expect((await at.ask(chat, 'Sure?', 'Yes.', to)).all).toMatch(phone);
    await change(at, chat);
    for (const question of ['What is Copper Mill known for?', 'And what is the number?']) {
      const { all, input } = await at.ask(chat, question, 'Nothing is known.', to);
      expect(all).not.toMatch(phone);
      expect(input.system).not.toMatch(phone);
      // What has nothing to do with it stays, as long as it is one of the last five for a small model.
      if (provider === 'cloud' || question.startsWith('What')) expect(all).toContain('A bakery');
    }
  });
}

test('a number the person said first stays, also when a record that has it is deleted', async () => {
  const { store, ines, open, ask } = town();
  store.updateRecord(ines, { name: 'Ines Vale', note: 'Phone 0912 345 678.' });
  const chat = open();
  await ask(chat, 'Who called me from 0912 345 678?', 'That was the baker.', local);
  store.deleteRecord(ines);
  expect((await ask(chat, 'What is Copper Mill?', 'Yes.', local)).all).toContain('Who called me from 0912 345 678?');
});

test('in a chat from an older version, an answer with a value of a record that was deleted since stays out, and what repeats it', async () => {
  const at = town();
  at.store.updateRecord(at.ines, { name: 'Ines Vale', note: '0912 345 678' });
  const old = async () => {
    const chat = at.open();
    await at.ask(chat, 'What is Copper Mill?', 'A bakery.', local);
    await at.ask(chat, 'What is the number of the baker?', 'It is 0912 345 678.', local);
    await at.ask(chat, 'Is 0912 345 678 a mobile?', 'Yes.', local);
    at.app.db.query("UPDATE chat_turns SET activity = json_remove(activity, '$.given')").run();
    return chat;
  };
  const [first, second] = [await old(), await old()];
  expect((await at.ask(first, 'Sure?', 'Yes.', local)).all).toMatch(phone);
  // Another record still has the same number, so the answer can stay.
  const [twin] = at.store.createRecords(at.people, [{ name: 'Oven desk', note: '0912 345 678' }], 'user');
  at.store.deleteRecord(at.ines);
  expect((await at.ask(second, 'Thanks.', 'Yes.', local)).input.messages.slice(0, -1).map(({ content }) => content)).toContain('It is 0912 345 678.');
  at.store.deleteRecord(twin!.id);
  const { all } = await at.ask(second, 'What is Copper Mill known for?', 'Yes.', local);
  expect(all).not.toMatch(phone);
  expect(all).toContain('A bakery.');
});

for (const provider of ['local', 'cloud']) test(`a question about one organization gets no uncited number of another from before: ${provider}`, async () => {
  const { app, store, open, ask } = town();
  const { organizations } = app.mind.profiles;
  organizations.create({ name: 'Fernlight Studio' });
  organizations.create({ name: 'Kite Trust' });
  const text = (key: string, label: string) => ({ key, label, type: 'text' as const });
  const projects = store.createCollection({ name: 'Projects', fields: [text('title', 'Title'), text('client', 'Client'), text('desk', 'Desk')] }).id;
  store.createRecords(projects, [{ title: 'Museum lamps', client: 'Fernlight Studio', desk: '0912 345 678' }, { title: 'Dragon parade', client: 'Kite Trust', desk: '0700 111 222' }], 'user');
  const chat = open();
  await ask(chat, 'What is the desk number for the lamps?', '0912 345 678.', { provider });
  expect((await ask(chat, 'What does Kite Trust plan?', 'A parade.', { provider })).all).not.toMatch(phone);
  // Asked about everything again, it may be read.
  expect((await ask(chat, 'And the lamps?', 'Yes.', { provider })).all).toMatch(phone);
});

test('a chat can go from a small model to a cloud model and back', async () => {
  const { open, ask } = town();
  const chat = open();
  await ask(chat, 'Who bakes rye bread?', (input) => `Ines Vale does [${numberIn(input, 'Ines Vale')}].`, local);
  const cloud = await ask(chat, 'What is Copper Mill?', (input) => `A bakery [${numberIn(input, '"title":"Copper Mill"')}].`);
  expect(cloud.input.system).toBe(fixedRules('en'));
  // The records of the question before come along now.
  expect(cloud.input.messages[0]!.content).toContain('Bakes rye bread at dawn.');
  const back = await ask(chat, 'And Quarry 7?', 'Slate.', local);
  expect(back.input.messages.slice(0, -1).map(({ content }) => content)).toEqual(['Who bakes rye bread?', 'Ines Vale does [1].', 'What is Copper Mill?', 'A bakery [1].']);
  expect(back.input.system).not.toBe(fixedRules('en'));
});
