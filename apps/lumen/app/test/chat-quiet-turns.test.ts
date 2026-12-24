// Values that were deleted, taken out of a record or forgotten do not reach a model through an earlier answer.
import { afterEach, expect, test } from 'bun:test';
import { chatTurns } from '../src/chat/given';
import { openConversation } from '../src/generate/conversation';
import { recordAccess } from '../src/generate/record-access';
import { organizationLens } from '../src/profile/lens';
import { numberIn, talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const SMALL = { tokens: 32_768, chars: 40_000, reply: 8_192, bytes: 3_300_000_000 };

/** An invented harbour: people with a note, and enough other records that a question does not simply get all of them. */
function harbour({ recall = false, room }: { recall?: boolean; room?: Parameters<typeof talk>[1] } = {}) {
  const own = talk(cleanup, room);
  const { store, db } = own.app;
  store.setSetting('mind.recall', String(recall));
  const field = (key: string, label: string) => ({ key, label, type: 'text' as const });
  const people = store.createCollection({ name: 'People', fields: [field('name', 'Name'), field('note', 'Note')] }).id;
  const places = store.createCollection({ name: 'Places', fields: [field('title', 'Title'), field('about', 'About')] }).id;
  const person = (name: string, note: string) => store.createRecords(people, [{ name, note }], 'user')[0]!.id;
  const fill = () => store.createRecords(places, Array.from({ length: 200 }, (_, n) => ({ title: `Quarry ${n}`, about: `Grey slate number ${n}. ${'Nothing else is known. '.repeat(30)}` })), 'user');
  const remember = (id: string, body: string) => db.query("INSERT INTO studio_entries (id, kind, title, body, created_at, updated_at, origin) VALUES (?, 'memory', 'Lantern shed', ?, 1, 1, 'user')").run(id, body);
  const forget = (id: string) => db.query('DELETE FROM studio_entries WHERE id = ?').run(id);
  return { ...own, store, db, people, person, fill, remember, forget };
}
const phone = /0912|345 678/;
const both = [['cloud', undefined], ['local', undefined], ['local', SMALL]] as const;

/** A first chat has a number from its record. A second one repeats it without the record, and a third repeats that one. */
async function chain(repeat = 'It was 0912 345 678.') {
  const at = harbour({ recall: true });
  const ines = at.person('Ines Vale', '0912 345 678');
  const first = at.open();
  const question = 'Which number does Ines Vale have, for the lantern supper?';
  const one = await at.ask(first, question, (input) => `The lantern supper number is 0912 345 678 [${numberIn(input, 'Ines Vale')}].`);
  at.fill();
  const second = at.open();
  const two = await at.ask(second, 'What was the lantern supper number?', repeat);
  expect(two.turn.activity!.recalled!.chats).toEqual([{ chat: first, turn: one.turn.id }]);
  return { ...at, ines, first, second, question, one: one.turn.id, two: two.turn };
}
const changes: [string, (at: Awaited<ReturnType<typeof chain>>) => unknown][] = [
  ['left as it was', () => {}],
  ['deleted', ({ chats, first }) => chats.remove(first)],
  ['tried again', ({ ask, first, question, one }) => ask(first, question, 'Not known.', { replace: one })],
  ['edited', ({ ask, first, one }) => ask(first, 'What is quarry 5?', 'Slate.', { replace: one })],
];
for (const forGood of [false, true]) for (const [what, change] of changes) for (const late of [false, true]) {
  test(`a record is deleted${forGood ? ' for good' : ''}${late ? ', then' : ' after'} the chat its value came from is ${what}: no other chat gives the value to a model`, async () => {
    const at = await chain();
    if (!late) await change(at);
    at.store.deleteRecord(at.ines);
    if (forGood) await at.erase(at.ines);
    if (late) await change(at);
    expect((await at.ask(at.second, 'What is quarry 3?')).all).not.toMatch(phone);
    expect((await at.ask(at.open(), 'What was the lantern supper number?')).all).not.toMatch(phone);
  });
}

test('an answer that says what an older chat said in other words goes when that one may not go along, or was written anew', async () => {
  for (const [change, stays] of [[() => {}, true], [({ store, ines }) => store.deleteRecord(ines), false],
    // Without Recall, so that the new answer does not use the second chat in turn.
    [({ store, ask, first, question, one }) => { store.setSetting('mind.recall', 'false'); return ask(first, question, 'Not known.', { replace: one }); }, false], [({ chats, first }) => chats.remove(first), false]] as [(at: Awaited<ReturnType<typeof chain>>) => unknown, boolean][]) {
    const at = await chain('Ends in seventy-eight.');
    await change(at);
    expect((await at.ask(at.second, 'What is quarry 3?')).all.includes('seventy-eight')).toBe(stays);
  }
});

test('a later answer that repeats what came from an older chat goes with the record behind it', async () => {
  const at = await chain();
  at.store.setSetting('mind.recall', 'false');
  await at.ask(at.second, 'Once more?', 'Sure: 0912 345 678.');
  expect((await at.ask(at.second, 'What is quarry 3?')).all).toContain('Sure: 0912');
  at.store.deleteRecord(at.ines);
  expect((await at.ask(at.second, 'What is quarry 4?')).all).not.toMatch(phone);
});

test('deleting for good marks an answer by the records behind the older one, also when that one is gone already', async () => {
  const at = await chain();
  at.chats.remove(at.first);
  await at.erase(at.ines);
  const { activity } = at.db.query('SELECT activity FROM chat_turns WHERE id = ?').get(at.two.id) as { activity: string };
  expect(JSON.parse(activity).unread).toBe(true);
  expect(activity).not.toContain(at.ines);
});

test('deleting for good also marks an answer that used an older one of which nothing says what it was sent', async () => {
  const at = harbour({ recall: true });
  const ines = at.person('Ines Vale', '0912 345 678');
  const first = at.open();
  await at.ask(first, 'Which number is for the lantern supper?', 'The lantern supper number is 0912 345 678.');
  at.db.query("UPDATE chat_turns SET activity = json_remove(activity, '$.given')").run();
  at.fill();
  const { turn } = await at.ask(at.open(), 'What was the lantern supper number?', 'It was that one.');
  const kept = () => JSON.parse((at.db.query('SELECT activity FROM chat_turns WHERE id = ?').get(turn.id) as { activity: string }).activity);
  expect(kept().recalled).toMatchObject({ chats: [{ chat: first }], records: [] });
  await at.erase(ines);
  expect(kept().unread).toBe(true);
});

test('an answer keeps the ids of the records behind the older one, never their text, and the page does not get them', async () => {
  const at = await chain();
  const stored = (at.db.query('SELECT activity FROM chat_turns WHERE id = ?').get(at.two.id) as { activity: string }).activity;
  expect(JSON.parse(stored).recalled.records).toContain(at.ines);
  expect(stored).not.toMatch(/Ines|Vale|0912/);
  expect(JSON.stringify(at.chats.detail(at.second))).not.toContain(at.ines);
  await at.erase(at.ines);
  expect((at.db.query('SELECT activity FROM chat_turns WHERE id = ?').get(at.two.id) as { activity: string }).activity).not.toContain(at.ines);
});

test('with chats that used each other, a question reads no more than its number of earlier turns explains', async () => {
  const at = harbour({ recall: true });
  const chats = Array.from({ length: 4 }, () => at.open());
  const query = at.db.query.bind(at.db);
  let reads = 0;
  // Every statement counts each time it runs.
  at.db.query = ((sql: string) => new Proxy(query(sql), { get: (statement, key) => {
    const value = Reflect.get(statement, key, statement) as unknown;
    return typeof value !== 'function' ? value : (...given: unknown[]) => { reads += 1; return (value as (...all: unknown[]) => unknown).apply(statement, given); };
  } })) as typeof at.db.query;
  const took: number[] = [];
  for (let n = 0; n < 24; n += 1) {
    reads = 0;
    const { turn } = await at.ask(chats[n % 4]!, `When is the lantern supper, part ${n}?`, `The lantern supper is on evening ${n}.`);
    if (n > 4) expect(turn.activity!.recalled!.chats!.length).toBeGreaterThan(0);
    took.push(reads);
  }
  // Twice the turns take about twice the reads. Before, each older turn was worked out again for every one that used it.
  expect(took[23]!).toBeLessThan(took[11]! * 2.5);
  expect(took[23]!).toBeLessThan(2_500);
});

for (const [provider, room] of both) {
  test(`a value taken out of a record goes to no model again, ${provider}${room ? ', small' : ''}: not with the record, not through an answer, and not into a new chat`, async () => {
    const at = harbour({ recall: true, room });
    const ines = at.person('Ines Vale', 'Baker. Door code 7741.');
    const chat = at.open();
    await at.ask(chat, 'Who is Ines Vale?', (input) => `The baker [${numberIn(input, 'Ines Vale')}].`, { provider });
    await at.ask(chat, 'What is the code of the door?', 'It is 7741.', { provider });
    await at.ask(chat, 'What is the harbour made of?', 'Slate.', { provider });
    at.store.updateRecord(ines, { name: 'Ines Vale', note: 'Baker.' });
    const { all } = await at.ask(chat, 'And what else do we know?', 'Nothing.', { provider });
    expect(all).not.toContain('7741');
    // What does not give the value stays.
    expect(all).toContain('The baker');
    expect(all).toContain('made of');
    expect((await at.ask(at.open(), 'What is the code of the door?', 'Not known.', { provider })).all).not.toContain('7741');
  });
}

test('an answer from before Lumen kept what it sent goes too, when the record it gives a value of was changed', async () => {
  for (const [note, answer] of [['0912 345 678', 'It is 0912345678.'], ['Phone 0912 345 678, mornings.', 'It is 0912 345 678.']] as const) {
    const at = harbour();
    const ines = at.person('Ines Vale', note);
    const chat = at.open();
    await at.ask(chat, 'What is Copper Mill?', 'A bakery.');
    await at.ask(chat, 'What is the number of the baker?', answer);
    at.db.query("UPDATE chat_turns SET activity = json_remove(activity, '$.given')").run();
    expect((await at.ask(chat, 'Sure?')).all).toContain(answer);
    at.db.query("UPDATE chat_turns SET activity = json_remove(activity, '$.given')").run();
    at.store.updateRecord(ines, { name: 'Ines Vale', note: 'Has no phone.' });
    const { all } = await at.ask(chat, 'What is the mill known for?');
    expect(all).not.toMatch(/0912/);
    expect(all).toContain('A bakery.');
  }
});

for (const [what, note, answer, leak] of [
  ['an amount with commas', 'Earns 45300000 a year.', 'It is 45,300,000.', '45,300,000'],
  ['a phone number written together', 'Phone 0912 345 678.', 'It is 0912345678.', '0912345678'],
  ['a phone number in other groups', 'Phone 0912.345.678.', 'It is 09 1234 5678.', '1234'],
  ['a day in words', 'Operation on 2027-05-03.', 'The operation is on 3 May.', '3 May'],
  ['a day in Vietnamese', 'Operation on 2027-05-03.', 'Ca mổ vào ngày 3 tháng 5.', 'tháng 5'],
] as const) test(`${what} is recognised as the value of a record that was deleted`, async () => {
  const at = harbour();
  const ines = at.person('Ines Vale', note);
  const chat = at.open();
  await at.ask(chat, 'What do we know there?', answer);
  expect((await at.ask(chat, 'Sure?')).all).toContain(leak);
  at.store.deleteRecord(ines);
  expect((await at.ask(chat, 'What is Copper Mill?')).all).not.toContain(leak);
});

test('a full name is recognised as a whole, unless a record that is still there has it', async () => {
  for (const again of [false, true]) {
    const at = harbour();
    const gone = at.person('Nguyễn Văn Minh', 'Baker.');
    for (const name of ['Trần Văn Long', 'Nguyễn Thị Hoa', 'Lê Minh', ...(again ? ['Nguyễn Văn Minh'] : [])]) at.person(name, 'Baker.');
    const chat = at.open();
    await at.ask(chat, 'Who should I call?', 'Nguyễn Văn Minh.');
    at.store.deleteRecord(gone);
    expect((await at.ask(chat, 'What is Copper Mill?')).all.includes('"assistant","content":"Nguyễn Văn Minh.')).toBe(again);
  }
});

test('a record that is not there at all any more takes the answers from then on with it', async () => {
  const at = harbour();
  const ines = at.person('Ines Vale', 'Phone 0912 345 678.');
  const chat = at.open();
  await at.ask(chat, 'What is Copper Mill?', 'A bakery.');
  const before = at.db.query('SELECT id, activity FROM chat_turns').all() as { id: string }[];
  await at.ask(chat, 'What is the number of the baker?', '0912 345 678.');
  await at.ask(chat, 'Sure?', 'Yes, 0912 345 678.');
  // As a version of Lumen does that knows nothing of these ids.
  const rows = at.db.query('SELECT id, activity FROM chat_turns').all() as { id: string; activity: string }[];
  await at.erase(ines);
  for (const { id, activity } of rows) at.db.query('UPDATE chat_turns SET activity = ? WHERE id = ?').run(activity, id);
  expect(before).toHaveLength(1);
  expect((await at.ask(chat, 'What is the mill known for?')).all).not.toMatch(phone);
});

test('an answer that used a memory goes when the memory is deleted, and so do those that repeat it', async () => {
  const at = harbour({ recall: true });
  at.remember('m1', 'The lantern shed code is 7741.');
  const chat = at.open();
  await at.ask(chat, 'What is Copper Mill?', 'A bakery.');
  const { turn } = await at.ask(chat, 'What is the lantern shed code?', 'It is 7741.');
  expect(turn.activity!.recalled!.memories).toBe(1);
  expect(JSON.stringify(at.chats.detail(chat))).not.toContain('"saved"');
  await at.ask(chat, 'Sure?', 'Yes, 7741.');
  const other = at.open();
  await at.ask(other, 'What was the lantern shed code?', 'We said 7741.');
  expect((await at.ask(chat, 'Thanks.')).all).toContain('Yes, 7741.');
  at.forget('m1');
  const { all } = await at.ask(chat, 'What else is there?');
  expect(all).not.toContain('7741');
  expect(all).toContain('A bakery.');
  expect((await at.ask(other, 'What else is there?')).all).not.toContain('7741');
  expect((await at.ask(at.open(), 'What is the lantern shed code?')).all).not.toContain('7741');
});

test('the old name of a linked record goes when that record is renamed, and the rest of it stays', async () => {
  const at = harbour();
  const maple = at.person('Maple Oduya', 'Glass.');
  const plans = at.store.createCollection({ name: 'Plans', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'crew', label: 'Crew', type: 'relation', target: at.people }] }).id;
  at.store.createRecords(plans, [{ title: 'Lantern workshop', crew: maple }], 'user');
  const chat = at.open({ kind: 'collections', ids: [plans] });
  // The people are another dataset, so their names only go along when linked records do.
  at.chats.update(chat, { linked: true });
  await at.ask(chat, 'What is planned?', (input) => `A lantern workshop [${numberIn(input, 'Lantern workshop')}].`);
  await at.ask(chat, 'Who is the crew?', 'Maple Oduya.');
  at.store.updateRecord(maple, { name: 'Maple Quill', note: 'Glass.' });
  const { all } = await at.ask(chat, 'Anything else?');
  expect(all).not.toContain('Oduya');
  expect(all).toContain('Maple Quill');
  expect(all).toContain('A lantern workshop');
});

test('a plan that repeats a record deleted while it was written is not used', async () => {
  const at = harbour();
  const ines = at.person('Ines Vale', '0912 345 678');
  let step = 0;
  await at.ask(at.open(), 'What is the number of Ines Vale?', () => { step += 1; if (step === 1) at.store.deleteRecord(ines); return step === 1 ? 'Check that it is 0912 345 678.' : 'Nothing.'; }, { thinking: 'research' });
  expect(step).toBe(2);
  expect(JSON.stringify(at.calls.at(-1))).not.toMatch(phone);
});

test('the name of a cited record that may not be read is not written above an answer, whatever else lets the answer through', async () => {
  const at = harbour();
  const ines = at.person('Ines Vale', 'Bakes rye bread.');
  const chat = at.open();
  await at.ask(chat, 'Who bakes?', (input) => `She does [${numberIn(input, 'Ines Vale')}].`);
  // As in a chat from an older version, where only the answer says which record it had.
  const turns = chatTurns(at.store, chat).map((turn) => ({ ...turn, activity: undefined }));
  const lens = organizationLens(at.store, '');
  const written = () => {
    const talk = openConversation(at.store, turns, { lens, access: (through) => recordAccess(at.store, { scope: { kind: 'all' }, links: 'all' }, lens, through),
      quiet: { of: () => ['none'], older: () => false, named: () => true, behind: () => ({ records: [], about: [], saved: [] }) } });
    talk.shorten({ most: 10_000, size: (text) => text.length });
    return talk.texts.join('\n');
  };
  expect(written()).toContain('Ines Vale');
  at.store.deleteRecord(ines);
  expect(written()).toContain('She does');
  expect(written()).not.toContain('Ines Vale');
});

test('the details count only the earlier messages that went in a short form', async () => {
  const at = harbour({ room: { tokens: 16_384, chars: 40_000, reply: 4_096, bytes: 20_000_000_000 } });
  const chat = at.open();
  const seen = new Set<string>();
  for (let n = 0; n < 16; n += 1) {
    const { all, turn } = await at.ask(chat, `What about quarry ${n}? ${'Tell me more of it. '.repeat(60)}`, 'It is slate. '.repeat(150), { provider: 'local' });
    const short = (all.match(/\{\\"asked\\":/g) ?? []).length;
    expect(turn.activity!.steps.find(({ kind }) => kind === 'shortened')?.count ?? 0).toBe(short);
    if (short) seen.add('short');
    if (all.includes('that are not here')) seen.add('left out');
  }
  expect([...seen].sort()).toEqual(['left out', 'short']);
});
