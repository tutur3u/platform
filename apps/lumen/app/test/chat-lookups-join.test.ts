// Lookups together with the pictures, the removed facts and the datasets of a chat. Everything is invented.
import { afterEach, describe, expect, test } from 'bun:test';
import type { AddedOriginal } from '../src/chat-files/types';
import type { Given, Recalled } from '../src/chat/given';
import type { ChatTurn } from '../src/chat/types';
import { RelationshipStore } from '../src/db/relationships';
import type { RecordFacts } from '../src/facts/types';
import { goesAlong } from '../src/mind/still-there';
import { WIRE } from './fixtures/answer-wire';
import { cleanUp, code, NEEDLE, search, town } from './fixtures/lookup-town';
import { asks, results, says, spoken } from './fixtures/lookup-wire';
import { named } from './fixtures/named-files';
import { png } from './picture-files';

afterEach(cleanUp);
type Town = Awaited<ReturnType<typeof town>>;
/** How a small PNG starts when it stands in a request. */
const PICTURE = 'iVBOR';
const pictures = (body: Record<string, unknown>) => spoken(body).split(PICTURE).length - 1;

describe('a picture goes with its own question', () => {
  /** Saves a picture and asks about it, as the page does once the row above Send named the model. */
  const withPicture = async (own: Town, provider: string) => {
    const { record } = (await own.request('/api/chat-files', { name: 'sign.png', data: Buffer.from(png(80, 60)).toString('base64'), locale: 'en' }) as AddedOriginal).original;
    const chat = await own.open();
    return { record: record!, chat, ask: () => own.ask(chat, 'Whose sign is this?', () => {}, { page: { kind: 'files', ids: [record] }, pictures: named(own.store, { ids: [record] }, { provider, model: WIRE[provider]!.model, place: 'cloud' }) }) };
  };

  test.each(['openai', 'anthropic', 'google'])('%s: also in the request after a lookup, before what was found, and in no later one', async (provider) => {
    const own = await town(provider, [() => asks(provider, [search('Ines Vale')], 1), () => says(provider, 'It is hers.')]);
    const { chat, ask } = await withPicture(own, provider);
    expect(code(await ask())).toBe('done');
    expect(own.calls.map(({ body }) => pictures(body))).toEqual([1, 1]);
    const [first, second] = own.calls.map(({ body }) => spoken(body)) as [string, string];
    expect(results(own.calls[1]!.body).join()).toContain('555 0142');
    expect(second.indexOf(PICTURE)).toBeGreaterThan(second.indexOf('Whose sign is this?'));
    expect(second.indexOf(PICTURE)).toBeLessThan(second.indexOf('555 0142'));
    // The same start, so a provider reads it once.
    expect(second.slice(0, second.indexOf(PICTURE) + 40)).toContain(first.slice(first.indexOf('Whose sign is this?'), first.indexOf(PICTURE) + 40));

    expect(code(await own.ask(chat, 'And who paints signs?'))).toBe('done');
    expect(own.calls).toHaveLength(3);
    expect(pictures(own.calls[2]!.body)).toBe(0);
    expect(spoken(own.calls[2]!.body)).toContain('Whose sign is this?');
  });
  test('and one that is deleted during the first request goes in no second', async () => {
    let gone = '';
    const own: Town = await town('anthropic', [() => { own.store.deleteRecord(gone); return asks('anthropic', [search('Ines Vale')], 1); }, () => says('anthropic', 'Never.')]);
    const { record, chat, ask } = await withPicture(own, 'anthropic');
    gone = record;
    expect(code(await ask())).toBe('reply_stopped');
    expect(own.calls).toHaveLength(1);
    expect(pictures(own.calls[0]!.body)).toBe(1);
    expect((await own.detail(chat)).turns).toEqual([]);
  });
});

describe('what an earlier answer rests on, also when it is not in the request by itself', () => {
  const memory = '00000000-0000-4000-8000-000000000001';
  const rests: [string, (record: string) => object][] = [
    ['a record it names', (id) => ({ sources: [{ id, title: 'x', collectionId: 'x', linked: false }] })],
    ['a record it was given', (id) => ({ activity: { given: { at: 1, edges: 0, records: [{ id, version: 1 }], named: [], start: null } } })],
    ['a record that only stood in its list of dates', (id) => ({ activity: { given: { at: 1, edges: 0, records: [], named: [id], start: null } } })],
    ['a picture it was shown', (id) => ({ activity: { page: { seen: [id] } } })],
    ['a file it got as it is', (id) => ({ activity: { page: { whole: [id] } } })],
    ['a memory', () => ({ activity: { recalled: { saved: [memory] } } })],
  ];
  test.each(rests)('%s: nothing more is sent once that is deleted', async (what, rest) => {
    const own = await town('anthropic', []);
    own.app.db.query("INSERT INTO studio_entries (id, kind, title, body, created_at, updated_at, origin) VALUES (?, 'memory', 'Shed', 'The code is 7741.', 1, 1, 'user')").run(memory);
    const turn = { id: 'earlier', sources: [], ...rest(own.ines) } as unknown as Pick<ChatTurn, 'id' | 'sources' | 'activity'>;
    const check = goesAlong(own.store, { turns: [turn] }, () => '');
    own.store.deleteRecord(own.lantern);
    expect(check).not.toThrow();
    if (what === 'a memory') own.app.db.query('DELETE FROM studio_entries').run();
    else own.store.deleteRecord(own.ines);
    expect(check).toThrow('record_erased');
    // What was gone before the question is not in it.
    expect(goesAlong(own.store, { turns: [turn] }, () => '')).not.toThrow();
  });
});

describe('a fact that a person removes while the model looks things up', () => {
  const FACT = { label: 'Night signal', value: 'Three slow turnstone calls' };
  const remove = async (own: Town, record: string) => {
    const [fact] = (await own.request(`/api/records/${record}/facts`) as RecordFacts).facts.filter(({ label }) => label === FACT.label);
    await own.request(`/api/facts/${fact!.id}`, { action: 'remove', seen: fact!.updatedAt });
  };
  test('goes in no second request, whether it came with the question or with a lookup', async () => {
    for (const from of ['question', 'lookup'] as const) {
      const own: Town = await town('anthropic', [
        async () => { if (from === 'question') await remove(own, own.lantern); return asks('anthropic', [search('Ines Vale')], 1); },
        async () => { await remove(own, own.ines); return asks('anthropic', [search('Copper Mill')], 2); }, () => says('anthropic', 'Never.')]);
      await own.request(`/api/records/${from === 'question' ? own.lantern : own.ines}/facts`, FACT);
      const chat = await own.open();
      expect(code(await own.ask(chat))).toBe('reply_stopped');
      expect(own.calls).toHaveLength(from === 'question' ? 1 : 2);
      expect(spoken(own.calls.at(-1)!.body)).toContain('turnstone');
      expect((await own.detail(chat)).turns).toEqual([]);
    }
  });
  test('stops it too when only an earlier message gives it', async () => {
    let chat = '';
    const own: Town = await town('anthropic', [() => says('anthropic', 'Three slow turnstone calls.'),
      () => { own.app.db.query("UPDATE chat_turns SET activity = json_set(activity, '$.unread', 'answer') WHERE thread_id = ?").run(chat); return asks('anthropic', [search('Ines Vale')], 1); }, () => says('anthropic', 'Never.')]);
    chat = await own.open();
    await own.ask(chat, 'What is the signal?');
    expect(code(await own.ask(chat))).toBe('reply_stopped');
    expect(own.calls).toHaveLength(2);
    expect(spoken(own.calls[1]!.body)).toContain('turnstone');
  });
  test('an answer goes on when nothing of it was removed', async () => {
    const own = await town('anthropic', [() => asks('anthropic', [search('Ines Vale')], 1), () => says('anthropic', 'Ines.')]);
    await own.request(`/api/records/${own.lantern}/facts`, FACT);
    expect(code(await own.ask(await own.open()))).toBe('done');
    expect(own.calls).toHaveLength(2);
  });
});

test('a record the model found in a chat about one dataset names nothing from another one, now or with the next question', async () => {
  const own = await town('anthropic', [() => says('anthropic', 'A porter.'), () => asks('anthropic', [search('Ines Vale')], 1), () => says('anthropic', 'She bakes.'), () => says('anthropic', 'Porter 17.'), () => says('anthropic', 'I cannot tell.'), () => says('anthropic', 'At the mill.')]);
  const chat = await own.open({ kind: 'collections', ids: [own.people] });
  await own.ask(chat, 'Who carries crate number 3?');
  await own.ask(chat, 'Who carries crate number 5?');
  expect(spoken(own.calls[1]!.body)).not.toContain('555 0142');
  expect(results(own.calls[2]!.body).join()).toContain('555 0142');
  await own.ask(chat, 'Who carries crate number 17?');
  expect(spoken(own.calls[3]!.body)).toContain('555 0142');
  await own.ask(chat, 'Where does Ines Vale work?');
  for (const { body } of own.calls) expect(spoken(body)).not.toContain('Copper Mill');
  // Once the person includes linked records, a question that finds it may say what the record links to.
  await own.request(`/api/chat/${chat}`, { linked: true }, 'PATCH');
  await own.ask(chat, 'Where does Ines Vale work?');
  expect(spoken(own.calls[5]!.body)).toContain('Copper Mill');
});

describe('an organization that is only named with a record', () => {
  /** A person who works at a dock of an organization. The dock comes along by its link and is marked with whose it is, and the organization's own record stays behind. */
  const guild = (own: Town) => {
    const { organizations } = own.app.mind.profiles;
    const { id } = organizations.create({ name: 'Pewter Guild' });
    const dock = own.add(own.places, { title: 'Tar dock', about: 'Smells of tar.' });
    new RelationshipStore(own.store.db, own.store.links).create({ sourceId: dock, targetId: id, label: '' });
    own.add(own.people, { name: 'Marsh Tollan', note: 'Mends nets.', place: [dock] });
    // Newer ones of every kind, as the newest go along with any question.
    for (let n = 0; n < 40; n += 1) organizations.create({ name: `Firm number ${n}` });
    const later = (key: string, more: string) => Array.from({ length: 260 }, (_, n) => ({ [key]: `Late ${n}`, [more]: `Nothing is known. ${'Nothing else is known. '.repeat(12)}` }));
    own.store.createRecords(own.people, later('name', 'note'), 'user');
    own.store.createRecords(own.places, later('title', 'about'), 'user');
    return id;
  };
  const QUESTION = 'Who is Marsh Tollan?';
  const looked = () => asks('anthropic', [search('Marsh Tollan')], 1);
  test.each(['question', 'lookup'] as const)('goes with the answer when it is deleted, also when a %s brought the record', async (from) => {
    const own = await town('anthropic', [looked, () => says('anthropic', 'Marsh works for the Pewter Guild.'), () => says('anthropic', 'I do not know.')]);
    const id = guild(own);
    const chat = await own.open();
    expect(code(await own.ask(chat, from === 'question' ? QUESTION : NEEDLE))).toBe('done');
    expect(spoken(own.calls[0]!.body).includes('Pewter Guild')).toBe(from === 'question');
    expect(spoken(own.calls[1]!.body)).toContain('Pewter Guild');
    // The page does not get these notes.
    const { activity } = own.app.db.query('SELECT activity FROM chat_turns WHERE thread_id = ? AND receipt_for IS NULL').get(chat) as { activity: string };
    const { given, recalled } = JSON.parse(activity) as { given: Given; recalled: Recalled };
    // Otherwise its own record would do what is tested here.
    expect([...given.records.map((record) => record.id), ...given.named]).not.toContain(id);
    expect(recalled.about).toContain(id);
    own.store.deleteRecord(id);
    await own.ask(chat, 'And what stands in crate number 3?');
    expect(own.calls).toHaveLength(3);
    expect(spoken(own.calls[2]!.body)).not.toContain('Pewter Guild');
  });
  test('and no second request leaves when it is deleted during the first one', async () => {
    let id = '';
    const own: Town = await town('anthropic', [() => { own.store.deleteRecord(id); return looked(); }, () => says('anthropic', 'Never.')]);
    id = guild(own);
    expect(code(await own.ask(await own.open(), QUESTION))).toBe('reply_stopped');
    expect(spoken(own.calls[0]!.body)).toContain('Pewter Guild');
    expect(own.calls).toHaveLength(1);
  });
  test('and no third one when a lookup named it', async () => {
    let id = '';
    const own: Town = await town('anthropic', [looked, () => { own.store.deleteRecord(id); return asks('anthropic', [search('Ines Vale')], 2); }, () => says('anthropic', 'Never.')]);
    id = guild(own);
    expect(code(await own.ask(await own.open()))).toBe('reply_stopped');
    expect(own.calls).toHaveLength(2);
    expect(spoken(own.calls[0]!.body)).not.toContain('Pewter Guild');
    expect(results(own.calls[1]!.body).join()).toContain('Pewter Guild');
  });
});
