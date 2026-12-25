// What becomes of an item tagged with @ after its question: when the chat is limited later, when a limited chat was tagged,
// when something goes away while the question is on its way, and what a new title or the search for facts gets of it.
import { afterEach, describe, expect, test } from 'bun:test';
import type { SentTag } from '../src/chat-tags/sent';
import { newTitle } from '../src/chat/new-title';
import { ChatStore } from '../src/chat/store';
import { type ChatScope, observedChat } from '../src/chat/types';
import { ownWords } from '../src/chat-tags/names';
import { GenerationService } from '../src/generate/service';
import type { TextInput } from '../src/generate/types';
import { evidenceFor } from '../src/plan-card/evidence';
import { turnOf } from '../src/chat-changes/turns';
import { cleanUp, limitedWorkshop } from './fixtures/limited-chat';
import { waitingRoom } from './fixtures/waiting-room';

afterEach(cleanUp);
type Workshop = ReturnType<typeof limitedWorkshop>;
/** The workshop with one more dataset that has nothing to do with the others. */
function garden(room?: Parameters<typeof limitedWorkshop>[0]) {
  const own = limitedWorkshop(room);
  const field = (key: string, label: string) => ({ key, label, type: 'text' as const });
  const make = (name: string, title: string, body: string) => {
    const id = own.store.createCollection({ name, fields: [field('title', 'Title'), field('body', 'Body')] }).id;
    return { id, record: own.store.createRecords(id, [{ title, body }], 'user')[0]!.id };
  };
  const [beans, shed] = [make('Garden', 'Bean row', 'Sow in warm soil.'), make('Shed', 'Tool list', 'Three rakes.')];
  const only = (...ids: string[]): ChatScope => ({ kind: 'collections', ids });
  return { ...own, beans, shed, only };
}
const record = (id: string, at?: [number, number]): SentTag => ({ type: 'record', id, ...(at ? { at } : {}) });
/** The lantern plan, the person who is linked to it, and what they say. */
const LANTERN = /Paper lanterns|river evening|Maple|Oduya|amber/;
const again = async (own: Workshop, chat: string, more: object = {}) => {
  const turn = own.chats.turns(chat)[0]!;
  return await own.ask(chat, turn.question, 'Again.', { replace: turn.id, ...more }).then(() => 'done', (error: Error & { code?: string }) => error.code ?? error.message);
};

describe('a chat that is limited after something was tagged', () => {
  for (const [name, provider, room] of [['a cloud model', 'cloud', undefined], ['a small model here', 'local', { tokens: 4_096, chars: 9_000, reply: 1_024, bytes: 1 }]] as const) {
    test(`sends nothing of a tagged record any more, nor the name of a linked one: ${name}`, async () => {
      const own = garden(room);
      const chat = own.open();
      expect((await own.ask(chat, 'What about @Lantern workshop?', 'It is about light.', { provider, tags: [record(own.lantern, [11, 28])] })).all).toMatch(/Paper lanterns/);
      own.chats.update(chat, { scope: own.only(own.beans.id) });
      own.store.updateRecord(own.lantern, { ...own.store.getRecord(own.lantern).data, body: 'Now with silk.' });
      const { all, turn } = await own.ask(chat, 'When do I sow beans?', 'In May.', { provider });
      expect(all).toContain('Sow in warm soil');
      expect(all).not.toMatch(LANTERN);
      expect(all).not.toMatch(/silk|about light/);
      // This answer had none of it, so it goes on with the chat.
      expect(turn.activity!.given).toMatchObject({ within: [own.beans.id] });
      expect(turn.activity!.given!.tagged).toBeUndefined();
      const next = await own.ask(chat, 'And where?', 'There.', { provider });
      expect(next.all).toContain('In May.');
      expect(next.all).not.toMatch(LANTERN);
    });
  }

  test('ends what was tagged from outside too, when it gets other datasets, and does not begin it again with the old ones', async () => {
    const own = garden();
    const chat = own.open(own.only(own.beans.id));
    await own.ask(chat, 'What about @Lantern workshop?', 'It is about light.', { tags: [record(own.lantern, [11, 28])] });
    // As long as the chat keeps its limits it may use it.
    expect((await own.ask(chat, 'And then?', 'Light again.')).all).toContain('Paper lanterns');
    for (const scope of [own.only(own.shed.id), own.only(own.beans.id)]) {
      own.chats.update(chat, { scope });
      const { all } = await own.ask(chat, 'What do I need?', 'A rake.');
      expect(all).not.toMatch(LANTERN);
      expect(all).not.toMatch(/about light|Light again/);
    }
    // Tagged again, it is the person's choice for these limits.
    expect((await own.ask(chat, 'And @Lantern workshop?', 'Yes.', { tags: [record(own.lantern, [4, 21])] })).all).toContain('Paper lanterns');
  });

  test('sends nothing of a tagged dataset either: not its records, as they were or are, and not its name in an answer', async () => {
    const own = garden();
    const chat = own.open();
    await own.ask(chat, 'How many?', 'Two in the Plans.', { tags: [{ type: 'dataset', id: own.plans }] });
    own.chats.update(chat, { scope: own.only(own.beans.id) });
    own.store.updateRecord(own.kiln, { title: 'Kiln repair', body: 'The hinge is new.' });
    const { all } = await own.ask(chat, 'When do I sow beans?');
    expect(all).not.toMatch(LANTERN);
    expect(all).not.toMatch(/Kiln|hinge|door sticks|Plans/);
  });

  test('ends it in a chat about chosen records and with linked records too', async () => {
    const own = garden();
    const chat = own.open();
    await own.ask(chat, 'What about @Lantern workshop?', 'It is about light.', { tags: [record(own.lantern, [11, 28])] });
    own.chats.update(chat, { scope: { kind: 'records', ids: [own.beans.record] } });
    expect((await own.ask(chat, 'When?', 'In May.')).all).not.toMatch(LANTERN);
    expect((await own.ask(chat, 'Where?')).all).toContain('In May.');
    own.chats.update(chat, { scope: own.only(own.beans.id) });
    own.include(chat);
    const { all } = await own.ask(chat, 'And now?');
    expect(all).not.toMatch(LANTERN);
    expect(all).not.toContain('about light');
  });

  test('says so until the next question, and a question with such a tag is not sent again by itself', async () => {
    const own = garden();
    const chat = own.open();
    const last = () => own.chats.detail(chat).turns.at(-1)!;
    await own.ask(chat, 'What about @Lantern workshop?', 'Light.', { tags: [record(own.lantern, [11, 28])] });
    expect(last().activity!.tagsEnded).toBeUndefined();
    own.chats.update(chat, { scope: own.only(own.beans.id) });
    expect(last().activity!.tagsEnded).toBe(true);
    expect(last().tags).toEqual([expect.objectContaining({ id: own.lantern, ended: true })]);
    // Only a box that names it can bring it along again.
    const calls = own.calls.length;
    expect(await again(own, chat)).toContain('chat_tag_limits');
    expect(own.calls).toHaveLength(calls);
    own.chats.update(chat, { scope: { kind: 'all' } });
    expect(last().activity!.tagsEnded).toBeUndefined();
    expect(last().tags![0]!.ended).toBeUndefined();
    own.chats.update(chat, { scope: own.only(own.beans.id) });
    await own.ask(chat, 'When do I sow beans?');
    expect(last().activity!.tagsEnded).toBeUndefined();
    // What is inside of the new limits goes on, and nothing is said.
    const other = own.open();
    await own.ask(other, 'What about @Bean row?', 'Beans.', { tags: [record(own.beans.record, [11, 20])] });
    own.chats.update(other, { scope: own.only(own.beans.id) });
    expect(own.chats.detail(other).turns[0]!.activity!.tagsEnded).toBeUndefined();
    expect(await again(own, other)).toBe('done');
  });
});

describe('a record tagged from outside, whatever else leads to it', () => {
  test('gives no linked name, not in a field, not in its words, in a chat about chosen records and with linked records', async () => {
    const own = garden();
    const { store } = own;
    store.updateRecord(own.lantern, { ...store.getRecord(own.lantern).data, body: 'Paper lanterns by [[Birch Halloran]] for the river evening.' });
    // A record inside links to it, so the question finds it too once linked records are in.
    own.relationships.create({ sourceId: own.beans.record, targetId: own.lantern, label: 'lit by' });
    for (const [scope, linked] of [[own.only(own.beans.id), false], [own.only(own.beans.id), true], [{ kind: 'records', ids: [own.beans.record] }, false]] as [ChatScope, boolean][]) {
      const chat = own.open(scope);
      if (linked) own.include(chat);
      for (const { all } of [await own.ask(chat, 'What lights the bean row?', 'Lanterns.', { tags: [record(own.lantern)] }), await own.ask(chat, 'What lights the bean row then?')]) {
        expect(all).toContain('Paper lanterns by');
        expect(all).not.toMatch(/Birch|Halloran|Maple|Oduya|Quillfeather|Fernlight/);
      }
    }
  });

  test('is kept as more than the datasets of the chat, also a dataset of which no record went', async () => {
    const own = garden();
    const empty = own.store.createCollection({ name: 'Attic', fields: [{ key: 'title', label: 'Title', type: 'text' }] }).id;
    for (const tag of [record(own.lantern), { type: 'dataset', id: empty } as const]) {
      const chat = own.open(own.only(own.beans.id));
      const dataset = tag.type === 'record' ? own.plans : empty;
      const { turn } = await own.ask(chat, 'What about it?', 'The Attic has nothing.', { tags: [tag] });
      expect(turn.activity!.given).toMatchObject({ within: [own.beans.id, dataset], tagged: [dataset] });
      expect((await own.ask(chat, 'And then?')).all).toContain('The Attic has nothing.');
      own.chats.update(chat, { scope: own.only(own.shed.id) });
      expect((await own.ask(chat, 'And now?')).all).not.toContain('Attic');
    }
  });

  test('is in no plan card, with linked records and without, also when a record inside links to it', async () => {
    for (const linked of [false, true]) {
      const own = garden();
      own.relationships.create({ sourceId: own.beans.record, targetId: own.kiln, label: 'warmed by' });
      const chat = own.open(own.only(own.beans.id));
      if (linked) own.include(chat);
      await own.ask(chat, 'Can we warm the bean row?', 'The kiln door has a heavy hinge.', { tags: [record(own.lantern), { type: 'dataset', id: own.crew }] });
      await own.ask(chat, 'Then plan it for May.', 'With that hinge.');
      await own.ask(chat, 'Yes, do it.', 'Fine.');
      for (const turn of own.chats.turns(chat)) {
        const found = evidenceFor(own.store, own.relationships, turnOf(own.store, chat, turn.id), { typed: true, dayFirst: true }, Date.now());
        expect(found.records.map(({ id }) => id).filter((id) => ![own.beans.record, own.kiln].includes(id))).toEqual([]);
        expect(JSON.stringify([found.records, found.earlier, found.answer, found.offer])).not.toMatch(/hinge|lanterns|Maple|amber|Birch/);
      }
    }
  });
});

describe('a limited chat that was tagged in another one', () => {
  test('is in no third chat by itself, nor is an answer that rests on it, also after one more step', async () => {
    const own = garden();
    own.store.setSetting('mind.recall', 'true');
    const limited = own.open(own.only(own.beans.id));
    await own.ask(limited, 'Which zucchini is best?', 'The zucchini named Vesper.');
    const second = own.open();
    expect((await own.ask(second, 'What of this for zucchini?', 'Vesper, the best zucchini.', { tags: [{ type: 'chat', id: limited }] })).all).toContain('named Vesper');
    await own.ask(second, 'And the zucchini later?', 'Vesper is the best zucchini again.');
    const free = own.open();
    await own.ask(free, 'Where do zucchini grow?', 'Zucchini grow in the sun.');
    const third = own.open();
    const { all } = await own.ask(third, 'Which is the best zucchini to grow?', 'Sun.');
    expect(all).toContain('grow in the sun');
    expect(all).not.toContain('Vesper');
    // Tagged by hand, the second one goes, and the limits with it.
    const fourth = own.open();
    expect((await own.ask(fourth, 'Zucchini?', 'Vesper for the best zucchini.', { tags: [{ type: 'chat', id: second }] })).all).toContain('Vesper');
    own.chats.remove(limited);
    expect((await own.ask(own.open(), 'Which best zucchini shall we grow now?')).all).not.toContain('Vesper');
    expect((await own.ask(own.open(), 'Which best zucchini shall we grow now?')).all).toContain('grow in the sun');
  });

  test('counts from the moment it is limited, also for answers from before', async () => {
    const own = garden();
    own.store.setSetting('mind.recall', 'true');
    const first = own.open();
    await own.ask(first, 'Which zucchini is best?', 'The zucchini named Vesper.');
    await own.ask(own.open(), 'What of this for zucchini?', 'Vesper, that zucchini.', { tags: [{ type: 'chat', id: first }] });
    expect((await own.ask(own.open(), 'What about zucchini?', 'Hm.')).all).toContain('Vesper');
    own.chats.update(first, { scope: own.only(own.beans.id) });
    expect((await own.ask(own.open(), 'What about zucchini?')).all).not.toContain('Vesper');
  });
});

describe('something that goes away on the way to the model', () => {
  /** Asks with a model that is still loading when `meanwhile` happens. */
  const loading = async (own: Workshop, tags: SentTag[], meanwhile: () => void) => {
    const sent: string[] = [];
    const generation = new GenerationService(own.store, [{ id: 'cloud', label: 'cloud', defaultModel: 'm', local: false, ready: async () => true, generate: async () => [],
      prepareText: async () => async (input: TextInput) => { meanwhile(); input.still?.(); sent.push(JSON.stringify(input.messages)); return 'Yes.'; } }] as never);
    const id = own.open();
    const code = await generation.ask({ provider: 'cloud', model: 'm', question: 'What about this?', threadId: id, observed: observedChat(own.chats.detail(id)), tags } as never).then(() => 'done', (error: { code?: string }) => error.code);
    return { code, sent };
  };
  test('stops the question: a record of a tagged dataset, and one behind a tagged chat', async () => {
    const own = garden();
    expect(await loading(own, [{ type: 'dataset', id: own.plans }], () => own.store.deleteRecord(own.kiln))).toEqual({ code: 'chat_tag_changed', sent: [] });
    const old = own.open();
    await own.ask(old, 'What about it?', 'Light.', { tags: [record(own.lantern)] });
    expect((await loading(own, [{ type: 'chat', id: old }], () => {})).code).toBe('done');
    expect(await loading(own, [{ type: 'chat', id: old }], () => own.store.deleteRecord(own.lantern))).toEqual({ code: 'chat_tag_changed', sent: [] });
  });

  test('says that a tagged record was changed, and not that it has no room', async () => {
    const own = garden();
    const asked = own.ask(own.open(), 'What about it?', () => { own.store.updateRecord(own.lantern, { title: 'Lantern workshop', body: 'Now with silk.' }); return 'A plan.'; }, { thinking: 'research', tags: [record(own.lantern)] });
    // Its plan had left with the record, so the reason does not say that nothing was sent.
    await expect(asked).rejects.toThrow('outline_sent_tag');
  });
});

describe('what a tag brought along', () => {
  const titles = (own: Workshop) => {
    const sent: string[] = [];
    const generation = new GenerationService(own.store, [{ id: 'cloud', label: 'cloud', defaultModel: 'm', local: false, ready: async () => true, generate: async () => [],
      prepareText: async () => async (input: TextInput) => { input.still?.(); sent.push(JSON.stringify(input)); return '{"title":"Beans"}'; } }] as never);
    return async (chat: string) => { own.chats.update(chat, { provider: 'cloud', model: 'm' }); await newTitle(own.store, own.chats, generation, chat, { provider: 'cloud', model: 'm' }, 'en'); return sent.at(-1)!; };
  };
  test('is not in a request for a new title: no name, no text and no answer with it, in any chat', async () => {
    const own = garden();
    const name = titles(own);
    for (const scope of [undefined, own.only(own.beans.id)]) {
      const chat = own.open(scope);
      await own.ask(chat, 'When do I sow beans?', 'In May.');
      await own.ask(chat, 'Is @Lantern workshop near, or @Crew?', 'It glows at dusk.', { tags: [record(own.lantern, [3, 20]), { type: 'dataset', id: own.crew, at: [30, 35] }] });
      await own.ask(chat, 'And is the lantern workshop before the harvest?', 'After dusk.');
      await own.ask(chat, 'What do we need by then?', 'Dusk and rakes.');
      const sent = await name(chat);
      // A limited chat also leaves out every question that names something from outside, as it does without a tag.
      for (const text of ['When do I sow beans?', 'In May.', 'What do we need by then?', ...(scope ? [] : ['before the harvest?'])]) expect(sent).toContain(text);
      expect(sent).not.toMatch(/lantern|Crew|dusk|glows/i);
      // Under its new name too, also in what is asked from then on.
      own.store.updateRecord(own.lantern, { ...own.store.getRecord(own.lantern).data, title: 'Moth evening' });
      await own.ask(chat, 'Is Moth evening after the first frost?', 'It is.');
      const later = await name(chat);
      expect(later).toContain('What do we need by then?');
      if (!scope) expect(later).toContain('after the first frost?');
      expect(later).not.toMatch(/lantern|Moth|Crew|dusk|glows/i);
      own.store.updateRecord(own.lantern, { ...own.store.getRecord(own.lantern).data, title: 'Lantern workshop' });
    }
  });

  test('is not in what is searched for facts, and a damaged note stops nothing', () => {
    const own = garden();
    const question = 'Now @Lantern workshop is in the mill, and Kiln repair is over.';
    expect(ownWords(own.store, question, JSON.stringify({ tags: [record(own.lantern, [4, 21])] }))).toBe('Now … is in the mill, and Kiln repair is over.');
    expect(ownWords(own.store, question, '{"tags":')).toBe(question);
    // Quoted lines are somebody else's words. The place of the tag counts them.
    const quoting = '> The mill is closed.\n  > For good.\n\nNo, @Lantern workshop is there, and 3 > 2.';
    const at = quoting.indexOf('@');
    expect(ownWords(own.store, quoting, JSON.stringify({ tags: [record(own.lantern, [at, at + 17])] }))).toBe('No, … is there, and 3 > 2.');
  });

  test('is forgotten after deleting for good: in copied, archived and waiting chats, and when an older version deleted it', async () => {
    const own = waitingRoom();
    const at: [number, number] = [4, 16];
    const [chat, away] = [own.open(), own.open(own.limited)];
    for (const id of [chat, away]) await own.ask(id, 'Can @Maple Oduya come?', 'Yes.', { tags: [record(own.maple, at)] });
    const copy = own.chats.copy(chat, own.chats.turns(chat)[0]!).id;
    own.chats.update(away, { archived: true });
    const stored = () => JSON.stringify(own.store.db.query('SELECT activity FROM chat_turns').all());
    expect(stored()).toContain(own.maple);
    const waits = own.open();
    const { ended, mine } = await own.wait(waits, () => own.erase(own.maple), { question: 'Can @Maple Oduya help?', tags: [record(own.maple, at)] });
    expect((await ended).code).toBe('answer_erased');
    expect(mine()).toEqual([]);
    expect(JSON.stringify(own.runs.list())).not.toMatch(/Maple/);
    expect(stored()).not.toContain(own.maple);
    for (const id of [chat, copy, away]) expect(own.chats.turns(id)[0]!.tags![0]).toMatchObject({ type: 'record', at });
    // A version without tags leaves the id behind.
    own.store.db.query("UPDATE chat_turns SET activity = json_set(activity, '$.tags', json(?)) WHERE thread_id = ?").run(JSON.stringify([record('was-here', at), { type: 'dataset', id: own.plans, records: ['was-here', own.kiln], total: 2 }]), chat);
    new ChatStore(own.store, undefined as never);
    expect(stored()).not.toContain('was-here');
    expect(stored()).toContain(own.kiln);
  });

  test('keeps its place when a key is taken out of the question', async () => {
    const own = garden();
    const chat = own.open();
    const question = `Use sk-${'a1b2c3d4e5'} for @Lantern workshop now`;
    const from = question.indexOf('@');
    const { turn } = await own.ask(chat, question, 'No.', { tags: [record(own.lantern, [from, from + 17])] });
    expect(turn.question).not.toContain('a1b2c3');
    expect(turn.question.slice(...turn.tags![0]!.at!)).toBe('@Lantern workshop');
  });

  test('waits in line with the choice about linked records: left out meanwhile, only the tagged record goes', async () => {
    const own = waitingRoom();
    const chat = own.open(own.limited);
    own.include(chat);
    const { last, sent } = await own.answered(await own.wait(chat, async () => {
      await expect(own.call('PATCH', `/api/chat/${chat}`, { scope: { kind: 'collections', ids: [own.shifts] } })).rejects.toThrow('generation_busy');
      await own.choose(chat, false);
      own.store.updateRecord(own.maple, { name: 'Maple Renamed', skill: 'Folds paper.' });
    }, { question: 'Can @Maple Oduya hold the Lantern workshop?', tags: [record(own.maple, [4, 16])] }));
    expect(last!.type).toBe('done');
    expect(sent.join()).toContain('Maple Renamed');
    expect(sent.join()).not.toMatch(/Birch|Halloran|Quillfeather|Gannet|Fernlight|bankrolled|amber/);
  });
});
