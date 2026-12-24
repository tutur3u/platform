// Cards and what is tagged with @: an answer to a card brings nothing tagged, and a card says no more than its message may. Everything is invented.
import { afterEach, describe, expect, test } from 'bun:test';
import type { AskPick } from '../src/chat-asks/types';
import { answerText } from '../src/chat-asks/words';
import { ownWords } from '../src/chat-tags/names';
import { newTitle } from '../src/chat/new-title';
import { GenerationService } from '../src/generate/service';
import type { TextInput } from '../src/generate/types';
import { cleanUp as leaveWorkshop, limitedWorkshop } from './fixtures/limited-chat';
import { cleanUp, code, town } from './fixtures/lookup-town';
import { type Call, asks, says, spoken } from './fixtures/lookup-wire';

afterEach(() => { cleanUp(); leaveWorkshop(); });
const NAME = 'Zephyrine Okonkwo';
const picks: AskPick[] = [{ picked: [0] }];
const card: Call = { name: 'ask_person', input: { questions: [{ kind: 'single', question: 'Is it about the code of the lighthouse?', options: [{ label: 'The code of the lighthouse' }, { label: 'Something in the harbour' }] }] } };

async function start(limited: boolean) {
  const own = await town('google', [() => asks('google', [card], 1), () => says('google', 'Fine.')], { asShipped: true });
  const secret = own.store.createCollection({ name: 'Private circle', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'about', label: 'About', type: 'text' }] }).id;
  const id = own.add(secret, { title: NAME, about: 'Knows the code of the lighthouse.' });
  const scope = (dataset: string) => ({ kind: 'collections' as const, ids: [dataset] });
  const chat = await own.open(limited ? scope(own.places) : undefined);
  const tag = { type: 'record', id, at: [19, 37], ...(limited && { outside: true }) };
  expect(code(await own.ask(chat, `What do we know of @${NAME}?`, undefined, { tags: [tag] }))).toBe('done');
  const shown = async () => (await own.detail(chat)).turns[0]!.activity!.ask;
  const message = answerText((await shown())!, picks, 'en');
  /** Answers the card, and says how that ended and what left. */
  const answer = async (more: object = {}) => {
    const before = own.calls.length;
    const end = await own.ask(chat, message, undefined, { answers: picks, locale: 'en', ...more }).then(code, (error: { code: string }) => error.code);
    return { end, sent: own.calls.slice(before).map(({ body }) => spoken(body)) };
  };
  const limit = (dataset: string) => own.request(`/api/chat/${chat}`, { scope: scope(dataset) }, 'PATCH');
  return { own, chat, id, shown, answer, limit };
}

test('an answer to a card with something tagged is refused before anything leaves', async () => {
  const { answer, id, own } = await start(false);
  for (const more of [{ tags: [{ type: 'record', id }] }, { tags: [{ type: 'dataset', id: own.people }] }, { page: { kind: 'record', id }, tagged: true }]) {
    expect(await answer(more)).toEqual({ end: 'invalid_request', sent: [] });
  }
  // An empty list brings nothing.
  expect((await answer({ tags: [] })).end).toBe('done');
});

describe('a card after something was tagged from outside of the chat', () => {
  test('takes an answer as long as the chat keeps its limits', async () => {
    const { answer, shown } = await start(true);
    expect(await shown()).toBeDefined();
    const { end, sent } = await answer();
    expect([end, sent.length]).toEqual(['done', 1]);
  });
  test('takes none once the chat is limited to something else, also when it gets its old limits back', async () => {
    const { answer, shown, limit, own } = await start(true);
    for (const dataset of [own.people, own.places]) {
      await limit(dataset);
      expect(await shown()).toBeUndefined();
      expect(await answer()).toEqual({ end: 'chat_ask_closed', sent: [] });
    }
  });
  test('answered before that, its answer stays out afterwards, with the words of the card in it', async () => {
    const { answer, limit, own, chat } = await start(true);
    expect((await answer()).end).toBe('done');
    await limit(own.people);
    expect(code(await own.ask(chat, 'Who bakes rye?'))).toBe('done');
    const sent = spoken(own.calls.at(-1)!.body);
    expect(sent).toContain('Who bakes rye?');
    expect(sent).not.toMatch(/Okonkwo|code of the lighthouse/);
  });
});

test('a new title and the search for facts get only what the person wrote on a card after a tag', async () => {
  const own = limitedWorkshop();
  const sent: string[] = [];
  const model = { id: 'cloud', label: 'cloud', defaultModel: 'm', local: false, ready: async () => true, generate: async () => [],
    prepareText: async () => async (input: TextInput) => { input.still?.(); sent.push(JSON.stringify(input)); return '{"title":"Glass"}'; } };
  const question = '> Do you mean the honey glow?\n> - Yes\n\nOnly on Fridays.';
  const answers: AskPick[] = [{ picked: [0], text: 'Only on Fridays.' }];
  for (const tagged of [true, false]) {
    const chat = own.open();
    await own.ask(chat, 'Can @Maple Oduya help?', 'Do you mean the honey glow?', tagged ? { tags: [{ type: 'record', id: own.maple, at: [4, 16] }] } : {});
    own.chats.append(chat, { question, answer: 'Fine.', sources: [], provider: 'cloud', model: 'm', activity: { mode: 'standard', steps: [], answers } });
    own.chats.update(chat, { provider: 'cloud', model: 'm' });
    await newTitle(own.store, own.chats, new GenerationService(own.store, [model] as never), chat, { provider: 'cloud', model: 'm' }, 'en');
    expect(sent.at(-1)).toContain('Only on Fridays.');
    // Control: without a tag the card gives the answer its sense.
    if (tagged) expect(sent.at(-1)).not.toContain('honey'); else expect(sent.at(-1)).toContain('honey');
  }
  expect(ownWords(own.store, question, JSON.stringify({ answers }))).toBe('Only on Fridays.');
  // Going back to an earlier version takes the choices away. The quoted lines are still not the person's.
  expect(ownWords(own.store, question, null)).toBe('Only on Fridays.');
});
