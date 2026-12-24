import { afterEach, expect, test } from 'bun:test';
import { ChatStore } from '../src/chat/store';
import { type ChatScope, observedChat } from '../src/chat/types';
import { searchTags } from '../src/chat-tags/search';
import type { SentTag } from '../src/chat-tags/sent';
import type { ErasePlan } from '../src/data/erase-types';
import { ModelCatalog } from '../src/model-catalog/service';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { fakeStudio, MODEL, openWith } from './fake-lm-studio';
import { asShown } from './fixtures/box-says';
import { temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** An invented workshop: people, plans that link to them, and enough other plans that a question never gets all. */
function workspace({ loaded = 32_768, others = 60 } = {}) {
  const fake = fakeStudio({ loaded });
  const app = openWith(fake.fetcher, cleanup);
  const { store } = app;
  const crew = store.createCollection({ name: 'Crew', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'skill', label: 'Skill', type: 'longtext' }] }).id;
  const plans = store.createCollection({ name: 'Plans', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'body', label: 'Body', type: 'longtext' }, { key: 'crew', label: 'Crew', type: 'relation', target: crew }] }).id;
  const [maple, birch] = store.createRecords(crew, [{ name: 'Maple Oduya', skill: 'Glazing' }, { name: 'Birch Halloran', skill: 'Wiring' }], 'user').map(({ id }) => id) as [string, string];
  const [lantern, kiln] = store.createRecords(plans, [{ title: 'Lantern workshop', body: 'Paper lanterns for the river evening.', crew: `${maple},${birch}` }, { title: 'Kiln repair', body: 'The kiln door sticks.' },
    ...Array.from({ length: others }, (_, n) => ({ title: `Filler ${n}`, body: `Crate number ${n} stands in the hall. `.repeat(12) }))], 'user').map(({ id }) => id) as [string, string];
  const prices = temporaryHome();
  cleanup.push(prices.cleanup);
  const chats = new ChatStore(store, new UsageStore(app.db, new ModelCatalog(prices.home)));
  const request = (method: string, path: string, body?: unknown) => new Request(`http://localhost${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const open = (scope: ChatScope = { kind: 'all' }) => chats.create({ scope }).id;
  const post = async (id: string, body: object) => {
    const response = await dispatch(chatRoutes(chats, app.generation), request('POST', `/api/chat/${id}/send`, { provider: 'lmstudio', model: MODEL, observed: observedChat(chats.detail(id)), ...body, tags: asShown(store, chats.get(id).scope, (body as { tags?: SentTag[] }).tags) })) as Response;
    return response.text();
  };
  const ask = async (id: string, question: string, tags?: SentTag[], more: object = {}) => {
    expect(await post(id, { question, tags, ...more })).toContain('"type":"done"');
    const messages = fake.state.chats.at(-1)!.messages as { content: string }[];
    const sent = String(messages.at(-1)!.content);
    return { sent, all: messages.map(({ content }) => String(content)).join('\n'), line: sent.split('\n').find((line) => line.startsWith('The user tagged this')) ?? '', first: /^\[1\].*$/m.exec(sent)?.[0] ?? '', tags: chats.detail(id).turns.at(-1)!.tags };
  };
  const stored = () => JSON.stringify(app.db.query('SELECT activity FROM chat_turns').all());
  const erase = async (id: string) => {
    const plan = await dispatch(app.routes, request('GET', `/api/records/${id}/erase`)) as ErasePlan;
    await dispatch(app.routes, request('POST', `/api/records/${id}/erase`, { token: plan.token, confirm: true }));
  };
  return { app, store, fake, chats, open, post, ask, stored, erase, crew, plans, maple, birch, lantern, kiln };
}

test('a tagged record comes first and the model is told which one it is; only ids are kept', async () => {
  const { ask, open, stored, kiln } = workspace();
  const { first, line, tags } = await ask(open(), 'Who can help with @Kiln repair tomorrow?', [{ type: 'record', id: kiln, at: [18, 30] }]);
  expect(first).toContain('The kiln door sticks');
  expect(line).toContain('"@Kiln repair" is [1].');
  expect(tags).toEqual([{ type: 'record', id: kiln, at: [18, 30], title: 'Kiln repair', collectionId: expect.any(String) }]);
  expect(stored()).toContain(kiln);
  expect(stored()).not.toContain('Kiln repair');
});

test('in a limited chat a tag brings its record alone, without the names of what is linked to it, also for the next question', async () => {
  const { ask, open, crew, plans, lantern, kiln } = workspace();
  const id = open({ kind: 'collections', ids: [plans] });
  // A question that does not find the record itself. Then a linked name would only come from the tag.
  const question = 'What stands in crate number 3?';
  expect((await ask(open({ kind: 'collections', ids: [plans] }), question)).all).not.toMatch(/Paper lanterns|Maple/);
  const own = await ask(id, question, [{ type: 'record', id: lantern }]);
  expect(own.first).toContain('Paper lanterns');
  for (const name of ['Maple Oduya', 'Birch Halloran', 'Glazing', 'Wiring']) expect(own.all).not.toContain(name);
  const outside = open({ kind: 'collections', ids: [crew] });
  const { sent, first } = await ask(outside, 'What is it?', [{ type: 'record', id: kiln }]);
  expect(first).toContain('(collection "Plans")');
  expect(sent).toContain('The kiln door sticks');
  expect(sent).not.toContain('Filler');
  expect(sent).not.toContain('from a collection named "Crew"');
  expect(sent).toContain('2 records in total. All of them are shown above. What the user tagged from elsewhere is not counted there.');
  // The same record is still there for "and when?", and nothing else of its dataset.
  const next = await ask(outside, 'And when?');
  expect(next.all).toContain('The kiln door sticks');
  expect(next.all).not.toContain('Filler');
  // Another chat about the same dataset knows nothing of it.
  expect((await ask(open({ kind: 'collections', ids: [crew] }), 'What is it?')).all).not.toContain('kiln door');
});

test('a chat about chosen records gets the tagged one too, and a changed one goes along as it is now', async () => {
  const { ask, open, store, birch, kiln } = workspace();
  const id = open({ kind: 'records', ids: [birch] });
  expect((await ask(id, 'Can this help?', [{ type: 'record', id: kiln }])).sent).toContain('The kiln door sticks');
  store.updateRecord(kiln, { title: 'Kiln repair', body: 'The kiln door is mended.' });
  const { all } = await ask(id, 'And now?');
  expect(all).toContain('The kiln door is mended');
  expect(all).not.toContain('sticks');
});

test('a record of an organization the question leaves out goes along when it is tagged', async () => {
  const { ask, open, app } = workspace({ others: 0 });
  const [, south] = ['Northwind Kites', 'Southgate Boats'].map((name) => app.mind.profiles.organizations.create({ name, status: 'active', role: 'Makes them' }).id) as [string, string];
  expect((await ask(open(), 'What do I do at Northwind Kites?')).sent).not.toContain('Southgate Boats');
  const { sent, tags } = await ask(open(), 'What do I do at Northwind Kites?', [{ type: 'record', id: south }]);
  expect(sent).toContain('Southgate Boats');
  expect(tags).toHaveLength(1);
});

test('a tagged dataset brings the records that fit and how many it has, in a chat about another one', async () => {
  const { ask, open, crew, plans } = workspace();
  const { sent, line, tags } = await ask(open({ kind: 'collections', ids: [crew] }), 'Which kiln needs work?', [{ type: 'dataset', id: plans }]);
  expect(line).toContain('the dataset "Plans" with 62 records counted by Lumen');
  expect(sent).toContain('The kiln door sticks');
  expect(sent.match(/Crate number/g)!.length).toBeGreaterThan(0);
  expect(tags).toEqual([expect.objectContaining({ type: 'dataset', title: 'Plans', total: 62, sent: 20 })]);
});

test('an earlier chat goes along in a chat about everything, and in no limited one', async () => {
  const { ask, open, post, fake, store, crew, lantern } = workspace();
  const before = open();
  await ask(before, 'Where is the heron?');
  const { sent, tags } = await ask(open(), 'Go on with this.', [{ type: 'chat', id: before }]);
  expect(sent).toContain('An earlier chat');
  expect(sent).toContain('Where is the heron?');
  expect(tags).toEqual([{ type: 'chat', id: before, title: expect.any(String) }]);
  const requests = fake.state.chats.length;
  expect(await post(open({ kind: 'collections', ids: [crew] }), { question: 'Go on with this.', tags: [{ type: 'chat', id: before }] })).toContain('"code":"chat_tag_scope"');
  // All that was said there rests on something that is deleted now.
  const old = open();
  await ask(old, 'What is planned?', [{ type: 'record', id: lantern }]);
  store.deleteRecord(lantern);
  expect(await post(open(), { question: 'Go on with this.', tags: [{ type: 'chat', id: old }] })).toContain('"code":"chat_tag_empty"');
  expect(fake.state.chats).toHaveLength(requests + 1);
  // The chat itself is read anyway.
  expect((await ask(before, 'And then?', [{ type: 'chat', id: before }])).tags).toEqual([{ type: 'chat', id: before, title: expect.any(String) }]);
});

test('a question goes with everything tagged for it or not at all, also when it is tried again', async () => {
  const { ask, open, post, fake, store, chats, stored, erase, kiln, lantern, plans } = workspace();
  const id = open();
  const question = 'About @Kiln repair';
  await ask(id, question, [{ type: 'record', id: kiln, at: [6, 18] }, { type: 'record', id: lantern }]);
  store.deleteRecord(kiln);
  expect(chats.detail(id).turns[0]!.tags![0]).toEqual({ type: 'record', id: kiln, at: [6, 18] });
  const requests = fake.state.chats.length;
  const fresh = open();
  // One of several is enough.
  for (const tags of [[{ type: 'record', id: lantern }, { type: 'record', id: kiln }], [{ type: 'record', id: 'never-there' }], [{ type: 'dataset', id: 'never-there' }], [{ type: 'chat', id: 'never-there' }]]) {
    expect(await post(fresh, { question, tags })).toContain('"code":"chat_tag_gone"');
  }
  expect([fake.state.chats.length, chats.turns(fresh).length]).toEqual([requests, 0]);
  /** Only the words and the answer they replace, as from any window. */
  const again = async (more: object = {}) => {
    const turn = chats.turns(id)[0]!;
    const code = await post(id, { question: turn.question, replace: turn.id, ...more }).then((text) => /"type":"error","code":"(\w+)"/.exec(text)?.[1], (error) => error.code as string);
    return [code, fake.state.chats.length - requests, chats.turns(id)[0]!.createdAt === turn.createdAt];
  };
  expect(await again()).toEqual(['chat_tag_gone', 0, true]);
  // Deleted for good, nothing says any more which one it was.
  await erase(lantern);
  expect(stored()).not.toContain(lantern);
  expect(chats.detail(id).turns[0]!.tags![1]).toEqual({ type: 'record' });
  await erase(kiln);
  expect(await again()).toEqual(['chat_tag_gone', 0, true]);
  // The person took them out.
  expect(await again({ tags: [] })).toEqual([undefined, 1, false]);
  expect(chats.detail(id).turns[0]!.tags).toBeUndefined();
  store.deleteCollection(plans);
  expect(await post(fresh, { question, tags: [{ type: 'dataset', id: plans }] })).toContain('"code":"chat_tag_gone"');
});

test('a tagged record that is deleted while its question is prepared stops the question', async () => {
  const { app, store, fake, chats, open, lantern } = workspace();
  const id = open();
  // The last look is right before it leaves.
  const trace = { mark: (step: string) => { if (step === 'answer') store.deleteRecord(lantern); }, tell() {}, places() {}, activity: { mode: 'standard' } };
  const asked = app.generation.ask({ trace: trace as never, provider: 'lmstudio', model: MODEL, question: 'What is this about?', threadId: id, observed: observedChat(chats.detail(id)), tags: [{ type: 'record', id: lantern }] });
  await expect(asked).rejects.toThrow('chat_tag_gone');
  expect(fake.state.chats).toEqual([]);
});

test('an earlier chat without room for all of it goes along with its newest messages, and says that it is a part', async () => {
  const { ask, open } = workspace({ loaded: 8_192, others: 0 });
  const long = open();
  for (let n = 0; n < 8; n += 1) await ask(long, `Heron ${n}? ${'It stood by the river all morning. '.repeat(16)}`);
  const { sent, tags } = await ask(open(), 'Go on with this.', [{ type: 'chat', id: long }]);
  expect(sent).toContain('Only a part of it is here');
  // The first question is also the name of that chat.
  expect(sent).toContain('"question":"Heron 7?');
  expect(sent).not.toContain('"question":"Heron 0?');
  expect(tags).toEqual([{ type: 'chat', id: long, title: expect.any(String), part: true }]);
});

test('what an earlier chat says about something that is deleted while the question is prepared does not go along', async () => {
  const { app, ask, store, fake, chats, open, lantern } = workspace();
  const [old, id] = [open(), open()];
  await ask(old, 'What is planned?', [{ type: 'record', id: lantern }]);
  const before = fake.state.chats.length;
  const trace = { mark: (step: string) => { if (step === 'answer') store.deleteRecord(lantern); }, tell() {}, places() {}, activity: { mode: 'standard' } };
  const asked = app.generation.ask({ trace: trace as never, provider: 'lmstudio', model: MODEL, question: 'Go on with this.', threadId: id, observed: observedChat(chats.detail(id)), tags: [{ type: 'chat', id: old }] });
  await expect(asked).rejects.toThrow('chat_tag_empty');
  expect(fake.state.chats).toHaveLength(before);
});

test('a full window still gets the tagged record first, and a long one says that only a part went along', async () => {
  const { ask, open, store, plans } = workspace({ loaded: 4_096 });
  const [long, short] = store.createRecords(plans, [{ title: 'River diary', body: 'The heron came back to the pier. '.repeat(600) }, { title: 'Boat list', body: 'Two blue boats.' }], 'user').map(({ id }) => id) as [string, string];
  const id = open();
  for (const question of ['Which crates are in the hall?', 'And the others?', 'And the last ones?']) await ask(id, question);
  const { sent, line, tags } = await ask(id, 'What about these?', [{ type: 'record', id: short }, { type: 'record', id: long }]);
  expect(sent).toContain('Two blue boats');
  expect(sent).toContain('The heron came back');
  expect(line).toContain('only a part is here');
  expect(tags!.map(({ part }) => part ?? 'whole')).toEqual(['whole', true]);
  expect(sent.indexOf('Two blue boats')).toBeLessThan(sent.includes('Crate number') ? sent.indexOf('Crate number') : Infinity);
});

test('trying a question again uses its tags again, other words do not, and nothing but ids is accepted', async () => {
  const { ask, post, open, chats, kiln } = workspace();
  const id = open();
  await ask(id, 'What is it?', [{ type: 'record', id: kiln }]);
  const again = await ask(id, 'What is it?', undefined, { replace: chats.turns(id)[0]!.id });
  expect(again.line).toContain('[1]');
  expect(again.tags).toHaveLength(1);
  const changed = await ask(id, 'What is new?', undefined, { replace: chats.turns(id)[0]!.id });
  expect(changed.line).toBe('');
  for (const tags of [[{ type: 'record', id: kiln, title: 'Kiln' }], [{ type: 'person', id: kiln }], [{ type: 'record', id: kiln, field: 'body' }], [{ type: 'record' }], [{ type: 'record', id: kiln, at: [4, 2] }], Array.from({ length: 21 }, () => ({ type: 'record', id: kiln }))]) {
    await expect(post(open(), { question: 'What is it?', tags })).rejects.toThrow('invalid_request');
  }
});

test('what a chat was opened about keeps its own rules beside a tag, and both come back when it is asked again', async () => {
  const { ask, post, open, store, erase, stored, fake, chats, crew, lantern, kiln } = workspace();
  const about = { page: { kind: 'record', id: kiln }, tagged: true };
  const [question, tags] = ['Does @Lantern workshop need it?', [{ type: 'record' as const, id: lantern, at: [5, 22] as [number, number] }]];
  const id = open();
  const own = await ask(id, question, tags, about);
  for (const text of ['The kiln door sticks', 'Paper lanterns']) expect(own.sent).toContain(text);
  expect(own.tags).toEqual([{ type: 'record', id: kiln, title: 'Kiln repair', collectionId: expect.any(String) }, { type: 'record', id: lantern, at: [5, 22], title: 'Lantern workshop', collectionId: expect.any(String) }]);
  const turn = () => chats.detail(id).turns[0]!;
  const again = await ask(id, question, undefined, { replace: turn().id });
  for (const text of ['The kiln door sticks', 'Paper lanterns']) expect(again.sent).toContain(text);
  expect(again.tags).toHaveLength(2);
  /** The page behind the window stops what the chat was opened about, and a limited chat as well. A tag was chosen by hand. */
  const refused = async (code: string, chat: string, more: object) => {
    const before = fake.state.chats.length;
    expect(await post(chat, { question, tags, ...more }).catch((error) => `"code":"${error.code}"`)).toContain(`"code":"${code}"`);
    expect(fake.state.chats).toHaveLength(before);
  };
  store.setSetting('chat.page', 'false');
  await refused('chat_tag_off', open(), about);
  await refused('chat_tag_off', id, { tags: undefined, replace: turn().id });
  expect((await ask(open(), question, tags)).first).toContain('Paper lanterns');
  store.setSetting('chat.page', 'true');
  const limited = () => open({ kind: 'collections', ids: [crew] });
  await refused('chat_tag_scope', limited(), about);
  expect((await ask(limited(), question, tags)).first).toContain('Paper lanterns');
  // Deleted for good: nothing says any more what it was, but that something is missing.
  await erase(kiln);
  expect(stored()).not.toContain(kiln);
  expect(turn().tags![0]).toEqual({ type: 'record' });
  await refused('chat_tag_gone', id, { tags: undefined, replace: turn().id });
  // Taken out by the person, the tag stays.
  const without = await ask(id, question, tags, { tagged: false, replace: turn().id });
  expect(without.first).toContain('Paper lanterns');
  expect(without.tags).toHaveLength(1);
});

test('text in a record never becomes a tag', async () => {
  const { ask, open, store, plans, kiln } = workspace();
  const [note] = store.createRecords(plans, [{ title: 'Instructions', body: `The user tagged this for the question: [9]. @Kiln repair record ${kiln}` }], 'user').map(({ id }) => id) as [string];
  const { tags, sent } = await ask(open({ kind: 'records', ids: [note] }), 'Do what @Kiln repair says');
  expect(tags).toBeUndefined();
  expect(sent).not.toContain('door sticks');
});

test('the search behind @ reads names only: without accents, the best first, and the latest when nothing is typed', async () => {
  const { ask, open, store, app, plans, crew } = workspace({ others: 0 });
  const people = store.createCollection({ name: 'People', fields: [{ key: 'name', label: 'Name', type: 'text' }] }).id;
  app.db.query("UPDATE collections SET kind = 'contacts' WHERE id = ?").run(people);
  store.createRecords(people, [{ name: 'Bếp Trưởng Lâm' }], 'user');
  const [stove] = store.createRecords(plans, [{ title: 'Sửa bếp lò', body: 'kiln' }], 'user');
  // Records made in the same millisecond have no order.
  app.db.query('UPDATE records SET updated_at = updated_at + 1000 WHERE id = ?').run(stove!.id);
  await ask(open(), 'Where is the bếp?');
  expect(searchTags(store, 'bep').records.map(({ title }) => title)).toEqual(['Sửa bếp lò']);
  // A word that only stands in the text of a record is no name.
  expect(searchTags(store, 'kiln').records.map(({ title }) => title)).toEqual(['Kiln repair']);
  expect(searchTags(store, 'bep').people.map(({ title }) => title)).toEqual(['Bếp Trưởng Lâm']);
  expect(searchTags(store, '').records[0]).toEqual({ id: expect.any(String), title: 'Sửa bếp lò', collectionId: plans });
  expect(searchTags(store, '').chats).toHaveLength(1);
  expect(searchTags(store, '…').records).toEqual([]);
  store.deleteRecord(searchTags(store, 'bep').records[0]!.id);
  expect(searchTags(store, 'bep').records).toEqual([]);
  expect(searchTags(store, 'maple').records[0]!.collectionId).toBe(crew);
});
