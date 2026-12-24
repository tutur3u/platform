// What a person tags with @ in a chat that is limited to datasets: that very item goes along, and nothing it is linked to.
import { afterEach, describe, expect, test } from 'bun:test';
import type { SentTag } from '../src/chat-tags/sent';
import { newTitle } from '../src/chat/new-title';
import { GenerationService } from '../src/generate/service';
import type { TextInput } from '../src/generate/types';
import { answerStays } from '../src/plans/context';
import { cleanUp, LEFT, limitedWorkshop } from './fixtures/limited-chat';
import { cleanUp as leaveTown, code, search, town } from './fixtures/lookup-town';
import { asks, results, says, spoken } from './fixtures/lookup-wire';
import { waitingRoom } from './fixtures/waiting-room';

afterEach(() => { cleanUp(); leaveTown(); });
/** Every word from outside but those of the record that is tagged here. */
const OTHERS = /Birch|Halloran|copper|Quillfeather|velvet|Gannet|harpoon|Fernlight|bankrolled/i;
const HER = /Maple|Oduya|amber/i;

describe('a record from outside that was tagged in a limited chat', () => {
  test('goes along by itself, also in later questions, and is not counted as left out', async () => {
    const own = limitedWorkshop();
    const { store, maple, birch, plans, crew } = own;
    // It is linked with a plan of the chat, and its own words name somebody else.
    store.updateRecord(maple, { ...store.getRecord(maple).data, skill: 'Blows amber glass with [[Birch Halloran]].' });
    const chat = own.open(own.limited);
    const { all, turn } = await own.ask(chat, 'Can @Maple Oduya hold the Lantern workshop?', 'She can.', { tags: [{ type: 'record', id: maple, at: [4, 16] }] });
    expect(all).toContain('Blows amber glass');
    expect(all).toContain('river evening');
    expect(all).not.toMatch(OTHERS);
    expect(turn.activity!.given!.within).toEqual([plans, crew]);
    expect(turn.activity!.elsewhere).toEqual({ ...LEFT(own), [crew]: 1 });
    const next = await own.ask(chat, 'And who else?');
    expect(next.all).toContain('Blows amber glass');
    expect(next.all).toContain('She can.');
    expect(next.all).not.toMatch(OTHERS);
    // No other chat about the plans has it.
    expect((await own.ask(own.open(own.limited), 'Who can hold the Lantern workshop?')).all).not.toMatch(HER);
    expect(store.links.describe(birch)?.title).toBe('Birch Halloran');
  });

  test('opens nothing it is linked to when the person included linked records', async () => {
    const own = limitedWorkshop();
    const { store, crew, plans, ledger, relationships } = own;
    const [wren] = store.createRecords(crew, [{ name: 'Wren Tallow', skill: 'Folds paper.' }], 'user').map(({ id }) => id) as [string];
    const [loan] = store.createRecords(ledger, [{ name: 'Osprey loan', note: 'Paid back in saffron.' }], 'user').map(({ id }) => id) as [string];
    relationships.create({ sourceId: wren, targetId: loan, label: 'cosigned' });
    const chat = own.open({ kind: 'collections', ids: [plans] });
    own.include(chat);
    const { all } = await own.ask(chat, 'What about the Lantern workshop?', 'Good.', { tags: [{ type: 'record', id: wren }] });
    expect(all).toContain('Folds paper');
    expect(all).toMatch(HER);
    expect(all).not.toMatch(/Osprey|saffron|cosigned/);
  });

  test('stays out of a new title, with every answer that had it, and out of a plan', async () => {
    const own = limitedWorkshop();
    const chat = own.open(own.limited);
    await own.ask(chat, 'What is the paper for?', 'For the river evening.');
    await own.ask(chat, 'Can @Maple Oduya help?', 'With glass that glows like honey.', { tags: [{ type: 'record', id: own.maple, at: [4, 16] }] });
    await own.ask(chat, 'And when?', 'Once the honey glow is ready.');
    const sent: string[] = [];
    const model = { id: 'cloud', label: 'cloud', defaultModel: 'm', local: false, ready: async () => true, generate: async () => [],
      prepareText: async () => async (input: TextInput) => { input.still?.(); sent.push(JSON.stringify(input)); return '{"title":"Paper"}'; } };
    own.chats.update(chat, { provider: 'cloud', model: 'm' });
    const name = (id: string) => newTitle(own.store, own.chats, new GenerationService(own.store, [model] as never), id, { provider: 'cloud', model: 'm' }, 'en');
    await name(chat);
    expect(sent[0]).toContain('For the river evening.');
    expect(sent[0]).toContain('And when?');
    // Nothing of her, and no answer that says it in other words.
    expect(sent[0]).not.toMatch(HER);
    expect(sent[0]).not.toContain('honey');
    const [first, second, third] = own.chats.turns(chat);
    expect(() => answerStays(own.store, chat, first!.id)).not.toThrow();
    for (const turn of [second!, third!]) expect(() => answerStays(own.store, chat, turn.id)).toThrow('plan_elsewhere');
    // The same counts in a chat about chosen records.
    const few = own.open({ kind: 'records', ids: [own.kiln] });
    await own.ask(few, 'Can she mend it?', 'With glass that glows like honey.', { tags: [{ type: 'record', id: own.maple }] });
    own.chats.update(few, { provider: 'cloud', model: 'm' });
    await name(few);
    expect(sent[1]).toContain('Can she mend it?');
    expect(sent[1]).not.toContain('honey');
  });
});

describe('a question with a tag that waits in line', () => {
  const question = 'Can @Maple Oduya hold the Lantern workshop?';
  const tagsOf = ({ maple }: { maple: string }): SentTag[] => [{ type: 'record', id: maple, at: [4, 16] }];

  test('goes with what was tagged when it was sent, as it is when its turn comes', async () => {
    const own = waitingRoom();
    const chat = own.open(own.limited);
    const { last, sent } = await own.answered(await own.wait(chat, () => {
      expect(own.runs.list().find((run) => run.chat === chat)?.state).toBe('waiting');
      own.store.updateRecord(own.maple, { name: 'Maple Oduya', skill: 'Folds paper now.' });
    }, { question, tags: tagsOf(own) }));
    expect(last!.type).toBe('done');
    expect(sent.join()).toContain('Folds paper now.');
    expect(sent.join()).not.toContain('amber');
    expect(sent.join()).not.toMatch(OTHERS);
  });

  test('is not sent once that was deleted, in either way', async () => {
    for (const forGood of [false, true]) {
      const own = waitingRoom();
      const chat = own.open(own.limited);
      const waited = await own.wait(chat, () => forGood ? own.erase(own.maple) : own.store.deleteRecord(own.maple), { question, tags: tagsOf(own) });
      expect(await waited.ended).toMatchObject({ type: 'error', code: forGood ? 'answer_erased' : 'chat_tag_gone' });
      await Bun.sleep(30);
      expect(waited.mine()).toEqual([]);
      expect(own.chats.turns(chat)).toEqual([]);
    }
  });

  test('goes without what an earlier question had tagged and was deleted meanwhile', async () => {
    const own = waitingRoom();
    const chat = own.open(own.limited);
    expect((await own.answered(await own.wait(chat, () => {}, { question, tags: tagsOf(own) }))).sent.join()).toContain('amber');
    const { last, sent } = await own.answered(await own.wait(chat, () => own.store.deleteRecord(own.maple), { question: 'What is planned?' }));
    expect(last!.type).toBe('done');
    expect(sent.join()).toContain('river evening');
    expect(sent.join()).not.toContain('amber');
  });

  test('tells a page that comes later what was tagged, by id', async () => {
    const own = waitingRoom();
    const chat = own.open(own.limited);
    const waited = await own.wait(chat, async () => {
      const reader = own.runs.join(chat, null, () => own.chats.detail(chat))!.body!.getReader();
      expect(JSON.parse(new TextDecoder().decode((await reader.read()).value).split('\n')[0]!)).toMatchObject({ type: 'joined', waiting: true, tags: tagsOf(own) });
      await reader.cancel();
    }, { question, tags: tagsOf(own) });
    expect((await own.answered(waited)).last!.type).toBe('done');
  });
});

describe('a model that looks things up', () => {
  const tagged = (id: string): { tags: SentTag[] } => ({ tags: [{ type: 'record', id, outside: true }] });

  test('has a tagged record from outside, and gets nothing more from there', async () => {
    const own = await town('google', [
      (_, number) => asks('google', [{ name: 'open_record', input: { record: number('Copper Mill') } }, { name: 'linked_records', input: { record: number('Copper Mill') } }, search('Quarry')], 1),
      () => says('google', 'Beside the canal.'),
    ]);
    const chat = await own.open({ kind: 'collections', ids: [own.people] });
    expect(code(await own.ask(chat, 'Where is it?', () => {}, tagged(own.mill)))).toBe('done');
    expect(spoken(own.calls[0]!.body)).toContain('A bakery beside the canal');
    const found = results(own.calls[1]!.body);
    expect(found.slice(0, 2).every((text) => text.includes('There is no such record'))).toBe(true);
    expect(found.join()).not.toMatch(/Grey slate|Quarry \d/);
  });

  test('gets no second request once something tagged was deleted', async () => {
    const own = await town('google', [() => { own.store.deleteRecord(own.mill); return asks('google', [search('Ines Vale')], 1); }, () => says('google', 'Never.')]);
    expect(code(await own.ask(await own.open(), 'Where is it?', () => {}, tagged(own.mill)))).not.toBe('done');
    expect(own.calls).toHaveLength(1);
  });

  test('gets a tagged chat while Lumen adds no older chats itself, and no second request once it was deleted', async () => {
    for (const gone of [false, true]) {
      let older = '';
      const own = await town('google', [() => says('google', 'Forty.'), async () => { if (gone) await own.request(`/api/chat/${older}`, {}, 'DELETE'); return asks('google', [search('Ines Vale')], 1); }, () => says('google', 'Yes.')]);
      expect(own.store.getSetting('mind.recall')).not.toBe('true');
      older = await own.open();
      await own.ask(older, 'How many herons are there?');
      const ended = code(await own.ask(await own.open(), 'Go on with this.', () => {}, { tags: [{ type: 'chat', id: older }] }));
      expect(spoken(own.calls[1]!.body)).toContain('How many herons are there?');
      expect(ended === 'done').toBe(!gone);
      expect(own.calls).toHaveLength(gone ? 2 : 3);
    }
  });
});
