// A chat about some datasets: which records from outside of them a request may name or hold, over several questions.
import { afterEach, expect, test } from 'bun:test';
import type { ChatScope } from '../src/chat/types';
import { ORGANIZATIONS } from '../src/profile/types';
import { numberIn, talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** An invented lamp workshop: plans that name their crew, which is a dataset of its own. */
function workshop(room?: Parameters<typeof talk>[1]) {
  const own = talk(cleanup, room);
  const { store } = own.app;
  const text = (key: string, label: string) => ({ key, label, type: 'text' as const });
  const crew = store.createCollection({ name: 'Crew', fields: [text('name', 'Name'), text('skill', 'Skill')] }).id;
  const plans = store.createCollection({ name: 'Plans', fields: [text('title', 'Title'), text('body', 'Body'), { key: 'crew', label: 'Crew', type: 'relation', target: crew }] }).id;
  const [maple, birch] = store.createRecords(crew, [{ name: 'Maple Oduya', skill: 'Blows amber glass.' }, { name: 'Birch Halloran', skill: 'Lays copper wiring.' }], 'user').map(({ id }) => id) as [string, string];
  const [lantern] = store.createRecords(plans, [{ title: 'Lantern workshop', body: 'Paper lanterns for the river evening.', crew: `${maple},${birch}` }, { title: 'Kiln repair', body: 'The door sticks.' },
    ...Array.from({ length: 60 }, (_, n) => ({ title: `Filler ${n}`, body: `Crate number ${n} stands in the hall. ${'Nothing else is known. '.repeat(12)}` }))], 'user').map(({ id }) => id) as [string, ...string[]];
  const limited: ChatScope = { kind: 'collections', ids: [plans] };
  const change = (data: Record<string, string>) => store.updateRecord(lantern, { ...store.getRecord(lantern).data, ...data });
  /** A limited chat in which the person included linked records. */
  const included = (scope: ChatScope = limited) => { const chat = own.open(scope); own.chats.update(chat, { linked: true }); return chat; };
  return { ...own, included, lantern, limited, change };
}
const outside = /Maple|Oduya|Birch|Halloran|amber|copper/i;

test('what only the page brought names nobody from outside the datasets of the chat, then or with any later question', async () => {
  const { included, ask, change, lantern } = workshop();
  const chat = included();
  const page = { kind: 'record' as const, id: lantern };
  const one = await ask(chat, 'What stands in crate number 3?', 'A crate.', { page });
  expect(one.all).toContain('Paper lanterns');
  expect(one.all).not.toMatch(outside);
  const two = await ask(chat, 'And in crate number 4?');
  expect(two.all).toContain('Paper lanterns');
  expect(two.all).not.toMatch(outside);
  // Written since, it is sent again, and the names stay out all the same.
  change({ body: 'Paper lanterns for the winter market.' });
  const three = await ask(chat, 'And in crate number 5?');
  expect(three.all).toContain('winter market');
  expect(three.all).not.toMatch(outside);
  // Once the question itself is about that record, its fields are read as always. What was sent before stays as it was.
  const four = await ask(chat, 'Who is the crew of the Lantern workshop?', (input) => `Maple Oduya and Birch Halloran [${numberIn(input, 'Lantern workshop')}].`);
  expect(four.last).toContain('"crew":"Maple Oduya, Birch Halloran"');
  expect(JSON.stringify(four.input.messages.slice(0, -1))).not.toMatch(outside);
  // The name belongs to the record that has the field, so the answer stays.
  expect((await ask(chat, 'What do they make there?')).all).toContain('Maple Oduya and Birch Halloran [');
});

test('a chat about everything keeps the names that come with a page', async () => {
  const { open, ask, lantern } = workshop();
  const chat = open();
  const page = { kind: 'record' as const, id: lantern };
  expect((await ask(chat, 'What stands in crate number 3?', 'A crate.', { page })).all).toContain('Maple Oduya, Birch Halloran');
  expect((await ask(chat, 'And in crate number 4?')).all).toContain('Maple Oduya, Birch Halloran');
});

test('a record found while the chat was about everything is not kept for a link that did not bring it', async () => {
  const { open, ask, chats, limited } = workshop();
  const chat = open();
  const one = await ask(chat, 'Who blows amber glass?', (input) => `Maple Oduya blows amber glass [${numberIn(input, 'Maple Oduya')}].`);
  expect(one.all).toContain('Blows amber glass');
  chats.update(chat, { scope: limited });
  // A plan inside the chat links to her, but the question did not find that plan.
  const { all } = await ask(chat, 'What stands in crate number 3?');
  expect(all).not.toMatch(/Maple|amber/);
});

test('a linked record stays with the record that brought it, and goes with it or with the link', async () => {
  const { included, ask, change } = workshop();
  const about = async () => {
    const chat = included();
    const one = await ask(chat, 'What does the crew of the Lantern workshop do with amber glass?', (input) => `Maple Oduya blows amber glass [${numberIn(input, 'Maple Oduya')}].`);
    expect(one.all).toContain('Blows amber glass');
    expect(one.all).toContain('(linked from [');
    return chat;
  };
  const kept = await about();
  expect((await ask(kept, 'And in crate number 4?')).all).toContain('Blows amber glass');
  const cut = await about();
  change({ crew: '' });
  for (const chat of [kept, cut]) expect((await ask(chat, 'And in crate number 5?')).all).not.toMatch(/Maple|amber/);
});

test('whose a record is stays out too when only the page brought it, also with later questions, until a question finds it', async () => {
  const { app, included, ask } = workshop();
  const { store } = app;
  const { id: organization } = app.mind.profiles.organizations.create({ name: 'Fernlight Studio' });
  const jobs = store.createCollection({ name: 'Jobs', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'body', label: 'Body', type: 'longtext' }, { key: 'whose', label: 'Whose', type: 'relation', target: ORGANIZATIONS }] }).id;
  const [attic] = store.createRecords(jobs, [{ title: 'Attic lamps', body: 'Brass hooks by the stairs.', whose: organization }, ...Array.from({ length: 60 }, (_, n) => ({ title: `Job ${n}`, body: `Crate number ${n} stands in the yard. `.repeat(12) }))], 'user').map(({ id }) => id) as [string];
  const chat = included({ kind: 'collections', ids: [jobs] });
  for (const question of ['What stands in crate number 3?', 'And in crate number 4?']) {
    const { all } = await ask(chat, question, 'A crate.', { page: { kind: 'record', id: attic } });
    expect(all).toContain('Brass hooks');
    expect(all).not.toContain('Fernlight');
  }
  expect((await ask(chat, 'And in crate number 5?')).all).not.toContain('Fernlight');
  expect((await ask(chat, 'What about the Attic lamps with the brass hooks?')).last).toContain('Fernlight Studio');
});

for (const [kind, provider, bytes] of [['cloud', 'cloud', 20_000_000_000], ['large', 'local', 20_000_000_000], ['small', 'local', 3_300_000_000]] as const) test(`${kind}: a record only the page brought, cited two answers ago, comes along with a fresh start and names nobody from outside`, async () => {
  const { app, open, included, ask, lantern } = workshop({ tokens: 32_768, chars: 40_000, reply: 8_192, bytes });
  const { store } = app;
  const filler = (store.db.query("SELECT id FROM records WHERE json_extract(data, '$.title') = 'Filler 3'").get() as { id: string }).id;
  const cited = (words: string) => (input: Parameters<typeof numberIn>[0]) => `That one [${numberIn(input, words)}].`;
  const chat = included();
  await ask(chat, 'What stands in crate number 3?', cited('Lantern workshop'), { provider, page: { kind: 'record', id: lantern } });
  // This follow-up would find it by the name of what the last answer cited. As if it had not.
  await ask(chat, 'What stands in crate number 4?', cited('"Filler 4"'), { provider });
  const row = store.db.query('SELECT id, activity FROM chat_turns ORDER BY seq DESC LIMIT 1').get() as { id: string; activity: string };
  const activity = JSON.parse(row.activity) as { given: { records: { id: string }[] } };
  activity.given.records = activity.given.records.filter(({ id }) => id !== lantern);
  store.db.query('UPDATE chat_turns SET activity = ? WHERE id = ?').run(JSON.stringify(activity), row.id);
  store.updateRecord(filler, { title: 'Filler 3', body: 'Gone.' });
  const { all } = await ask(chat, 'What stands in crate number 5?', 'A crate.', { provider });
  expect(all).not.toMatch(outside);
});

for (const [kind, provider, bytes] of [['cloud', 'cloud', 20_000_000_000], ['large', 'local', 20_000_000_000], ['small', 'local', 3_300_000_000]] as const) test(`${kind}: a possible duplicate that no question found names nobody from outside either, nor whether both have the same people`, async () => {
  const { app, open, included, ask, lantern } = workshop({ tokens: 32_768, chars: 40_000, reply: 8_192, bytes });
  const { store } = app;
  const plans = store.getRecord(lantern).collectionId;
  const crew = store.getCollection(plans).fields.find(({ key }) => key === 'crew')!.target!;
  // Somebody no question of the chat has met.
  const [tove] = store.createRecords(crew, [{ name: 'Tove Halden', skill: 'Sews velvet.' }], 'user').map(({ id }) => id);
  const cited = (words: string) => (input: Parameters<typeof numberIn>[0]) => `That one [${numberIn(input, words)}].`;
  const chat = included();
  await ask(chat, 'What stands in crate number 3?', cited('Paper lanterns'), { provider, page: { kind: 'record', id: lantern } });
  await ask(chat, 'What stands in crate number 4?', cited('"Filler 4"'), { provider });
  // Only now, as the question before would find it by the name in the first answer.
  store.createRecords(plans, [{ title: 'Workshop Lantern', body: 'Glue and wire for the evening.', crew: tove! }], 'user');
  // Not one of the newest, which any question gets.
  store.db.query("UPDATE records SET created_at = 1, updated_at = 1 WHERE json_extract(data, '$.title') = 'Workshop Lantern'").run();
  const { last } = await ask(chat, 'What stands in crate number 5?', 'A crate.', { provider });
  expect(last).toContain('Glue and wire');
  expect(last).toContain('the same name in another order');
  expect(last).not.toContain('"Crew"');
  expect(last).not.toMatch(/Tove|Halden|velvet/);
  // In a chat about everything both are open.
  const wide = open();
  await ask(wide, 'What about the Lantern workshop?', cited('Paper lanterns'), { provider });
  const free = await ask(wide, 'What stands in crate number 4?', 'A crate.', { provider });
  expect(free.last).toContain('different "Body", "Crew"');
});

for (const [kind, provider, bytes] of [['cloud', 'cloud', 20_000_000_000], ['large', 'local', 20_000_000_000], ['small', 'local', 3_300_000_000]] as const) test(`${kind}: a duplicate that came along stays without names from outside when a question matches nothing, and has them once one asks for it`, async () => {
  const { app, chats, open, ask } = talk(cleanup, { tokens: 8_192, chars: 12_000, reply: 2_048, bytes });
  const { store } = app;
  const text = (key: string, label: string) => ({ key, label, type: 'text' as const });
  const guild = store.createCollection({ name: 'Guild', fields: [text('name', 'Name')] }).id;
  const people = store.createCollection({ name: 'People', fields: [text('name', 'Name'), text('phone', 'Phone'), { key: 'note', label: 'Note', type: 'longtext' }, { key: 'boss', label: 'Boss', type: 'relation', target: guild }] }).id;
  const [maple] = store.createRecords(guild, [{ name: 'Maple Oduya' }], 'user').map(({ id }) => id);
  store.createRecords(people, [{ name: 'Ilka Brandvold', phone: '0700 555 131' }, { name: 'Tove Halden', phone: '0700.555.131', note: 'Second one.', boss: maple! }], 'user');
  // Older than the rest, so no question gets them only for being new.
  store.db.query('UPDATE records SET created_at = 1, updated_at = 1').run();
  store.createRecords(people, Array.from({ length: 150 }, (_, n) => ({ name: `Quarry ${n}`, note: `Grey slate number ${n}. ${'Nothing else is known. '.repeat(25)}` })), 'user');
  const chat = open({ kind: 'collections', ids: [people] });
  chats.update(chat, { linked: true });
  const more = { provider };
  const first = await ask(chat, 'Who is Ilka Brandvold?', (input) => `Somebody [${numberIn(input, 'Ilka Brandvold')}].`, more);
  expect(first.all).toContain('Tove Halden');
  for (const question of ['merge them', 'Is it raining?', 'gộp lại đi']) expect((await ask(chat, question, 'Not yet.', more)).all).not.toMatch(/Maple|Oduya/);
  // A change sends it anew and first, so there is room for what it links to.
  const tove = store.db.query<{ id: string }, []>("SELECT id FROM records WHERE data LIKE '%Tove Halden%'").get()!.id;
  store.updateRecord(tove, { ...store.getRecord(tove).data, note: 'Second one, new.' });
  for (const question of ['and now?', 'do it']) expect((await ask(chat, question, 'Not yet.', more)).all).not.toMatch(/Maple|Oduya/);
  expect((await ask(chat, 'Who is the boss of Tove Halden?', 'Maple Oduya.', more)).last).toContain('Maple Oduya');
});

test('linked records from outside go along exactly when the chat says so', async () => {
  const { app, chats, open, ask } = talk(cleanup);
  const guild = app.store.createCollection({ name: 'Guild', fields: [{ key: 'name', label: 'Name', type: 'text' }] }).id;
  const people = app.store.createCollection({ name: 'People', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'boss', label: 'Boss', type: 'relation', target: guild }] }).id;
  const [maple] = app.store.createRecords(guild, [{ name: 'Maple Oduya' }], 'user').map(({ id }) => id);
  const [ilka] = app.store.createRecords(people, [{ name: 'Ilka Brandvold', boss: maple! }], 'user').map(({ id }) => id);
  // The link can also go the other way.
  app.store.createRecords(app.store.createCollection({ name: 'Diary', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'who', label: 'Who', type: 'relation', target: people }] }).id, [{ title: 'Rowed with amber oars', who: ilka! }], 'user');
  const some: ChatScope = { kind: 'collections', ids: [people] };
  for (const [scope, linked, goes] of [[some, undefined, false], [some, false, false], [some, true, true], [{ kind: 'records', ids: [ilka!] }, undefined, false], [{ kind: 'all' }, undefined, true]] as [ChatScope, boolean | undefined, boolean][]) for (const provider of ['cloud', 'local'] as const) {
    const chat = open(scope);
    if (linked !== undefined) chats.update(chat, { linked });
    const { all } = await ask(chat, 'Who is the boss of Ilka Brandvold?', 'Somebody.', { provider });
    expect(all).toContain('Ilka Brandvold');
    expect([scope.kind, linked, all.includes('Maple Oduya'), all.includes('amber oars')]).toEqual([scope.kind, linked, goes, goes]);
    expect(chats.get(chat).linked).toBe(scope.kind === 'collections' ? goes : undefined);
  }
});
