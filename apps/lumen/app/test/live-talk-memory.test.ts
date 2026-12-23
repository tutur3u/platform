// What Lumen knew when a spoken answer was given is kept with it, and the answer goes when that does. Everything is invented.
import { afterEach, expect, test } from 'bun:test';
import { RelationshipStore } from '../src/db/relationships';
import { ME } from '../src/mind/types';
import { call, cleanUp, workshop } from './fixtures/talk-call';

afterEach(cleanUp);
const sent = (result: { result: object }) => JSON.stringify(result.result);

test('the memory chosen for the chat is kept with every answer, which goes when the memory does', async () => {
  const own = workshop();
  const { db } = own.app;
  const memory = '00000000-0000-4000-8000-000000000001';
  db.query("INSERT INTO studio_entries (id, kind, title, body, created_at, updated_at, origin) VALUES (?, 'memory', 'Shed', 'The code is 7741.', 1, 1, 'user')").run(memory);
  const chat = own.open();
  // A chat is stored with its first question.
  await own.ask(chat, 'Hello?', 'Hello.');
  db.query('INSERT OR IGNORE INTO studio_chats (thread_id, revision) VALUES (?, lower(hex(randomblob(16))))').run(chat);
  db.query('INSERT INTO studio_selections (thread_id, entry_id) VALUES (?, ?)').run(chat, memory);
  const made = await call(own, undefined, { chat });
  expect(made.google.calls[0]!.instruction).toContain('7741');
  // Without a lookup: nothing but the start of the talk brought it.
  made.google.speak('user', 'What opens the shed?');
  made.google.speak('model', 'It is 7741.');
  made.google.say({ type: 'idle' });
  await made.until(() => made.turns().length === 2);
  await made.post(`live/${made.ready!.id}/stop`);
  await made.ended();
  expect(made.turns().at(-1)!.activity!.recalled!.saved).toEqual([memory]);
  expect((await own.ask(chat, 'Sure?')).all).toContain('It is 7741.');
  db.query("DELETE FROM studio_entries WHERE kind = 'memory'").run();
  const { all } = await own.ask(chat, 'And what stands in crate number 3?');
  expect(all).not.toContain('7741');
  expect(all).toContain('What opens the shed?');
});

/** What Lumen knows of the person goes along, and two organizations, one of them only named with a late plan. */
const known = () => {
  const own = workshop();
  const { profiles } = own.app.mind;
  profiles.save('me', { name: 'Sam', goals: 'Open the indigo pottery' });
  own.store.setSetting('mind.recall', 'true');
  const [trust] = ['Pewter Trust', 'Kite Guild'].map((name) => profiles.organizations.create({ name }).id) as [string, string];
  new RelationshipStore(own.store.db, own.store.links).create({ sourceId: own.lantern, targetId: trust, label: '' });
  return { ...own, trust };
};
/** One question, two lookups: only the first one brings the profile, only the second one names the trust. */
const both = async (own: ReturnType<typeof known>) => {
  const made = await call(own);
  made.google.speak('user', 'What are my goals, and what is late?');
  expect(sent(await made.look('search_records', { query: 'my goals' }))).toContain('indigo pottery');
  expect(sent(await made.look('whats_due'))).toContain('Pewter Trust');
  made.google.speak('model', 'You want to open the indigo pottery, and the plan of Pewter Trust is late.');
  made.google.say({ type: 'idle' });
  await made.until(() => made.turns().length === 1);
  return made;
};
for (const gone of ['the profile', 'the organization'] as const) test(`an answer from several lookups goes when ${gone} does, which only stood beside the records`, async () => {
  const own = known();
  const made = await both(own);
  await made.post(`live/${made.ready!.id}/stop`);
  await made.ended();
  expect(own.chats.turns(made.chat)[0]!.activity!.recalled!.about).toEqual(expect.arrayContaining([ME, own.trust]));
  expect((await own.ask(made.chat, 'Sure?')).all).toContain('and the plan of Pewter Trust is late');
  own.store.deleteRecord(gone === 'the profile' ? ME : own.trust);
  expect((await own.ask(made.chat, 'And what stands in crate number 3?')).all).not.toContain('and the plan of Pewter Trust is late');
});
/** One lookup that brings the profile or the trust only as words beside other records. */
const beside = async (own: ReturnType<typeof known>, what: 'the profile' | 'the organization') => {
  const made = await call(own);
  made.google.speak('user', what === 'the profile' ? 'Where is crate number 3?' : 'What is late?');
  const found = sent(await (what === 'the profile' ? made.look('search_records', { query: 'crate number 3' }) : made.look('whats_due')));
  expect(found).toContain(what === 'the profile' ? 'indigo pottery' : 'Pewter Trust');
  const id = what === 'the profile' ? ME : own.trust;
  made.google.speak('model', what === 'the profile' ? 'In the hall, like the indigo pottery.' : 'The plan of Pewter Trust.');
  made.google.say({ type: 'idle' });
  await made.until(() => made.turns().length === 1);
  const { given, recalled } = own.chats.turns(made.chat)[0]!.activity!;
  // Otherwise something else than what is tested here would help.
  expect([...given!.records.map((item) => item.id), ...given!.named, ...recalled!.records ?? []]).not.toContain(id);
  expect(recalled!.about).toContain(id);
  return { ...made, id };
};
for (const what of ['the profile', 'the organization'] as const) {
  test(`a running talk ends when ${what} is deleted, of which it was given only words`, async () => {
    const own = known();
    const made = await beside(own, what);
    own.store.deleteRecord(made.id);
    expect(await made.ended()).toEqual({ type: 'end', reason: 'changed' });
  });
  test(`and its answer goes to no model any more once ${what} is deleted`, async () => {
    const own = known();
    const made = await beside(own, what);
    await made.post(`live/${made.ready!.id}/stop`);
    await made.ended();
    own.store.deleteRecord(made.id);
    expect((await own.ask(made.chat, 'And what stands in crate number 5?')).all).not.toMatch(/like the indigo pottery|The plan of Pewter Trust/);
  });
}

/** A memory and an older chat that only a lookup finds. */
const remembered = async () => {
  const own = known();
  const memory = '00000000-0000-4000-8000-000000000002';
  own.app.db.query("INSERT INTO studio_entries (id, kind, title, body, created_at, updated_at, origin) VALUES (?, 'memory', 'Crate number 3', 'Crate number 3 opens with 7741.', 1, 1, 'user')").run(memory);
  const older = own.open();
  await own.ask(older, 'Which varnish suits crate number 3?', 'Copal varnish suits it.');
  return { ...own, memory, older };
};
type Remembered = Awaited<ReturnType<typeof remembered>>;
const removals: Record<string, { text: string; remove: (own: Remembered) => void }> = {
  'the profile': { text: 'indigo pottery', remove: (own) => own.store.deleteRecord(ME) },
  'a memory': { text: '7741', remove: (own) => { own.app.db.query('DELETE FROM studio_entries WHERE id = ?').run(own.memory); } },
  'an older chat': { text: 'Copal', remove: (own) => { own.chats.remove(own.older); } },
};
for (const [what, { text, remove }] of Object.entries(removals)) {
  test(`a running talk ends when ${what} is deleted that a lookup found`, async () => {
    const own = await remembered();
    const made = await call(own);
    made.google.speak('user', 'What about crate number 3?');
    expect(sent(await made.look('search_records', { query: 'varnish for crate number 3' }))).toContain(text);
    await Bun.sleep(50);
    expect(made.events.some(({ type }) => type === 'end')).toBe(false);
    remove(own);
    expect(await made.ended()).toEqual({ type: 'end', reason: 'changed' });
  });
  test(`a finished lookup that waits for the line is not sent once ${what} in it is deleted`, async () => {
    const own = await remembered();
    const made = await call(own);
    made.google.speak('user', 'What about crate number 3?');
    made.google.lose();
    made.google.say({ type: 'call', id: 'waits', name: 'search_records', input: { query: 'varnish for crate number 3' } });
    await made.until(() => made.google.waits() > 0);
    remove(own);
    made.google.back();
    await made.until(() => made.google.results.length === 1);
    expect(made.google.results[0]).toMatchObject({ failed: true });
    expect(sent(made.google.results[0]!)).toContain('Make the same lookup once more');
    // Looked up again, the rest of it comes, and the talk goes on.
    const again = sent(await made.look('search_records', { query: 'varnish for crate number 3' }));
    expect(again).toContain('Crate number 3 stands');
    expect(again).not.toContain(text);
    expect(made.events.some(({ type }) => type === 'end')).toBe(false);
  });
}
test('the same for an organization that is only named', async () => {
  const own = known();
  const made = await call(own);
  made.google.speak('user', 'What is late?');
  made.google.lose();
  made.google.say({ type: 'call', id: 'waits', name: 'whats_due', input: {} });
  await made.until(() => made.google.waits() > 0);
  own.store.deleteRecord(own.trust);
  made.google.back();
  await made.until(() => made.google.results.length === 1);
  expect(sent(made.google.results[0]!)).not.toContain('Pewter Trust');
  expect(made.google.results[0]).toMatchObject({ failed: true });
});
