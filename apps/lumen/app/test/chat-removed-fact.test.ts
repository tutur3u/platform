// A fact that was removed goes to no model again, and what the person said themselves stays, unless it repeats that fact.
import { afterEach, describe, expect, test } from 'bun:test';
import { Facts } from '../src/facts/service';
import { numberIn, talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

const SMALL = { tokens: 32_768, chars: 40_000, reply: 8_192, bytes: 3_300_000_000 };
/** An invented crew, and enough else that a question does not get everything. */
function crew(provider = 'cloud', room?: typeof SMALL) {
  const own = talk(cleanup, room);
  const { store, db } = own.app;
  const text = (key: string, label: string) => ({ key, label, type: 'text' as const });
  const people = store.createCollection({ name: 'Crew', fields: [text('name', 'Name'), text('skill', 'Skill')] }).id;
  const ines = store.createRecords(people, [{ name: 'Ines Vale', skill: 'Bakes.' }], 'user')[0]!.id;
  store.createRecords(people, Array.from({ length: 60 }, (_, n) => ({ name: `Quarry ${n}`, skill: `Grey slate number ${n}. ${'Nothing else is known. '.repeat(12)}` })), 'user');
  const facts = new Facts(store);
  const remove = (value: string) => {
    const row = db.query("SELECT id, updated_at AS seen FROM facts WHERE value = ? AND state = 'current'").get(value) as { id: string; seen: number };
    facts.act(row.id, { action: 'remove', seen: row.seen });
  };
  const ask = async (chat: string, question: string, answer: Parameters<typeof own.ask>[2] = 'Yes.') => (await own.ask(chat, question, answer, { provider })).all;
  const marks = () => (db.query("SELECT json_extract(activity, '$.unread') AS unread, json_type(activity, '$.held') AS held FROM chat_turns ORDER BY created_at, seq").all() as { unread: unknown; held: unknown }[]).map(({ unread, held }) => held ? 'held' : unread ?? 'none');
  return { ...own, store, db, ines, facts, remove, ask, marks, add: (label: string, value: string) => facts.add(ines, { label, value }) };
}
const bakes = (input: Parameters<typeof numberIn>[0]) => `She bakes [${numberIn(input, 'Ines Vale')}].`;

for (const [kind, provider, room] of [['cloud', 'cloud', undefined], ['small', 'local', SMALL]] as const) describe(kind, () => {
  test('a sentence of the person that only shares a word with the fact stays', async () => {
    const at = crew(provider, room);
    at.add('Note', 'Prefers the old harbour in June');
    const chat = at.open();
    await at.ask(chat, 'We hold the regatta at the harbour. Remember that.', 'Noted.');
    await at.ask(chat, 'What does Ines Vale do?', bakes);
    await at.ask(chat, 'Who sails in the harbour?', 'Bram.');
    at.remove('Prefers the old harbour in June');
    expect(at.marks()).toEqual(['none', 'none', 'none']);
    const all = await at.ask(chat, 'Where is the regatta?');
    expect(all).toContain('We hold the regatta at the harbour. Remember that.');
    expect(all).toContain('Who sails in the harbour?');
    expect(all).not.toContain('Prefers');
  });

  test('a short number of something else stays, and one that says what it is of goes', async () => {
    const at = crew(provider, room);
    const chat = at.open();
    await at.ask(chat, 'We need 12 boats for the regatta.', 'Noted.');
    await at.ask(chat, 'Has Ines Vale got berth 12?', 'She has it.');
    // As a chat of an older build, of which nothing says what it was sent.
    const old = at.open();
    await at.ask(old, 'Bring 12 chairs.', 'Noted.');
    await at.ask(old, 'Berth 12 is taken, right?', 'Right.');
    at.db.query("UPDATE chat_turns SET activity = json_remove(activity, '$.given') WHERE thread_id = ?").run(old);
    at.add('Berth', '12');
    at.remove('12');
    expect(at.marks()).toEqual(['none', 1, 'none', 1]);
    expect(await at.ask(chat, 'And now?')).toContain('We need 12 boats');
    const all = await at.ask(old, 'And now?');
    expect(all).toContain('Bring 12 chairs.');
    expect(all).not.toContain('Berth 12');
  });

  test('a question that repeats the fact goes, whoever said it first and however it is written', async () => {
    for (const [value, question] of [
      ['Allergic to walnuts', 'Ines Vale is allergic to walnuts, remember that.'], ['Allergic to walnuts', 'WALNUTS make her ALLERGIC, right?'],
      ['Dị ứng với hạt óc chó', 'Chị ấy dị ứng với hạt óc chó, nhớ nhé.'], ['walnuts', 'Why no walnuts?'],
      ['Door code 7741', 'Is 77 41 the one for the shed?'], ['0912 345 678', 'Is it 0912.345.678?'],
    ] as const) {
      const at = crew(provider, room);
      const chat = at.open();
      await at.ask(chat, 'What does Ines Vale do?', bakes);
      await at.ask(chat, question, 'Noted.');
      at.add('Note', value);
      at.remove(value);
      expect([question, ...at.marks()]).toEqual([question, 'none', 1]);
      expect(await at.ask(chat, 'And now?')).not.toContain(question);
    }
  });

  test('a word that came from an answer is held back, and the same fact lets it go again', async () => {
    const at = crew(provider, room);
    at.add('Food', 'Allergic to walnuts');
    const chat = at.open();
    await at.ask(chat, 'What must Ines Vale not eat?', (input) => `No walnuts [${numberIn(input, 'Ines Vale')}].`);
    await at.ask(chat, 'Why no walnuts at the supper?', 'Someone gets ill.');
    at.remove('Allergic to walnuts');
    expect(at.marks()).toEqual(['answer', 'held']);
    for (const where of [chat, at.open()]) expect(await at.ask(where, 'What about the supper?')).not.toContain('walnuts');
    // Neither another fact with the same word nor the same words about somebody else lets it go.
    at.add('Shop', 'Buys walnuts in bulk');
    at.facts.add((at.db.query("SELECT id FROM records WHERE json_extract(data, '$.name') = 'Quarry 3'").get() as { id: string }).id, { label: 'Food', value: 'Allergic to walnuts' });
    expect(at.marks().slice(0, 2)).toEqual(['answer', 'held']);
    at.add('Food', 'Allergic to walnuts');
    expect(at.marks().slice(0, 2)).toEqual(['answer', 'none']);
    expect(await at.ask(chat, 'And now?')).toContain('Why no walnuts at the supper?');
  });
});

test('a question held back for two facts waits for both, and nothing lets it go once the record is deleted for good', async () => {
  const at = crew();
  at.add('Food', 'Allergic to walnuts');
  at.add('Shop', 'Never sells walnuts');
  const chat = at.open();
  await at.ask(chat, 'What must Ines Vale not eat?', (input) => `No walnuts [${numberIn(input, 'Ines Vale')}].`);
  await at.ask(chat, 'Why no walnuts at the supper?', 'Someone gets ill.');
  // While one fact still says the word, it is no secret.
  at.remove('Allergic to walnuts');
  expect(at.marks()).toEqual(['none', 'none']);
  at.remove('Never sells walnuts');
  expect(at.marks()).toEqual(['answer', 'held']);
  const held = () => (at.db.query("SELECT json_extract(activity, '$.held') AS held FROM chat_turns ORDER BY seq DESC LIMIT 1").get() as { held: string | null }).held;
  // Only a few characters say which fact it was, and the page never gets them.
  expect(JSON.parse(held()!)).toEqual({ facts: [expect.stringMatching(/^[\da-f]{4}$/)], answer: false });
  expect(JSON.stringify(at.chats.detail(chat))).not.toContain('"held"');
  at.db.query("UPDATE chat_turns SET activity = json_insert(activity, '$.held.facts[#]', 'beef') WHERE json_type(activity, '$.held') = 'object'").run();
  at.add('Shop', 'Never sells walnuts');
  expect(at.marks()).toEqual(['answer', 'held']);
  // The value of a record that is deleted for good never comes back.
  await at.erase(at.ines);
  expect(held()).toBeNull();
  expect(at.marks()).toEqual([1, 1]);
  expect(await at.ask(chat, 'And now?')).not.toContain('walnuts');
});

test('a fact that changes a held question into a repeated one ends the hold', async () => {
  const at = crew();
  at.add('Food', 'Allergic to walnuts');
  const chat = at.open();
  await at.ask(chat, 'What must Ines Vale not eat?', (input) => `No walnuts [${numberIn(input, 'Ines Vale')}].`);
  await at.ask(chat, 'Why no walnuts, is it for the lantern supper?', 'Someone gets ill.');
  at.remove('Allergic to walnuts');
  expect(at.marks()).toEqual(['answer', 'held']);
  at.add('Event', 'lantern supper');
  at.remove('lantern supper');
  expect(at.marks()).toEqual(['answer', 1]);
  at.add('Food', 'Allergic to walnuts');
  expect(at.marks()).toEqual(['answer', 1]);
});
