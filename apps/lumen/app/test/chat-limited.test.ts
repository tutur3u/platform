// A chat that is limited to datasets sends nothing of the others, whoever sends: no text, title or value, and no word of a link.
import { afterEach, describe, expect, test } from 'bun:test';
import { type ChatScope, observedChat } from '../src/chat/types';
import { ChatChanges } from '../src/chat-changes/service';
import { PlanService } from '../src/plans/service';
import { Exchanges } from '../src/live-talk/exchanges';
import { RecordReader } from '../src/live-talk/reader';
import { RecordTalk } from '../src/live-talk/record-talk';
import { setRecords } from '../src/live-talk/switch';
import { dispatch } from '../src/server/router';
import { cleanUp, LEFT, limitedWorkshop, OUTSIDE } from './fixtures/limited-chat';
import { numberIn } from './talk';

afterEach(cleanUp);
const MODELS = [['a cloud model', 'cloud', 20_000_000_000], ['a large local model', 'local', 20_000_000_000], ['a small local model', 'local', 3_300_000_000]] as const;
const room = (bytes: number) => ({ tokens: 32_768, chars: 40_000, reply: 8_192, bytes });
const ASKED = 'Who makes the Lantern workshop, who pays and what comes before?';
/** With a word of each linked record, so that every one of them would be found. */
const CLOSE = 'Who blows glass, lays wiring, is paid or has a shift for the Lantern workshop?';

for (const [name, provider, bytes] of MODELS) describe(name, () => {
  for (const filler of [0, 60]) test(`gets only the chosen datasets, and links inside them (${filler} more records)`, async () => {
    const own = limitedWorkshop(room(bytes), filler);
    const { ask, calls, open, limited } = own;
    const chat = open(limited);
    const { all, input, turn } = await ask(chat, ASKED, (input) => `Paper lanterns [${numberIn(input, 'Lantern workshop')}].`, { provider });
    expect(all).toContain('river evening');
    // What is linked inside the dataset is still read as before.
    expect(all).toContain('after\\":\\"Kiln repair');
    expect(all).toContain('The door sticks');
    expect(all).toContain('waits for');
    expect(JSON.stringify(calls)).not.toMatch(OUTSIDE);
    // The person is told, and the model is not: neither with this question nor with the next one.
    expect(turn.activity?.elsewhere).toEqual(LEFT(own));
    expect(input.system + all).not.toMatch(/not used|left out|elsewhere/i);
    await ask(chat, 'And who else?', 'Nobody.', { provider });
    expect(JSON.stringify(calls)).not.toMatch(OUTSIDE);
  });

  test('gets them once they are included, and not any more when they are left out again', async () => {
    const { ask, open, limited, include } = limitedWorkshop(room(bytes), 0, true);
    const chat = open(limited);
    await ask(chat, ASKED, 'I do not know.', { provider });
    include(chat);
    const { all, turn } = await ask(chat, CLOSE, (input) => `Maple Oduya makes it [${numberIn(input, 'Lantern workshop')}], with amber glass [${numberIn(input, 'Maple Oduya')}].`, { provider });
    expect(all).toContain('Made by\\":\\"Maple Oduya');
    expect(all).toContain('Blows amber glass');
    expect(all).toContain('Quillfeather grant');
    expect(turn.activity?.elsewhere).toBeUndefined();
    expect((await ask(chat, 'What does she do?', 'She blows glass.', { provider })).all).toContain('Blows amber glass');
    include(chat, false);
    // Neither the records nor the answers that have their words.
    const after = await ask(chat, 'What about the Kiln repair?', 'The door sticks.', { provider });
    expect(after.all).not.toMatch(OUTSIDE);
    include(chat);
    expect((await ask(chat, 'And who makes it?', 'Yes.', { provider })).all).toContain('Maple Oduya makes it');
  });

  test('gets no answer of the same chat from before chats were held to their datasets, whatever it says', async () => {
    const { ask, open, limited, include, store } = limitedWorkshop(room(bytes), 0, true);
    const chat = open(limited);
    include(chat);
    expect((await ask(chat, CLOSE, (input) => `Maple Oduya makes it [${numberIn(input, 'Lantern workshop')}].`, { provider })).all).toContain('Paid in velvet');
    await ask(chat, 'Who pays for it?', 'It is Quillfeather, in velvet.', { provider });
    await ask(chat, 'What does the grant do?', 'Something was bankrolled.', { provider });
    await ask(chat, 'And the kiln?', 'The workshop waits for it.', { provider });
    await ask(chat, 'When is the river evening?', 'In spring.', { provider });
    // As an older Lumen left it: no choice, and nothing in the notes that says how far links were followed.
    store.setSetting('chat.linked', null);
    expect(JSON.stringify(store.db.query('SELECT activity FROM chat_turns').all())).not.toContain('within');
    const { all, turn } = await ask(chat, 'What about the Kiln repair?', 'It is the door.', { provider });
    expect(all).not.toMatch(OUTSIDE);
    // Nothing tells which of them had help from outside. What the person asked stays.
    for (const answer of ['The workshop waits for it.', 'In spring.']) expect(all).not.toContain(answer);
    expect(all).toContain('And the kiln?');
    expect(turn.activity?.apart).toBe(true);
    // From here on the chat has its answers again.
    const next = await ask(chat, 'Shorter?', 'The door.', { provider });
    expect(next.all).toContain('It is the door.');
    expect(next.turn.activity?.apart).toBeUndefined();
  });

  test('keeps answers that happen to share a word with a record it never got', async () => {
    const { ask, open, limited, store, maple } = limitedWorkshop(room(bytes));
    store.updateRecord(maple, { name: 'Maple Oduya', skill: 'Knows a festive banquet hall.' });
    const chat = open(limited);
    await ask(chat, 'Give me an idea for the Lantern workshop.', 'Make it a festive banquet.', { provider });
    expect((await ask(chat, 'Another one?', 'Yes.', { provider })).all).toContain('Make it a festive banquet.');
  });
});

test('research and its plan, trying again, and the page that is open', async () => {
  const own = limitedWorkshop(undefined, 60);
  const { ask, calls, open, limited, lantern, plans, maple } = own;
  const chat = open(limited);
  await ask(chat, ASKED, 'Paper lanterns.', { thinking: 'research' });
  expect(calls).toHaveLength(2);
  expect(calls[0]!.messages[0]!.content).toContain('river evening');
  const { turn } = await ask(chat, ASKED, 'Paper lanterns.');
  await ask(chat, ASKED, 'Lanterns of paper.', { replace: turn.id });
  for (const page of [{ kind: 'record', id: lantern }, { kind: 'record', id: maple }, { kind: 'selected', ids: [lantern, maple] }, { kind: 'dataset', dataset: plans, f: { made_by: { in: [maple] } } },
    { kind: 'calendar', from: '2020-02-01', to: '2020-02-29' }] as const) await ask(chat, 'What is this?', 'A plan.', { page: page as never });
  const all = JSON.stringify(calls);
  expect(all).not.toMatch(OUTSIDE);
  // A list that is filtered by one of them does not point to it either.
  expect(all).not.toContain(maple);
  expect(all).toContain('a filter that is not named here');
  // Included, what the page itself brings still names nobody from outside. Only what the question finds does.
  own.include(chat);
  expect((await ask(chat, 'What stands in crate number 3?', 'A crate.', { page: { kind: 'dataset', dataset: plans, f: { made_by: { in: [maple] } } } })).last).not.toContain(maple);
});

test('a question to one dataset or to several outside of a chat stays in them', async () => {
  const { app, store, plans, kiln, lantern } = limitedWorkshop();
  const { GenerationService } = await import('../src/generate/service');
  const sent: string[] = [];
  const generation = new GenerationService(store, [{ id: 'cloud', label: 'cloud', defaultModel: 'm', ready: async () => true, generate: async () => [], prepareText: async () => async (input) => { sent.push(JSON.stringify(input)); return 'Yes.'; } }]);
  const base = { provider: 'cloud', model: 'm', question: ASKED };
  // The page of a dataset, a tool with one dataset, with several, and with chosen records.
  await generation.ask({ ...base, collectionId: plans });
  await generation.ask({ ...base, collectionIds: [plans] });
  await generation.ask({ ...base, collectionId: plans, expandLinks: false });
  await generation.ask({ ...base, recordIds: [lantern, kiln] });
  expect(sent).toHaveLength(4);
  for (const text of sent) { expect(text).toContain('river evening'); expect(text).not.toMatch(OUTSIDE); }
  await generation.ask({ ...base });
  expect(sent.at(-1)).toMatch(/Maple Oduya/);
  expect(app.store).toBe(store);
});

test('a chat about chosen records stays closed, and one about everything open', async () => {
  const { ask, open, lantern } = limitedWorkshop();
  const closed = await ask(open({ kind: 'records', ids: [lantern] }), ASKED);
  expect(closed.all).toContain('river evening');
  expect(closed.all).not.toMatch(OUTSIDE);
  const wide = await ask(open(), ASKED);
  expect(wide.all).toContain('Made by\\":\\"Maple Oduya');
  expect(wide.all).toContain('bankrolled');
  for (const { turn } of [closed, wide]) expect(turn.activity?.elsewhere).toBeUndefined();
});

test('many links that lead out do not hide one that stays inside', async () => {
  const { ask, open, limited, store, relationships, plans, crew } = limitedWorkshop(undefined, 60);
  const [hub, ...rest] = store.createRecords(plans, [{ title: 'Harbour fair', body: 'Stalls by the pier.' }, ...Array.from({ length: 40 }, () => ({ title: 'Awning order', body: 'Striped canvas, nine metres.' }))], 'user').map(({ id }) => id) as [string, ...string[]];
  // Links are read in the order of their ids, so this one comes after all that lead out.
  const spoke = rest.sort().at(-1)!;
  for (const id of rest.slice(0, -1)) store.deleteRecord(id);
  store.db.query('UPDATE records SET created_at = 1, updated_at = 1 WHERE id IN (?, ?)').run(hub, spoke);
  for (const { id } of store.createRecords(crew, Array.from({ length: 100 }, (_, n) => ({ name: `Maple ${n}`, skill: 'amber' })), 'user')) if (id < spoke) relationships.create({ sourceId: hub, targetId: id, label: '' });
  relationships.create({ sourceId: hub, targetId: spoke, label: 'needs' });
  expect(store.links.neighbours([hub], 50)).toHaveLength(50);
  expect(store.links.neighbours([hub], 50)).not.toContain(spoke);
  const { all } = await ask(open(limited), 'What does the Harbour fair need?');
  expect(all).toContain('Striped canvas');
  expect(all).not.toMatch(OUTSIDE);
});

describe('a spoken talk', () => {
  function spoken(own: ReturnType<typeof limitedWorkshop>, scope = own.limited, linked?: boolean) {
    setRecords(own.store, { on: true, paid: true });
    const chat = own.open(scope);
    if (linked !== undefined) own.include(chat, linked);
    const talk = new RecordTalk({ store: own.store, chat: own.chats }, { threadId: chat, observed: observedChat(own.chats.detail(chat)), locale: 'en' });
    talk.exchanges = new Exchanges(() => {});
    talk.exchanges.speech({ type: 'speech', id: 'u', role: 'user', text: ASKED, state: 'stop' });
    const look = async (name: string, input: Record<string, unknown> = {}) => JSON.stringify((await talk.call(name, input, talk.exchanges.asking(), () => {}))().result);
    return { chat, talk, look };
  }

  test('gives nothing of other datasets to Google, whatever it looks up', async () => {
    const own = limitedWorkshop();
    const { chat, talk, look } = spoken(own);
    const found = await look('search_records', { query: 'Lantern workshop' });
    expect(found).toContain('river evening');
    const ref = /\[(\d+)\][^\n]*?Lantern workshop/.exec(JSON.parse(found).records as string)![1];
    const all = [found, await look('open_record', { ref: `1-${ref}` }), await look('whats_due'), await look('list_datasets'), talk.instruction].join('\n');
    expect(all).toContain('Monday, 3 February 2020');
    expect(all).not.toMatch(OUTSIDE);
    const exchange = talk.exchanges.asking();
    exchange.said = 'The Lantern workshop makes paper lanterns.';
    talk.save(exchange);
    const [turn] = own.chats.turns(chat);
    expect(turn!.activity?.elsewhere).toEqual(LEFT(own));
    expect(turn!.activity?.given?.within).toEqual([own.plans]);
    talk.close();
  });

  test('what is due names no organization from outside, in a chat about chosen records either', () => {
    const own = limitedWorkshop();
    const reader = new RecordReader(own.store);
    const due = (scope: ChatScope, linked = false) => {
      const chat = own.open(scope);
      if (linked) own.include(chat);
      return reader.due({ threadId: chat, observed: observedChat(own.chats.detail(chat)), question: '', heard: 'What is due?', locale: 'en' }).text;
    };
    for (const scope of [own.limited, { kind: 'records', ids: [own.lantern] }] as ChatScope[]) {
      expect(due(scope)).toContain('Lantern workshop');
      expect(due(scope)).not.toMatch(OUTSIDE);
    }
    expect(due(own.limited, true)).toContain('Fernlight');
    expect(due({ kind: 'all' })).toContain('Fernlight');
    reader.close();
  });

  test('has linked records when the chat includes them, and ends when that changes', async () => {
    const own = limitedWorkshop();
    const { chat, talk, look } = spoken(own, own.limited, true);
    expect(await look('search_records', { query: 'Lantern workshop' })).toContain('Maple Oduya');
    expect(talk.allowed()).toBe(true);
    own.include(chat, false);
    expect(talk.allowed()).toBe(false);
    talk.close();
  });
});

test('drafts and changes from a limited chat are made without anything from outside', async () => {
  const own = limitedWorkshop();
  const { store, relationships, chats, limited, open } = own;
  const prompts: string[] = [];
  const generation = { workspaceText: async (request: { system: string; prompt: string }) => { prompts.push(request.system + request.prompt); return { text: '{"message":"statement","agrees":false,"changes":[]}', model: 'm', usage: undefined }; } } as never;
  const chat = open(limited);
  own.include(chat, false);
  // The person names somebody from outside, which is theirs to say. Nothing else of that record may come with it.
  const said = 'The Lantern workshop is done with Maple Oduya.';
  const turn = (await own.ask(chat, said, 'Noted.')).turn;
  const plans = new PlanService(store, relationships, generation);
  await plans.generate(chat, turn.id, { provider: 'cloud', model: 'm', turnRevision: turn.createdAt, source: 'question', locale: 'en', scope: limited, previous: null }).catch(() => {});
  const changes = new ChatChanges(store, relationships, generation, undefined, Date.now, 1);
  const sent = changes.sending(true, undefined, false);
  changes.answered(chat, chats.turns(chat).at(-1)!, sent);
  for (let wait = 0; wait < 200 && prompts.length < 2; wait += 1) await Bun.sleep(5);
  expect(prompts).toHaveLength(2);
  for (const prompt of prompts) {
    expect(prompt).toContain('Lantern workshop');
    expect(prompt.replaceAll(said, '').replaceAll('Maple Oduya', '')).not.toMatch(OUTSIDE);
    expect(prompt).not.toContain(own.maple);
  }
});

test('the page of a dataset asks through the same rule', async () => {
  const { app, plans } = limitedWorkshop();
  // No provider is set up here, so this only shows that the address is there and refuses before it sends anything.
  await expect((async () => dispatch(app.routes, new Request(`http://localhost/api/collections/${plans}/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: 'x', provider: 'nobody' }) })))()).rejects.toThrow();
});
