// Ways an earlier answer can bring back what may not be sent any more that no other test takes.
import { afterEach, expect, test } from 'bun:test';
import { chatTurns } from '../src/chat/given';
import { LEFT_OUT, openConversation } from '../src/generate/conversation';
import { quietTurns } from '../src/generate/quiet-turns';
import { recordAccess } from '../src/generate/record-access';
import { organizationLens } from '../src/profile/lens';
import { numberIn, talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const text = (key: string, label: string) => ({ key, label, type: 'text' as const });

for (const recall of [true, false]) test(`a memory the person chose for the chat is deleted, with Recall ${recall ? 'on' : 'off'}`, async () => {
  const at = talk(cleanup);
  const { store, db } = at.app;
  store.setSetting('mind.recall', String(recall));
  const memory = '00000000-0000-4000-8000-000000000001';
  db.query("INSERT INTO studio_entries (id, kind, title, body, created_at, updated_at, origin) VALUES (?, 'memory', 'Shed', 'The code is 7741.', 1, 1, 'user')").run(memory);
  const chat = at.open();
  // A chat is stored with its first question.
  await at.ask(chat, 'Hello?', 'Hello.');
  db.query('INSERT OR IGNORE INTO studio_chats (thread_id, revision) VALUES (?, lower(hex(randomblob(16))))').run(chat);
  db.query('INSERT INTO studio_selections (thread_id, entry_id) VALUES (?, ?)').run(chat, memory);
  const { turn } = await at.ask(chat, 'What opens it?', 'It is 7741.');
  expect(turn.activity!.recalled!.saved).toEqual([memory]);
  await at.ask(chat, 'Sure?', 'Yes, 7741.');
  db.query("DELETE FROM studio_entries WHERE kind = 'memory'").run();
  const { all } = await at.ask(chat, 'What is Copper Mill?');
  expect(all).not.toContain('7741');
  expect(all).toContain('What opens it?');
});

for (const what of ['renamed', 'deleted', 'taken out of the field, then renamed'] as const) test(`a linked record that was only named is ${what}`, async () => {
  const at = talk(cleanup);
  const { store } = at.app;
  const people = store.createCollection({ name: 'People', fields: [text('name', 'Name')] }).id;
  const plans = store.createCollection({ name: 'Plans', fields: [text('title', 'Title'), { key: 'crew', label: 'Crew', type: 'relation', target: people }] }).id;
  const names = Array.from({ length: 60 }, (_, n) => `Person${String.fromCharCode(97 + n % 26)}${String.fromCharCode(97 + Math.floor(n / 26))} Oduya`);
  const crew = store.createRecords(people, names.map((name) => ({ name })), 'user').map(({ id }) => id);
  const made = store.createRecords(plans, crew.map((id, n) => ({ title: `Workshop ${n}`, crew: id })), 'user').map(({ id }) => id);
  const chat = at.open({ kind: 'collections', ids: [plans] });
  at.chats.update(chat, { linked: true });
  let picked = -1;
  const { turn } = await at.ask(chat, 'Which workshops are there?', (input) => {
    const said = JSON.stringify(input.messages);
    picked = names.findLastIndex((name) => said.includes(name) && !said.includes(`{\\"name\\":\\"${name}`));
    return `There is one with ${names[picked]}.`;
  });
  expect(picked).toBeGreaterThanOrEqual(0);
  expect(turn.activity!.given!.records.map(({ id }) => id)).not.toContain(crew[picked]);
  expect((await at.ask(chat, 'Thanks.')).all).toContain(`There is one with ${names[picked]}`);
  if (what === 'deleted') store.deleteRecord(crew[picked]!);
  else {
    if (what !== 'renamed') store.updateRecord(made[picked]!, { title: `Workshop ${picked}` });
    store.updateRecord(crew[picked]!, { name: 'Maple Quill' });
  }
  expect((await at.ask(chat, 'What is Copper Mill?')).all).not.toContain(names[picked]!.split(' ')[0]!);
});

test('an earlier turn that only says the name of another organization stays out of a question about one', async () => {
  const at = talk(cleanup);
  for (const name of ['Fernlight Studio', 'Kite Trust']) at.app.mind.profiles.organizations.create({ name });
  const chat = at.open();
  await at.ask(chat, 'We agreed on 900 crowns with Fernlight Studio.', 'Noted.');
  expect((await at.ask(chat, 'What is Copper Mill?')).all).toContain('900 crowns');
  expect((await at.ask(chat, 'What does Kite Trust pay?')).all).not.toContain('900 crowns');
});

test('an answer that cites a deleted record goes, also when each of its words stands in another record', async () => {
  const at = talk(cleanup);
  const people = at.app.store.createCollection({ name: 'People', fields: [text('name', 'Name'), text('note', 'Note')] }).id;
  const [ines] = at.app.store.createRecords(people, [{ name: 'Ines Vale', note: 'Has a weak heart since spring.' }, { name: 'Bram Vale', note: 'Heart of the team, weak at chess. Ines knows him.' }], 'user');
  const chat = at.open();
  await at.ask(chat, 'How is she?', (input) => `Her heart is weak [${numberIn(input, '"Ines Vale"')}].`);
  expect((await at.ask(chat, 'Sure?')).all).toContain('heart is weak');
  at.app.store.deleteRecord(ines!.id);
  expect((await at.ask(chat, 'What is Copper Mill?')).all).not.toContain('heart is weak');
});

test('an answer that names another organization stays out of a question about one, and its question stays', async () => {
  const at = talk(cleanup);
  const chat = at.open();
  // Their records are made later, so only the name in the answer says what it is about.
  await at.ask(chat, 'Who owes us money?', 'Fernlight Studio, 900 crowns.');
  for (const name of ['Fernlight Studio', 'Kite Trust']) at.app.mind.profiles.organizations.create({ name });
  expect((await at.ask(chat, 'What is Copper Mill?')).all).toContain('900 crowns');
  const { all } = await at.ask(chat, 'What does Kite Trust pay?');
  expect(all).not.toContain('900 crowns');
  expect(all).toContain('Who owes us money?');
});

/** One person, whose record says a day, and one question about it. */
async function day() {
  const at = talk(cleanup);
  const people = at.app.store.createCollection({ name: 'People', fields: [text('name', 'Name'), { key: 'day', label: 'Day', type: 'date' }] }).id;
  const [ines] = at.app.store.createRecords(people, [{ name: 'Ines Vale', day: '2027-05-03' }], 'user').map(({ id }) => id);
  const chat = at.open();
  await at.ask(chat, 'When is the operation?', 'On 3 May.');
  const lens = organizationLens(at.app.store, '');
  const access = (through?: Parameters<typeof recordAccess>[3]) => recordAccess(at.app.store, { scope: { kind: 'all' }, links: 'all' }, lens, through);
  return { ...at, store: at.app.store, chat, ines: ines!, lens, access };
}

test('a chat from an older version, where only the words say what an answer was about: a day of a deleted record', async () => {
  for (const change of ['deleted', 'changed', 'none'] as const) {
    const at = await day();
    at.store.db.query("UPDATE chat_turns SET activity = NULL, sources = '[]'").run();
    if (change === 'deleted') at.store.deleteRecord(at.ines);
    if (change === 'changed') at.store.updateRecord(at.ines, { name: 'Ines Vale', day: '2027-06-08' });
    expect((await at.ask(at.chat, 'What is Copper Mill?')).all.includes('On 3 May.')).toBe(change === 'none');
  }
});

test('the short form of a long chat has the fixed line too, and what is worked out is not kept once something was written', async () => {
  const at = await day();
  const turns = chatTurns(at.store, at.chat);
  const quiet = quietTurns(at.store, at.access);
  expect(quiet.of(turns, at.access())).toEqual(['none']);
  at.store.deleteRecord(at.ines);
  expect(quiet.of(turns, at.access())).toEqual(['answer']);
  // Seven questions: the first two are only told in short.
  const long = Array.from({ length: 7 }, (_, n) => ({ ...turns[0]!, id: `turn-${n}` }));
  const said = openConversation(at.store, long, { lens: at.lens, access: at.access, quiet });
  said.shorten({ most: 100_000, size: (line) => line.length });
  const [short] = said.texts.filter((line) => line.includes('Earlier in this conversation, in short.'));
  expect(short!.split(`"answer":"${LEFT_OUT}"`)).toHaveLength(3);
  expect(said.texts.join('\n')).not.toContain('On 3 May.');
});
