// An answer that no model may get any more leaves its question behind, so that the next one still has something to refer to.
import { afterEach, expect, test } from 'bun:test';
import { RelationshipStore } from '../src/db/relationships';
import { Facts } from '../src/facts/service';
import { LEFT_OUT } from '../src/generate/conversation';
import { ME } from '../src/mind/types';
import { numberIn, talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const LARGE = { tokens: 32_768, chars: 40_000, reply: 8_192, bytes: 20_000_000_000 };
const SMALL = { ...LARGE, bytes: 3_300_000_000 };
const models = [['cloud', 'cloud', LARGE], ['large', 'local', LARGE], ['small', 'local', SMALL]] as const;
const text = (key: string, label: string) => ({ key, label, type: 'text' as const });

/** An invented town: people with a phone and a place of work, and so many quarries that a question does not simply get everyone. */
function town(room: Parameters<typeof talk>[1] = LARGE, recall = false) {
  const own = talk(cleanup, room);
  const { store, db } = own.app;
  store.setSetting('mind.recall', String(recall));
  const people = store.createCollection({ name: 'People', fields: [text('name', 'Name'), text('phone', 'Phone'), text('works_at', 'Works at'), text('does', 'Does')] }).id;
  const person = (data: object) => store.createRecords(people, [data], 'user')[0]!.id;
  const quarries = store.createCollection({ name: 'Quarries', fields: [text('title', 'Title'), text('about', 'About')] }).id;
  store.createRecords(quarries, Array.from({ length: 200 }, (_, n) => ({ title: `Quarry ${n}`, about: `Grey slate number ${n}. ${'Nothing else is known. '.repeat(30)}` })), 'user');
  return { ...own, store, db, person, links: new RelationshipStore(db, store.links) };
}
const cited = (words: string, answer: string) => (input: Parameters<typeof numberIn>[0]) => `${answer} [${numberIn(input, words)}].`;

for (const [name, provider, room] of models) {
  test(`${name}: after a number changed or was taken out, the next question still knows whose it is, and gets the record as it is now`, async () => {
    for (const source of [true, false]) for (const phone of ['0987 111 222', '']) {
      const at = town(room);
      const emeka = at.person({ name: 'Emeka Thorne', phone: '0912 345 678', does: 'Keeps bees.' });
      const chat = at.open();
      const question = 'What is the phone number of Emeka Thorne?';
      await at.ask(chat, question, source ? cited('Emeka Thorne', 'It is 0912 345 678') : 'It is 0912 345 678.', { provider });
      at.store.updateRecord(emeka, { name: 'Emeka Thorne', phone, does: 'Keeps bees.' });
      const { all, last, turn } = await at.ask(chat, 'And what is the number now?', 'I see.', { provider });
      expect(all).toContain(question);
      expect(all).toContain(`"assistant","content":"${LEFT_OUT}"`);
      expect(all).not.toMatch(/0912|345 678/);
      // Empty fields are not sent.
      if (phone) expect(last).toContain(`"phone":"${phone}"`);
      else expect(last).not.toContain('"phone":');
      expect(last).toContain('Keeps bees.');
      // One list, and it is current.
      expect(all.split('Records:')).toHaveLength(2);
      expect(turn.activity!.given!.records.map(({ id }) => id)).toContain(emeka);
    }
  });

  test(`${name}: the line says the same for a deleted record, and a question that names it or gives a lost value goes too`, async () => {
    const at = town(room);
    const emeka = at.person({ name: 'Emeka Thorne', phone: '0912 345 678', does: 'Keeps bees.' });
    const chat = at.open();
    await at.ask(chat, 'Who keeps bees?', cited('Emeka Thorne', 'Emeka'), { provider });
    await at.ask(chat, 'Is 0912 345 678 the right number?', cited('Emeka Thorne', 'Yes'), { provider });
    await at.ask(chat, 'When does Emeka Thorne open?', cited('Emeka Thorne', 'Not known'), { provider });
    await at.ask(chat, 'And on Sundays?', cited('Emeka Thorne', 'Emeka never opens then'), { provider });
    at.store.deleteRecord(emeka);
    const { all } = await at.ask(chat, 'Sure?', 'Yes.', { provider });
    expect(all).toContain('And on Sundays?');
    expect(all.split(LEFT_OUT)).toHaveLength(2);
    expect(all).not.toMatch(/Emeka|Thorne|0912|the right number|bees/);
    await at.erase(emeka);
    const after = (await at.ask(chat, 'Sure?', 'Yes.', { provider })).all;
    expect(after).not.toContain('And on Sundays?');
    expect(after).not.toContain(LEFT_OUT);
  });

  test(`${name}: an answer goes when the record it is about has lost what it says, although others still have it`, async () => {
    // The question goes too when it names the old place: a small model takes "there" for it later.
    for (const [question, answer, stays] of [['Who repairs the wheels at Copperline Cycles?', cited('Ansel Roy', 'Ansel Roy repairs the wheels at Copperline Cycles'), false],
      ['Where does Ansel Roy work?', 'At Copperline Cycles.', true], ['Who repairs the wheels?', cited('Ansel Roy', 'One of the people at Copperline Cycles'), true], ['Who repairs the wheels?', 'Ansel Roy, at Copperline Cycles.', true]] as const) {
      const at = town(room);
      const ansel = at.person({ name: 'Ansel Roy', works_at: 'Copperline Cycles', does: 'Repairs wheels.' });
      at.person({ name: 'Greer Palmgren', works_at: 'Copperline Cycles', does: 'Sells bells.' });
      at.person({ name: 'Tilda Voss', works_at: 'Marrow Street Movers', does: 'Drives.' });
      const chat = at.open();
      await at.ask(chat, question, answer, { provider });
      await at.ask(chat, 'Who sells bells?', cited('Greer Palmgren', 'Greer Palmgren, at Copperline Cycles'), { provider });
      at.store.updateRecord(ansel, { name: 'Ansel Roy', works_at: 'Marrow Street Movers', does: 'Repairs wheels.' });
      const now = await at.ask(chat, 'Where does Ansel Roy work now?', cited('Ansel Roy', 'At Marrow Street Movers, and before at Copperline Cycles'), { provider });
      expect(now.all.includes(question)).toBe(stays);
      expect(now.all.split(LEFT_OUT)).toHaveLength(stays ? 2 : 1);
      const { all } = await at.ask(chat, 'Who else works there?', 'Tilda.', { provider });
      expect(all.split(LEFT_OUT)).toHaveLength(stays ? 2 : 1);
      // What still holds stays, and so does an answer that was written after the change.
      expect(all).toContain('Greer Palmgren, at Copperline Cycles');
      expect(all).toContain('and before at Copperline Cycles');
    }
  });
}

test('an answer that gives nothing its record lost stays as it was', async () => {
  const at = town();
  const emeka = at.person({ name: 'Emeka Thorne', phone: '0912 345 678', does: 'Keeps bees.' });
  const chat = at.open();
  await at.ask(chat, 'What does Emeka Thorne do?', cited('Emeka Thorne', 'Emeka keeps bees'));
  at.store.updateRecord(emeka, { name: 'Emeka Thorne', phone: '0987 111 222', does: 'Keeps bees.' });
  const { all } = await at.ask(chat, 'And now?');
  expect(all).toContain('Emeka keeps bees');
  expect(all).not.toContain(LEFT_OUT);
});

test('a record is linked to another one than before: the answer that names the old one goes', async () => {
  const at = town();
  const firms = at.store.createCollection({ name: 'Firms', fields: [text('name', 'Name')] }).id;
  const [old, next] = at.store.createRecords(firms, [{ name: 'Copperline Cycles' }, { name: 'Marrow Street Movers' }], 'user').map(({ id }) => id);
  const staff = at.store.createCollection({ name: 'Staff', fields: [text('name', 'Name'), { key: 'firm', label: 'Firm', type: 'relation', target: firms }] }).id;
  const [ansel] = at.store.createRecords(staff, [{ name: 'Ansel Roy', firm: old! }, { name: 'Greer Palmgren', firm: old! }], 'user').map(({ id }) => id);
  const chat = at.open();
  await at.ask(chat, 'Where does Ansel Roy work?', cited('"Ansel Roy"', 'At Copperline Cycles'));
  at.store.updateRecord(ansel!, { name: 'Ansel Roy', firm: next! });
  const { all } = await at.ask(chat, 'Who else works there?');
  expect(all).toContain(LEFT_OUT);
  expect(all).not.toContain('At Copperline Cycles');
});

for (const what of ['changed', 'deleted', 'deleted for good'] as const) for (const scope of ['everything', 'one dataset'] as const) {
  test(`the profile is ${what}: an answer that repeats it goes, in a chat about ${scope}`, async () => {
    const at = town(LARGE, true);
    const { profiles } = at.app.mind;
    profiles.save('me', { name: 'Robin', about: 'Allergic to walnuts.' });
    const { id } = profiles.organizations.create({ name: 'Fernlight Studio', goals: 'Win the pewter contract.' });
    const chat = at.open(scope === 'everything' ? { kind: 'all' } : { kind: 'collections', ids: [at.store.listCollections().find(({ name }) => name === 'Quarries')!.id] });
    // Otherwise a chat about one dataset gets nothing of the profile at all.
    if (scope === 'one dataset') at.chats.update(chat, { linked: true });
    const { turn } = await at.ask(chat, 'What is quarry 5?', 'Slate. Mind the walnuts.');
    await at.ask(chat, 'What is quarry 6?', 'Slate, for the pewter contract.');
    expect(turn.activity!.given!.records.map((item) => item.id)).not.toContain(ME);
    expect(JSON.stringify(at.chats.detail(chat))).not.toContain(ME);
    const before = (await at.ask(chat, 'What is quarry 7?')).all;
    expect(before).toContain('Mind the walnuts');
    expect(before).toContain('for the pewter contract');
    if (what === 'changed') { profiles.save('me', { name: 'Robin', about: 'Likes boats.' }); at.store.updateRecord(id, { ...at.store.getRecord(id).data, goals: 'Rest.' }); }
    else for (const record of [ME, id]) { at.store.deleteRecord(record); if (what === 'deleted for good') await at.erase(record); }
    expect((await at.ask(chat, 'What is quarry 8?')).all).not.toMatch(/walnuts|pewter/);
    // Deleting for good marks the answers and leaves no id behind.
    const kept = at.db.query('SELECT activity FROM chat_turns WHERE thread_id = ? ORDER BY seq').all(chat) as { activity: string }[];
    expect(kept.slice(0, 3).map(({ activity }) => [activity.includes(id) || activity.includes(ME), (JSON.parse(activity) as { unread?: unknown }).unread])).toEqual(Array(3).fill(what === 'deleted for good' ? [false, true] : [true, undefined]));
  });
}

for (const name of ['Hồ Minh Anh', 'Minh Anh', 'Minh']) test(`the name ${name}, of which each word says little, is recognised after its record was deleted`, async () => {
  const at = town();
  const gone = at.person({ name, does: 'Bakes.' });
  at.person({ name: 'Trần Văn Long', does: 'Bakes.' });
  const chat = at.open();
  await at.ask(chat, 'Who should I call?', `${name}.`);
  expect((await at.ask(chat, 'Sure?')).all).toContain(`"content":"${name}."`);
  at.store.deleteRecord(gone);
  expect((await at.ask(chat, 'What is quarry 3?')).all).not.toContain(`"content":"${name}."`);
});

for (const [what, act] of [['removed', 'remove'], ['decided against', 'keep']] as const) test(`a fact that a person ${what} goes no more through an answer, and the question stays`, async () => {
  const at = town();
  const ines = at.person({ name: 'Ines Vale', does: 'Bakes.' });
  const facts = new Facts(at.store);
  for (const value of act === 'keep' ? ['walnuts', 'almonds'] : ['walnuts']) facts.add(ines, { label: 'Allergy', value });
  const chat = at.open();
  await at.ask(chat, 'What is Ines Vale allergic to?', 'It is walnuts.');
  await at.ask(chat, 'So no walnuts?', 'None.');
  expect((await at.ask(chat, 'Sure?')).all).toContain('It is walnuts.');
  const row = (value: string) => at.db.query('SELECT id, updated_at AS seen FROM facts WHERE record_id = ? AND value = ?').get(ines, value) as { id: string; seen: number };
  if (act === 'remove') facts.act(row('walnuts').id, { action: act, seen: row('walnuts').seen });
  else facts.act(row('almonds').id, { action: act, over: row('walnuts').id, seen: row('almonds').seen });
  const { all } = await at.ask(chat, 'What is quarry 3?');
  expect(all).not.toContain('walnuts');
  expect(all).toContain('What is Ines Vale allergic to?');
});

test('what is kept behind an answer, and what is read for a question, does not grow steeper with the chats', async () => {
  const at = talk(cleanup);
  const { store } = at.app;
  store.setSetting('mind.recall', 'true');
  const places = store.createCollection({ name: 'Places', fields: [text('title', 'Title'), text('about', 'About')] }).id;
  const topics = Array.from({ length: 24 }, (_, n) => `topic${String.fromCharCode(97 + n)}x`);
  store.createRecords(places, topics.flatMap((topic) => Array.from({ length: 12 }, (_, n) => ({ title: `${topic} ${n}`, about: `About ${topic}.` }))), 'user');
  const query = store.db.query.bind(store.db);
  let reads = 0;
  store.db.query = ((sql: string) => {
    const made = query(sql);
    return new Proxy(made, { get: (target, key) => { const value = Reflect.get(target, key) as unknown; if (typeof value !== 'function') return value;
      return (...given: unknown[]) => { if (key === 'get' || key === 'all') reads += 1; return (value as (...all: unknown[]) => unknown).apply(target, given); }; } });
  }) as typeof store.db.query;
  const chats = [at.open(), at.open(), at.open()];
  const [read, behind]: [number[], number[]] = [[], []];
  for (const [n, topic] of topics.entries()) {
    reads = 0;
    const { turn } = await at.ask(chats[n % 3]!, `What do we know about ${topic} for the lantern supper?`, `The lantern supper has ${topic}.`);
    read.push(reads);
    behind.push(turn.activity!.recalled?.records?.length ?? 0);
  }
  expect(behind[23]!).toBeGreaterThan(0);
  // Each chat has more turns by then than are kept whatever they say. After that it stays as it is.
  expect(behind[23]!, String(behind)).toBeLessThanOrEqual(behind[17]! * 1.2);
  // The second half adds about as much as the first one did.
  expect(read[23]! - read[15]!).toBeLessThan(1.5 * (read[15]! - read[7]!));
});

for (const what of ['deleted', 'renamed', 'deleted for good'] as const) test(`an organization that only stood in the mark of another record is ${what}`, async () => {
  const at = town();
  const names = Array.from({ length: 60 }, (_, n) => `Pewter${String.fromCharCode(97 + n % 26)}${String.fromCharCode(97 + Math.floor(n / 26))} Trust`);
  const trusts = names.map((name) => at.app.mind.profiles.organizations.create({ name }).id);
  const plans = at.store.createCollection({ name: 'Plans', fields: [text('title', 'Title')] }).id;
  const made = at.store.createRecords(plans, names.map((_, n) => ({ title: `Lantern picnic ${n}` })), 'user');
  for (const [n, { id }] of made.entries()) at.links.create({ sourceId: id, targetId: trusts[n], label: '' });
  const chat = at.open({ kind: 'collections', ids: [plans] });
  at.chats.update(chat, { linked: true });
  let picked = -1;
  const { turn } = await at.ask(chat, 'Whose are the lantern picnics?', (input) => {
    const said = JSON.stringify(input.messages);
    picked = names.findLastIndex((name) => said.includes(`(about \\"${name}`) && !said.includes(`"name\\":\\"${name}`));
    return `One is of ${names[picked]}.`;
  });
  expect(picked).toBeGreaterThanOrEqual(0);
  const trust = trusts[picked]!;
  expect(turn.activity!.given!.records.map(({ id }) => id)).not.toContain(trust);
  expect(JSON.stringify(at.chats.detail(chat))).not.toContain(trust);
  expect((await at.ask(chat, 'Sure?')).all).toContain(`One is of ${names[picked]}`);
  if (what === 'renamed') at.store.updateRecord(trust, { ...at.store.getRecord(trust).data, name: 'Kite Guild' }); else at.store.deleteRecord(trust);
  if (what === 'deleted for good') await at.erase(trust);
  expect((await at.ask(chat, 'When is it?')).all).not.toContain(names[picked]!.split(' ')[0]!);
}, 120_000);

for (const what of ['taken away', 'called something else'] as const) test(`a connection between two records is ${what}`, async () => {
  const at = town();
  const [ines, bram] = [at.person({ name: 'Ines Vale', does: 'Bakes.' }), at.person({ name: 'Bram Oduya', does: 'Paints.' })];
  const { relationship: link } = at.links.create({ sourceId: ines, targetId: bram, label: 'godmother' });
  const chat = at.open();
  const { all } = await at.ask(chat, 'How do Ines Vale and Bram Oduya know each other?', 'Ines is the godmother.');
  expect(all).toContain('godmother');
  expect((await at.ask(chat, 'Sure?')).all).toContain('Ines is the godmother.');
  if (what === 'taken away') at.links.remove(link.id); else at.links.relabel(link.id, 'neighbour');
  const after = (await at.ask(chat, 'What is quarry 3?')).all;
  expect(after).not.toContain('godmother');
  expect(after).toContain('How do Ines Vale and Bram Oduya know each other?');
});

test('the name of an older chat, which is its first question, goes by the same rules', async () => {
  for (const change of ['changed', 'deleted', 'none'] as const) {
    const at = town(LARGE, true);
    const emeka = at.person({ name: 'Emeka Thorne', phone: '0912 345 678', does: 'Keeps bees.' });
    const first = at.open();
    await at.ask(first, 'Is 0912 345 678 the number of Emeka Thorne?', cited('Emeka Thorne', 'Yes'));
    await at.ask(first, 'What is the lantern supper?', 'The lantern supper is a feast by the river.');
    if (change === 'changed') at.store.updateRecord(emeka, { name: 'Emeka Thorne', phone: '0987 111 222', does: 'Keeps bees.' });
    if (change === 'deleted') at.store.deleteRecord(emeka);
    const { all } = await at.ask(at.open(), 'Tell me about the lantern supper by the river.');
    expect(all).toContain('a feast by the river');
    expect(all.includes('0912 345 678 the number')).toBe(change === 'none');
  }
});

test('a short answer in an older chat goes with the record its chat spoke of just before, also when that chat is gone', async () => {
  const at = town(LARGE, true);
  const ines = at.person({ name: 'Ines Vale', does: 'Has a weak heart.' });
  const first = at.open();
  await at.ask(first, 'What is known about Ines Vale?', cited('Ines Vale', 'Something serious'));
  at.store.setSetting('mind.recall', 'false');
  await at.ask(first, 'Will she dance at the lantern supper by the river?', 'Better not.');
  at.store.setSetting('mind.recall', 'true');
  const second = at.open();
  const { turn } = await at.ask(second, 'Who will not dance at the lantern supper by the river?', 'One of the guests will not.');
  expect(turn.activity!.recalled!.records).toContain(ines);
  // This one does not find the older chat by itself, which alone would keep it out.
  at.store.setSetting('mind.recall', 'false');
  await at.ask(second, 'Why?', 'It would be too much for that guest.');
  at.chats.remove(first);
  // Nothing says any more what the older chat was about, only the ids that were kept with the answer.
  expect((await at.ask(second, 'What is quarry 2?')).all).toContain('too much for that guest');
  await at.erase(ines);
  expect((await at.ask(second, 'What is quarry 3?')).all).not.toContain('too much for that guest');
});

test('small: once a newer answer stands, the records of an older question are not put first again', async () => {
  const at = town(SMALL);
  const [emeka, bram] = [at.person({ name: 'Emeka Thorne', phone: '0912 345 678' }), at.person({ name: 'Bram Oduya', does: 'Paints.' })];
  const chat = at.open();
  await at.ask(chat, 'What is the phone number of Emeka Thorne?', cited('Emeka Thorne', 'It is 0912 345 678'), { provider: 'local' });
  at.store.updateRecord(emeka, { name: 'Emeka Thorne', phone: '0987 111 222' });
  const first = ({ turn }: Awaited<ReturnType<typeof at.ask>>) => turn.activity!.given!.records[0]!.id;
  expect(first(await at.ask(chat, 'And now?', (input) => `Ask Bram [${numberIn(input, 'Emeka Thorne')}].`, { provider: 'local' }))).toBe(emeka);
  expect(first(await at.ask(chat, 'What does Bram Oduya do?', cited('Bram Oduya', 'He paints'), { provider: 'local' }))).toBe(bram);
});

test('a question that says what its record has lost goes, also when the answer is only a name', async () => {
  for (const [question, was, is, stays] of [
    ['Who works at Copperline Cycles?', { works_at: 'Copperline Cycles' }, { works_at: 'Marrow Street Movers' }, false],
    ['Whose number is 0912345678?', { phone: '0912 345 678' }, { phone: '0987 111 222' }, false],
    ['Who is on leave?', { does: 'on leave' }, { does: 'Repairs wheels' }, false],
    // Only a word of a longer text, and the old name of the record itself: neither makes the answer wrong.
    ['Whose phone is by the door?', { does: 'Call the phone by the river after five' }, { does: 'Repairs wheels' }, true],
  ] as const) {
    const at = town();
    at.person({ name: 'Greer Palmgren', works_at: 'Copperline Cycles', does: 'on leave' });
    const ansel = at.person({ name: 'Ansel Roy', ...was });
    const chat = at.open();
    await at.ask(chat, question, cited('Ansel Roy', 'Ansel'));
    expect((await at.ask(chat, 'Sure?')).all).toContain(question);
    at.store.updateRecord(ansel, { name: 'Ansel Roy', ...is });
    expect((await at.ask(chat, 'What is quarry 3?')).all.includes(question)).toBe(stays);
  }
  const at = town();
  const emeka = at.person({ name: 'Emka Thorne', phone: '0912 345 678' });
  const chat = at.open();
  await at.ask(chat, 'What is the phone number of Emka Thorne?', cited('Emka Thorne', 'It is 0912 345 678'));
  at.store.updateRecord(emeka, { name: 'Emeka Thorne', phone: '0912 345 678' });
  expect((await at.ask(chat, 'Sure?')).all).toContain('It is 0912 345 678');
});

for (const what of ['changed', 'deleted', 'deleted for good'] as const) test(`once a record that was sent is ${what}, the conversation starts over with one list, and only once`, async () => {
  const at = town();
  const [emeka, bram] = [at.person({ name: 'Emeka Thorne', phone: '0912 345 678' }), at.person({ name: 'Bram Oduya', does: 'Paints.' })];
  const chat = at.open();
  await at.ask(chat, 'What does Bram Oduya do?', cited('Bram Oduya', 'He paints'));
  await at.ask(chat, 'What is the phone number of Emeka Thorne?', cited('Emeka Thorne', 'It is 0912 345 678'));
  const before = await at.ask(chat, 'What is quarry 5?', cited('Quarry 5"', 'Slate'));
  expect(before.input.messages).toHaveLength(5);
  if (what === 'changed') at.store.updateRecord(emeka, { name: 'Emeka Thorne', phone: '0987 111 222' }); else at.store.deleteRecord(emeka);
  if (what === 'deleted for good') await at.erase(emeka);
  const { all, last, input, turn } = await at.ask(chat, 'What is quarry 6?', cited('Quarry 6"', 'Slate'));
  // Earlier questions have no records of their own any more, and the last message has what they were about.
  expect(all.split('Records:')).toHaveLength(2);
  expect(last).toContain('Records:');
  // It had been sent with every question so far, so after deleting for good no answer of this chat goes along.
  const forGood = what === 'deleted for good';
  expect(all.includes('He paints')).toBe(!forGood);
  const given = turn.activity!.given!;
  expect(given.start).toBe(null);
  expect(given.records.some(({ id }) => id === bram)).toBe(!forGood);
  expect(given.records.some(({ id }) => id === emeka)).toBe(what === 'changed');
  // From here on it only grows again.
  const next = await at.ask(chat, 'What is quarry 7?', cited('Quarry 7"', 'Slate'));
  expect(next.input.messages.slice(0, input.messages.length - 1)).toEqual(input.messages.slice(0, -1));
  expect(next.input.messages[input.messages.length - 1]!.content.includes('Bram Oduya')).toBe(!forGood);
  const after = await at.ask(chat, 'What is quarry 8?');
  expect(after.input.messages.slice(0, next.input.messages.length - 1)).toEqual(next.input.messages.slice(0, -1));
  expect(after.input.stable).toBe(next.input.messages.length - 1);
});

test('a fresh start takes the records of the last answers in turn with what the question finds', async () => {
  const at = town();
  const boats = at.store.createCollection({ name: 'Boats', fields: [text('title', 'Title'), text('about', 'About')] }).id;
  const list = at.store.createRecords(boats, Array.from({ length: 40 }, (_, n) => ({ title: `Boat ${n}`, about: n < 12 ? 'Painted red.' : 'Carries lanterns.' })), 'user').map(({ id }) => id);
  const chat = at.open({ kind: 'collections', ids: [boats] });
  await at.ask(chat, 'Which boats are red?', (input) => `These: ${Array.from({ length: 12 }, (_, n) => `[${numberIn(input, `"Boat ${n}"`)}]`).join(' ')}.`);
  at.store.updateRecord(list[1]!, { title: 'Boat 1', about: 'Painted red and gold.' });
  const { turn } = await at.ask(chat, 'Which boats carry lanterns?');
  const ids = turn.activity!.given!.records.map(({ id }) => id);
  expect(ids[0]).toBe(list[1]!);
  const place = (from: number, until: number) => ids.findIndex((id) => list.slice(from, until).includes(id) && id !== list[1]);
  expect(Math.abs(place(0, 12) - place(12, 40))).toBeLessThanOrEqual(2);
});

test('at a fresh start a cited record from outside the chat does not come without the one that links to it', async () => {
  const at = town();
  const makers = at.store.createCollection({ name: 'Makers', fields: [text('name', 'Name'), text('guild', 'Guild')] }).id;
  const boats = at.store.createCollection({ name: 'Boats', fields: [text('title', 'Title'), text('about', 'About'), { key: 'maker', label: 'Maker', type: 'relation', target: makers }] }).id;
  const nadia = at.store.createRecords(makers, [{ name: 'Nadia Quill', guild: 'Copper guild' }], 'user')[0]!.id;
  const list = at.store.createRecords(boats, Array.from({ length: 200 }, (_, n) => ({ title: n ? `Boat ${n}` : 'Skiff', about: `${n ? 'Carries lanterns' : 'Painted red'}. ${'Nothing else is known. '.repeat(30)}`, maker: n ? null : nadia })), 'user').map(({ id }) => id);
  // The oldest one, so it does not fill the list by its date.
  at.db.query('UPDATE records SET updated_at = updated_at - 1000000 WHERE id = ?').run(list[0]!);
  // Two datasets, as a chat about a single one sends nothing else with a question anyway.
  const docks = at.store.createCollection({ name: 'Docks', fields: [text('title', 'Title')] }).id;
  const chat = at.open({ kind: 'collections', ids: [boats, docks] });
  at.chats.update(chat, { linked: true });
  const first = await at.ask(chat, 'Who made the red skiff?', cited('Copper guild', 'Nadia'));
  expect(first.turn.sources.map(({ id }) => id)).toEqual([nadia]);
  // A follow-up is searched for with the question before it, which must not be the one about the skiff. Neither may say "about", as that is the name of a field.
  await at.ask(chat, 'Is boat 150 ready?', cited('Boat 150', 'Lanterns'));
  const other = first.turn.activity!.given!.records.find(({ id }) => id !== nadia && id !== list[0])!.id;
  at.store.updateRecord(other, { title: 'Boat of brass', about: 'Heavy.', maker: null });
  const { turn, last } = await at.ask(chat, 'Is boat 151 ready?', cited('Boat 151', 'Lanterns'));
  expect(last).toContain('Boat of brass');
  expect(turn.activity!.given!.records.map(({ id }) => id)).not.toContain(list[0]);
  expect(last).not.toContain('Copper guild');
});

test('a record of an earlier question changes while a plan is written: its old text goes no more', async () => {
  const at = town();
  const emeka = at.person({ name: 'Emeka Thorne', phone: '0912 345 678' });
  const chat = at.open();
  await at.ask(chat, 'What is the phone number of Emeka Thorne?', cited('Emeka Thorne', 'It is 0912 345 678'));
  const requests: string[] = [];
  await at.ask(chat, 'What is quarry 5?', (input) => {
    requests.push(JSON.stringify(input.messages));
    if (requests.length === 1) at.store.updateRecord(emeka, { name: 'Emeka Thorne', phone: '0987 111 222' });
    return 'Look at the quarry.';
  }, { thinking: 'research' });
  expect(requests).toHaveLength(2);
  expect(requests[1]).not.toMatch(/0912|345 678/);
  expect(requests[1]).toContain('What is the phone number of Emeka Thorne?');
});
