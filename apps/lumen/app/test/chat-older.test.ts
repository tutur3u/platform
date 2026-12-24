import { afterEach, expect, test } from 'bun:test';
import { recordAccess } from '../src/generate/record-access';
import { olderChats } from '../src/mind/older-chats';
import { quickest } from './quickest';
import { numberIn, talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** Invented chats about a harbour festival, with recall on. */
async function festival(recall = true) {
  const at = talk(cleanup);
  at.app.store.setSetting('mind.recall', String(recall));
  const [boats] = at.app.store.createRecords('default-notes', [{ title: 'Boat parade', body: 'Twelve wooden boats with lanterns.' }, { title: 'Bakery list', body: 'Rye and oats.' }], 'user');
  const past = async (question: string, answer: Parameters<typeof at.ask>[2], scope?: Parameters<typeof at.open>[0]) => {
    const chat = at.open(scope);
    const { turn } = await at.ask(chat, question, answer);
    return { chat, turn: turn.id };
  };
  const about = (input: { messages: { role: 'user' | 'assistant'; content: string }[] }) => input.messages.at(-1)!.content.split('From older chats of the user')[1]?.split('\nToday is ')[0] ?? '';
  return { ...at, boats: boats!.id, past, about };
}

test('a new chat finds what was decided in an older one, says which chat, and shows a link to it', async () => {
  const { past, ask, open, about, chats, app } = await festival();
  const { chat } = await past('We moved the lantern parade to Saturday evening, because of the tide.', 'Understood: the lantern parade is on Saturday evening.');
  await past('Which flour do we need?', 'Rye flour.');
  const here = open();
  const { input, turn } = await ask(here, 'When is the lantern parade?', 'On Saturday evening.');
  expect(about(input)).toContain('because of the tide');
  expect(about(input)).not.toContain('flour');
  expect(turn.olderChats).toEqual([{ id: chat, title: chats.get(chat).title }]);
  expect(turn.activity!.steps.find(({ kind }) => kind === 'chats')!.count).toBe(1);
  // Only ids are kept. A chat that was deleted is not named any more.
  const { activity } = app.db.query('SELECT activity FROM chat_turns WHERE id = ?').get(turn.id) as { activity: string };
  expect(activity).toContain(chat);
  expect(activity).not.toMatch(/lantern|tide|Saturday/i);
  chats.remove(chat);
  expect(chats.turns(here).at(-1)!.olderChats).toBeUndefined();
});

test('a follow-up looks for older chats about what the conversation is about', async () => {
  const { past, ask, open, about } = await festival();
  await past('The boat parade costs 900 crowns, paid by the harbour office.', 'Noted.');
  const chat = open();
  await ask(chat, 'What is the boat parade?', (input) => `Twelve boats with lanterns [${numberIn(input, 'Boat parade')}].`);
  expect(about((await ask(chat, 'Who pays for it?')).input)).toContain('paid by the harbour office');
});

test('an old answer brings the part that fits, without its numbers, and at most three go along', async () => {
  const { past, ask, open, about } = await festival();
  await past('Tell me everything about the harbour.', `${'The harbour has a long wall and many ropes. '.repeat(60)}The lantern parade starts at the north pier [1]. ${'Gulls live there. '.repeat(60)}`);
  for (let n = 0; n < 5; n += 1) await past(`Lantern parade idea ${n}`, 'Good.');
  const text = about((await ask(open(), 'Where does the lantern parade start, at the north pier?')).input);
  expect(text).toContain('starts at the north pier.');
  expect(text.split('\n').filter((line) => line.startsWith('{"chat"'))).toHaveLength(3);
  expect(text.length).toBeLessThan(3_000);
});

test('nothing of older chats goes along when recall is off, in a chat about chosen records, or from one', async () => {
  const off = await festival(false);
  await off.past('The lantern parade is on Saturday.', 'Noted.');
  expect(off.about((await off.ask(off.open(), 'When is the lantern parade?')).input)).toBe('');
  const { past, ask, open, about, boats } = await festival();
  await past('The lantern parade is on Sunday, a secret.', 'Noted.', { kind: 'records', ids: [boats] });
  expect(about((await ask(open(), 'When is the lantern parade?')).input)).toBe('');
  await past('The lantern parade is on Saturday.', 'Noted.');
  expect(about((await ask(open({ kind: 'records', ids: [boats] }), 'When is the lantern parade?')).input)).toBe('');
  expect(about((await ask(open(), 'When is the lantern parade?')).input)).toContain('on Saturday');
});

test('a deleted chat is not found', async () => {
  const { past, ask, open, about, chats } = await festival();
  const { chat } = await past('The lantern parade is on Saturday.', 'Noted.');
  chats.remove(chat);
  expect(about((await ask(open(), 'When is the lantern parade?')).input)).toBe('');
});

for (const forGood of [false, true]) test(`an older answer that used a record deleted ${forGood ? 'for good' : 'since'} is not found, nor one that was written with it`, async () => {
  const { app, past, ask, open, about, boats, erase } = await festival();
  await past('What is the boat parade?', (input) => `Twelve wooden boats [${numberIn(input, 'Boat parade')}].`);
  const second = open();
  // This one had the first in front of it and repeats it without a source.
  const { input } = await ask(second, 'Tell me again what the boat parade is like', 'Twelve wooden boats, as we said.');
  expect(about(input)).toContain('Twelve wooden boats');
  if (forGood) await erase(boats); else app.store.deleteRecord(boats);
  expect(about((await ask(open(), 'What is the boat parade?')).input)).not.toMatch(/Twelve|wooden/);
});

test('a question about one organization gets no older chat about another', async () => {
  const { app, past, ask, open, about } = await festival();
  app.mind.profiles.organizations.create({ name: 'Fernlight Studio' });
  app.mind.profiles.organizations.create({ name: 'Kite Trust' });
  await past('Fernlight Studio pays 900 crowns for the lantern parade.', 'Noted.');
  await past('Kite Trust pays 400 crowns for the lantern parade.', 'Noted.');
  const text = about((await ask(open(), 'What does Kite Trust pay for the lantern parade?')).input);
  expect(text).toContain('400 crowns');
  expect(text).not.toMatch(/Fernlight|900/);
});

test('a chat whose title alone names another organization is not told to a question about this one', async () => {
  const { app, past, ask, about, open } = await festival();
  for (const name of ['Fernlight Studio', 'Kite Trust']) app.mind.profiles.organizations.create({ name });
  const { chat } = await past('The lantern parade costs 900 crowns.', 'Noted.');
  const asked = async () => about((await ask(open(), 'What does Kite Trust pay for the lantern parade?')).input);
  app.db.query("UPDATE chat_threads SET title = 'Budget' WHERE id = ?").run(chat);
  expect(await asked()).toContain('900 crowns');
  app.db.query("UPDATE chat_threads SET title = 'Fernlight Studio budget' WHERE id = ?").run(chat);
  expect(await asked()).not.toMatch(/Fernlight|900/);
});

test('it is found among thousands of newer turns, quickly', async () => {
  const { app, past } = await festival();
  const { chat, turn } = await past('We keep the spare lantern key under the blue barrel.', 'Noted.');
  app.db.transaction(() => {
    for (let n = 0; n < 4_000; n += 1) {
      const id = `chat-${Math.floor(n / 20)}`;
      if (n % 20 === 0) app.db.query(`INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, 'Daily', '{"kind":"all"}', 1, 1)`).run(id);
      app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, ?, ?, ?, '[]', 'p', 'm', ?)")
        .run(`turn-${n}`, id, n % 20 + 1, `What about crate ${n}?`, `Crate ${n} is in the shed. ${'It was counted on Monday. '.repeat(20)}`, Date.now() + n);
    }
  })();
  const { ms, result: found } = await quickest(() => olderChats(app.store, { question: 'Where is the spare lantern key?' }, 'none', recordAccess(app.store, { scope: { kind: 'all' }, links: 'all' })));
  expect(ms).toBeLessThan(3_000);
  expect(found.chats).toEqual([{ chat, turn }]);
});
