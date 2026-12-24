// What an outside record leaves behind elsewhere: in an older answer, in a [[link]], in the lines about the user, on a page
// and in a field that is gone. None of it goes along in a chat that is limited to datasets.
import { afterEach, describe, expect, test } from 'bun:test';
import { withoutOutside } from '../src/chat/outside-titles';
import { observedChat } from '../src/chat/types';
import { Exchanges } from '../src/live-talk/exchanges';
import { RecordTalk } from '../src/live-talk/record-talk';
import { setRecords } from '../src/live-talk/switch';
import { ORGANIZATIONS } from '../src/mind/types';
import { PlanService } from '../src/plans/service';
import { organizationLens } from '../src/profile/lens';
import { cleanUp, limitedWorkshop, OUTSIDE } from './fixtures/limited-chat';
import { numberIn } from './talk';

afterEach(cleanUp);
const ASKED = 'Who makes the Lantern workshop, who pays and what comes before?';
const LATER = 'What about the Kiln repair?';
/** Also what stands only in the text of the organization, in a fact and in the person's own profile. */
const AWAY = new RegExp(`${OUTSIDE.source}|marigold|Nettlebank|zither`, 'i');
type Own = ReturnType<typeof limitedWorkshop>;
const profiled = (own: Own) => {
  own.app.mind.profiles.organizations.save(own.organization, { ...own.store.getRecord(own.organization).data, goals: 'Win the marigold prize for a lantern workshop.' });
  own.app.mind.profiles.save('me', { name: 'Me', goals: 'Learn to play the zither.' });
  return own;
};

describe('an older answer', () => {
  for (const provider of ['cloud', 'local']) for (const cites of [true, false]) for (const upgraded of [true, false]) test(`about an organization stays out: ${provider}, ${cites ? 'cited' : 'only named'}, ${upgraded ? 'from an older Lumen' : 'left out again'}`, async () => {
    const own = profiled(limitedWorkshop(undefined, 0, true));
    const { ask, open, include, limited, relationships, lantern, organization, store } = own;
    relationships.create({ sourceId: lantern, targetId: organization, label: '' });
    const chat = open(limited);
    include(chat);
    const first = await ask(chat, ASKED, (input) => `It belongs to Fernlight Studio, which wants the marigold prize${cites ? ` [${numberIn(input, 'marigold')}]` : ''}.`, { provider });
    expect(first.all).toContain('marigold');
    if (upgraded) store.setSetting('chat.linked', null); else include(chat, false);
    const { all, turn } = await ask(chat, LATER, 'The door sticks.', { provider });
    expect(all).not.toMatch(AWAY);
    expect(all).toContain('Who makes the Lantern workshop');
    // The person is told why "make that shorter" would not work, once.
    expect(turn.activity?.apart).toBe(true);
    const next = await ask(chat, 'Shorter?', 'The door.', { provider });
    expect(next.all).toContain('The door sticks.');
    expect(next.all).not.toMatch(AWAY);
    expect(next.turn.activity?.apart).toBeUndefined();
    include(chat);
    expect((await ask(chat, 'And whose is it?', 'Yes.', { provider })).all).toContain('It belongs to Fernlight Studio');
  });

  test('says nothing of outside by a number, the name of a dataset, a fact, or the word of a connection whose record is deleted since', async () => {
    const { ask, open, include, limited, store, maple, grant } = limitedWorkshop(undefined, 0, true);
    store.db.query("INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, updated_at) VALUES ('f1', ?, 'Trained at', 'Nettlebank', 1, 'current', 'user', 1)").run(maple);
    const chat = open(limited);
    include(chat);
    await ask(chat, ASKED, 'One person in Crew and one entry in Ledger belong to it.');
    await ask(chat, ASKED, 'She trained at Nettlebank.');
    await ask(chat, ASKED, 'It was bankrolled, for 4711 in all.');
    include(chat, false);
    store.deleteRecord(grant);
    const { all } = await ask(chat, LATER);
    expect(all).not.toMatch(AWAY);
    expect(all).not.toContain('4711');
  });

  test('from other datasets than now stays out too, and one from fewer goes along', async () => {
    const { ask, chats, open, limited, plans, shifts } = limitedWorkshop();
    const chat = open({ kind: 'collections', ids: [plans, shifts] });
    await ask(chat, 'What is the Gannet harpoon shift for?', 'For the lanterns.');
    chats.update(chat, { scope: limited });
    const { all, turn } = await ask(chat, LATER, 'The door sticks.');
    expect(all).not.toContain('For the lanterns.');
    expect(turn.activity?.apart).toBe(true);
    chats.update(chat, { scope: { kind: 'collections', ids: [plans, shifts] } });
    const wider = await ask(chat, 'Shorter?', 'Door.');
    expect(wider.all).toContain('For the lanterns.');
    expect(wider.all).toContain('The door sticks.');
    expect(wider.turn.activity?.apart).toBeUndefined();
  });

  test('is no reason to say anything in a chat about everything or about chosen records', async () => {
    const { ask, open, lantern } = limitedWorkshop();
    for (const chat of [open(), open({ kind: 'records', ids: [lantern] })]) {
      await ask(chat, 'What is planned?', 'Paper lanterns by the river.');
      const { all, turn } = await ask(chat, 'Shorter?', 'Lanterns.');
      expect(all).toContain('Paper lanterns by the river.');
      expect(turn.activity?.apart).toBeUndefined();
    }
  });

  test('is not made into a plan either, also when linked records are left out while that waits', async () => {
    const own = limitedWorkshop(undefined, 0, true);
    const { ask, chats, open, include, limited, relationships, store } = own;
    const sent: string[] = [];
    let before = () => {};
    const generation = { workspaceText: async ({ prompt, kept }: { prompt: string; kept: () => void }) => { before(); kept(); sent.push(prompt); return { text: '{"question":"Which one?"}', model: 'm' }; } } as never;
    const plans = new PlanService(store, relationships, generation);
    const chat = open(limited);
    include(chat);
    const { turn } = await ask(chat, ASKED, 'Ask Maple Oduya for amber glass.');
    let previous: string | null = null;
    const draft = async (id: string, createdAt: number, source: 'answer' | 'question') => {
      const plan = await plans.generate(chat, id, { provider: 'cloud', model: 'm', turnRevision: createdAt, source, locale: 'en', scope: limited, previous });
      previous = plan.id;
      return plan;
    };
    before = () => include(chat, false);
    expect(await draft(turn.id, turn.createdAt, 'answer')).toMatchObject({ status: 'failed', error: 'plan_elsewhere' });
    before = () => {};
    await expect(draft(turn.id, turn.createdAt, 'answer')).rejects.toThrow('plan_elsewhere');
    expect(sent).toEqual([]);
    // The person's own message can be used, and the answer again once linked records are included.
    await draft(turn.id, turn.createdAt, 'question');
    expect(sent.at(-1)).not.toMatch(OUTSIDE);
    include(chat);
    await draft(turn.id, turn.createdAt, 'answer');
    expect(sent.at(-1)).toContain('amber glass');
    include(chat, false);
    const { turn: inside } = await ask(chat, LATER, 'Repair the door.');
    previous = null;
    await draft(inside.id, inside.createdAt, 'answer');
    expect(sent.at(-1)).toContain('Repair the door.');
    expect(chats.turns(chat)).toHaveLength(2);
  });
});

describe('a [[link]] in the text of a chosen record', () => {
  test('goes without its title when that record is outside, unless the person said the name', async () => {
    const own = limitedWorkshop();
    const { ask, open, include, limited, store, kiln, crew } = own;
    store.updateRecord(kiln, { ...store.getRecord(kiln).data, body: 'Ask [[Maple Oduya]] or [[Birch Halloran|the other one]] about the door of [[Fernlight Studio]], after the [[Lantern workshop]].' });
    const chat = open(limited);
    const { all, turn } = await ask(chat, LATER);
    expect(all).not.toMatch(OUTSIDE);
    expect(all).not.toContain('the other one');
    expect(all).toContain('about the door of');
    expect(all).toContain('[[Lantern workshop]]');
    expect(turn.activity?.elsewhere?.[crew]).toBe(2);
    const named = await ask(chat, 'What does Maple Oduya do for the Kiln repair?');
    expect(named.all).toContain('[[Maple Oduya]]');
    expect(named.all.replaceAll('Maple Oduya', '')).not.toMatch(OUTSIDE);
    include(chat);
    expect((await ask(chat, LATER)).all).toContain('[[Birch Halloran|the other one]]');
  });

  test('to an organization does not say whose the record is, where the part with the link was not sent', () => {
    const { store, plans, kiln } = limitedWorkshop();
    const mark = (body: string) => {
      store.updateRecord(kiln, { ...store.getRecord(kiln).data, body });
      return organizationLens(store, '', (id) => store.getRecord(id).collectionId === plans).about(store.getRecord(kiln), 'The door sticks.');
    };
    expect(mark('The door sticks. Ask [[Fernlight Studio]].')).toBe('');
    // In ordinary words it is what the record says itself.
    expect(mark('The door sticks. Ask [[Fernlight Studio]], as Fernlight Studio pays.')).toContain('Fernlight Studio');
  });

  test('is found where a text was cut, in JSON, and with another title since', () => {
    const { store, plans, crew, kiln, maple } = limitedWorkshop();
    store.updateRecord(kiln, { ...store.getRecord(kiln).data, body: 'Ask [[Maple Oduya]] about the door.' });
    store.createRecords(crew, [{ name: 'Reed "Pip" Marlowe' }], 'user');
    const clean = (text: string, own = '') => withoutOutside(store, [plans], own)(text);
    expect(clean('Ask [[Maple Oduya]] and [[Kiln repair]].')).toBe('Ask … and [[Kiln repair]].');
    expect(clean('Ask [[maple oduya|her]] today.')).toBe('Ask … today.');
    expect(clean(JSON.stringify({ body: 'Ask [[Reed "Pip" Marlowe]].' }))).toBe('{"body":"Ask …."}');
    for (const cut of ['Ask [[Maple Od', 'Ask [[Maple Oduya', '{"body":"Ask [[Maple Od"}', 'Ask [[Maple Od…']) expect(clean(cut)).not.toMatch(OUTSIDE);
    expect(clean('{"excerpt":"Oduya]] about the door."}')).toBe('{"excerpt":"… about the door."}');
    // What is no link to a record outside stays as it is.
    for (const text of ['Ask [[Nobody at all]].', 'Ask [[Lantern work', 'a list [[1, 2], [3]]', 'Maple Oduya', '[[Kiln repair]]']) expect(clean(text)).toBe(text);
    expect(clean('Ask [[Maple Oduya]].', 'Who is Maple Oduya?')).toBe('Ask [[Maple Oduya]].');
    // Cut between its two closing brackets, as a value of a plan card is, with a space before the mark.
    for (const cut of ['Ask [[Maple Oduya]', 'Ask [[Maple Oduya]…', 'Ask [[Maple Oduya] …', 'Ask [[Maple Oduya|her]…', '{"body":"Ask [[Maple Oduya]"}', 'Ask [[Maple Od …']) expect(clean(cut)).not.toMatch(OUTSIDE);
    expect(clean('Ask [[Maple Oduya]…', 'Who is Maple Oduya?')).toBe('Ask [[Maple Oduya]…');
    expect(clean('Ask [[Maple Od…', 'Who is Maple Oduya?')).toBe('Ask [[Maple Od…');
    for (const text of ['Ask [[Lantern workshop]…', 'a list [[1, 2]']) expect(clean(text)).toBe(text);
    store.updateRecord(maple, { ...store.getRecord(maple).data, name: 'Somebody else' });
    expect(clean('Ask [[Maple Oduya]].')).toBe('Ask ….');
  });

  test('is found in an older text too, when the link was taken out since, also where it was cut or the record has another title', async () => {
    for (const renamed of [false, true]) for (const pad of [0, 143, 148, 152, 156]) {
      const { ask, open, include, limited, store, plans, kiln, maple } = limitedWorkshop();
      const write = (body: string) => store.updateRecord(kiln, { ...store.getRecord(kiln).data, body });
      write(`${'x'.repeat(pad)} Ask [[Maple Oduya]] and [[Lantern workshop]].`);
      write('The door sticks again.');
      if (renamed) store.updateRecord(maple, { ...store.getRecord(maple).data, name: 'Somebody else' });
      const clean = (text: string, own = '') => withoutOutside(store, [plans], own)(text);
      for (const cut of ['Ask [[Maple Oduya]].', 'Ask [[Maple Oduya', 'Ask [[Maple Oduy…', 'Ask [[Maple Oduya]…']) expect(clean(cut)).not.toMatch(OUTSIDE);
      expect(clean('Ask [[Maple Oduy…', 'Who is Maple Oduya?')).toBe('Ask [[Maple Oduy…');
      expect(clean('Ask [[Lantern workshop]].')).toBe('Ask [[Lantern workshop]].');
      const chat = open(limited);
      const { all } = await ask(chat, 'What changed today?');
      // The older text does go along, or this would show nothing.
      expect(all).toContain(pad ? 'x'.repeat(pad) : 'Ask …');
      expect(all).not.toMatch(OUTSIDE);
      include(chat);
      if (!pad) expect((await ask(chat, 'What changed today?')).all).toContain('[[Maple Oduya]]');
    }
  });

  test('does not take the word of a connection that is gone for a title', () => {
    const { store, relationships, plans, crew, lantern, birch } = limitedWorkshop();
    const { relationship } = relationships.create({ sourceId: lantern, targetId: birch, label: 'river evening' });
    relationships.remove(relationship.id);
    expect(withoutOutside(store, [plans], '')('After the [[river evening]].')).toBe('After the [[river evening]].');
    // A link that led to a plan does not keep the name for a person who has it now.
    const [plan] = store.createRecords(plans, [{ title: 'Willow Tarn' }], 'user');
    store.updateRecord(lantern, { ...store.getRecord(lantern).data, body: 'After [[Willow Tarn]].' });
    store.updateRecord(lantern, { ...store.getRecord(lantern).data, body: 'Later.' });
    store.updateRecord(plan!.id, { title: 'Another plan' });
    expect(withoutOutside(store, [plans], '')('After [[Willow Tarn]].')).toBe('After [[Willow Tarn]].');
    store.createRecords(crew, [{ name: 'Willow Tarn' }], 'user');
    expect(withoutOutside(store, [plans], '')('After [[Willow Tarn]].')).toBe('After ….');
  });
});

describe('a short title outside', () => {
  const SHORT = [['Lan', 'What is planned for the kiln?'], ['An', 'What stands and falls with the kiln?'], ['Mai', 'What is the remainder?'], ['Ann', 'What is the annual plan?'], ['Đan', 'Ai đang sửa lò?'], ['Hà', 'Nhà nào có lò?']] as const;

  test('counts as written by the person only as whole words, in any script and form', () => {
    const { store, plans, crew, kiln } = limitedWorkshop();
    store.createRecords(crew, SHORT.map(([name]) => ({ name })), 'user');
    store.createRecords(crew, [{ name: 'C++ (Lan)' }], 'user');
    store.updateRecord(kiln, { ...store.getRecord(kiln).data, body: [...SHORT.map(([name]) => `[[${name}]]`), '[[C++ (Lan)]]'].join(' ') });
    const clean = (text: string, own: string) => withoutOutside(store, [plans], own)(text);
    for (const [name, question] of SHORT) {
      const text = `Ask [[${name}]] about it.`;
      expect(clean(text, question)).toBe('Ask … about it.');
      expect(clean(`Ask [[${name}]…`, question)).not.toContain(name);
      for (const form of ['NFC', 'NFD'] as const) for (const own of [`${name}?`, `Does (${name.toLowerCase()}) know?`, `What does ${name}, or "${name}", say?`]) expect(clean(text, own.normalize(form))).toBe(text);
      expect(clean(text.normalize('NFD'), question)).toBe('Ask … about it.');
      expect(clean(text.normalize('NFD'), `Where is ${name}?`)).toBe(text.normalize('NFD'));
      for (const own of [`${name}7`, `7${name}`, `${name}\u0323`]) expect(clean(text, own)).toBe('Ask … about it.');
    }
    // Signs in a name are no pattern.
    expect(clean('Ask [[C++ (Lan)]].', 'Who is C++ (Lan)?')).toBe('Ask [[C++ (Lan)]].');
    expect(clean('Ask [[C++ (Lan)]].', 'Who is Lan?')).toBe('Ask ….');
  });

  test('goes to no model when the question only has its letters', async () => {
    const { ask, open, limited, store, kiln, crew } = limitedWorkshop();
    store.createRecords(crew, [{ name: 'Lan' }], 'user');
    store.updateRecord(kiln, { ...store.getRecord(kiln).data, body: 'Ask [[Lan]] about the door.' });
    for (const provider of ['cloud', 'local']) {
      const chat = open(limited);
      const { all } = await ask(chat, 'What is planned for the Kiln repair?', 'The door.', { provider });
      expect(all).toContain('about the door');
      expect(all).not.toContain('[[Lan]]');
      expect((await ask(chat, 'What does Lan say?', 'Nothing.', { provider })).all).toContain('[[Lan]]');
    }
  });
});

test('the lines about the user go only into a limited chat that has their dataset', async () => {
  const own = profiled(limitedWorkshop());
  const { ask, open, include, limited, organization, plans, lantern, store } = own;
  store.setSetting('mind.recall', 'true');
  const chat = open(limited);
  const { all, turn } = await ask(chat, ASKED);
  expect(all).toContain('river evening');
  expect(all).not.toMatch(AWAY);
  expect(turn.activity?.recalled).toBeUndefined();
  // With the organizations chosen, only those.
  const both = await ask(open({ kind: 'collections', ids: [plans, ORGANIZATIONS] }), 'What is planned?');
  expect(both.all).toContain('About the user');
  expect(both.all).toContain('marigold');
  expect(both.all).not.toContain('zither');
  expect(both.turn.activity?.recalled?.about).toEqual([organization]);
  // Everywhere else as before.
  include(chat);
  for (const other of [chat, open(), open({ kind: 'records', ids: [lantern] })]) {
    const { all } = await ask(other, 'What is planned?');
    expect(all).toContain('marigold');
    expect(all).toContain('zither');
  }
});

test('a page of all records that is narrowed to another dataset does not point to it', async () => {
  const { ask, open, limited, plans, crew } = limitedWorkshop();
  const chat = open(limited);
  const page = (ids: string[]) => ({ page: { kind: 'dataset', f: { collection: { in: ids } } } as never });
  const { all } = await ask(chat, 'What is this?', 'Yes.', page([plans, crew]));
  expect(all).not.toContain(crew);
  expect(all).toContain('a filter that is not named here');
  expect((await ask(chat, 'What is this?', 'Yes.', page([plans]))).last).not.toContain('a filter that is not named here');
  expect((await ask(open(), 'What is this?', 'Yes.', page([plans, crew]))).last).not.toContain('a filter that is not named here');
});

test('a linked field that was taken out of its dataset leaves no id of a record outside', async () => {
  const { ask, open, limited, store, plans, maple, birch, kiln } = limitedWorkshop();
  store.updateFields(plans, store.getCollection(plans).fields.filter(({ key }) => key !== 'made_by' && key !== 'after'));
  const { all } = await ask(open(limited), ASKED);
  for (const id of [maple, birch]) expect(all).not.toContain(id);
  expect(all).not.toMatch(OUTSIDE);
  // One that stays inside is as before.
  expect(all).toContain(kiln);
});

describe('a spoken talk', () => {
  const spoken = (own: Own, chat: string, text = ASKED) => {
    const talk = new RecordTalk({ store: own.store, chat: own.chats }, { threadId: chat, observed: observedChat(own.chats.detail(chat)), locale: 'en' });
    talk.exchanges = new Exchanges(() => {});
    talk.exchanges.speech({ type: 'speech', id: 'u', role: 'user', text, state: 'stop' });
    return talk;
  };

  test('does not get a lookup that was made while linked records were included for a moment', async () => {
    const own = limitedWorkshop();
    setRecords(own.store, { on: true, paid: true });
    const chat = own.open(own.limited);
    const talk = spoken(own, chat);
    const look = () => talk.call('search_records', { query: 'Lantern workshop' }, talk.exchanges.asking(), () => {});
    own.include(chat);
    const give = await look();
    own.include(chat, false);
    const refused = JSON.stringify(give());
    expect(refused).toContain('Make the same lookup once more');
    expect(refused).not.toMatch(OUTSIDE);
    const again = JSON.stringify((await look())());
    expect(again).toContain('river evening');
    expect(again).not.toMatch(OUTSIDE);
    talk.close();
  });

  test('gets the title of a record outside only when the person said it, not when Gemini searches for it', async () => {
    const own = limitedWorkshop();
    own.store.updateRecord(own.kiln, { ...own.store.getRecord(own.kiln).data, body: 'Ask [[Maple Oduya]] about the door.' });
    setRecords(own.store, { on: true, paid: true });
    for (const [text, said] of [['Tell me more.', false], ['What does Maple Oduya do?', true]] as const) {
      const talk = spoken(own, own.open(own.limited), text);
      const found = JSON.stringify((await talk.call('search_records', { query: 'Maple Oduya Kiln repair' }, talk.exchanges.asking(), () => {}))().result);
      expect(found).toContain('about the door');
      expect(found.includes('[[Maple Oduya]]')).toBe(said);
      if (!said) expect(found).not.toMatch(OUTSIDE);
      talk.close();
    }
  });

  test('opens a record without the titles of its links to outside', async () => {
    const own = limitedWorkshop();
    const { store, kiln } = own;
    store.updateRecord(kiln, { ...store.getRecord(kiln).data, body: 'Ask [[Maple Oduya]] about the door.' });
    setRecords(store, { on: true, paid: true });
    const talk = spoken(own, own.open(own.limited));
    const look = async (name: string, input: Record<string, unknown>) => JSON.stringify((await talk.call(name, input, talk.exchanges.asking(), () => {}))().result);
    const found = await look('search_records', { query: 'Kiln repair' });
    const ref = /\[(\d+)\][^\n]*?"title":"Kiln repair"/.exec(JSON.parse(found).records as string)![1];
    const opened = await look('open_record', { ref: `1-${ref}` });
    expect(opened).toContain('about the door');
    expect(found + opened).not.toMatch(OUTSIDE);
    talk.close();
  });

  test('an answer without any lookup goes along later, unless linked records were included', async () => {
    const own = limitedWorkshop();
    setRecords(own.store, { on: true, paid: true });
    for (const linked of [false, true]) {
      const chat = own.open(own.limited);
      if (linked) own.include(chat);
      const talk = spoken(own, chat);
      const exchange = talk.exchanges.asking();
      exchange.said = 'Hello, I am listening.';
      talk.save(exchange);
      talk.close();
      own.include(chat, false);
      expect((await own.ask(chat, LATER)).all.includes('Hello, I am listening.')).toBe(!linked);
    }
  });
});
