// "New title" sends what was said in a chat to its model. In a chat that is limited to datasets the same rules count for it as
// for the next question: nothing of a linked record outside, unless the person included those.
import { afterEach, describe, expect, test } from 'bun:test';
import { newTitle } from '../src/chat/new-title';
import { GenerationService } from '../src/generate/service';
import type { TextInput } from '../src/generate/types';
import { cleanUp, limitedWorkshop, OUTSIDE } from './fixtures/limited-chat';

afterEach(cleanUp);
const ASKED = 'What is the paper for?';

/** The workshop with a model for names. `meanwhile` happens right before a request would leave. */
function naming() {
  const own = limitedWorkshop();
  const sent: string[] = [];
  let meanwhile = () => {};
  const model = { id: 'online', label: 'online', defaultModel: 'm', local: false, ready: async () => true, generate: async () => [],
    prepareText: async () => {
      meanwhile();
      return async (input: TextInput) => { input.still?.(); sent.push(JSON.stringify(input)); return '{"title":"Paper for the river evening"}'; };
    } };
  const generation = new GenerationService(own.store, [model] as never);
  const say = (chat: string, question: string, answer: string, within?: string[]) => own.chats.append(chat, { question, answer, sources: [], provider: 'online', model: 'm',
    activity: { given: { at: Date.now(), records: [], named: [], ...(within && { within }) } } as never });
  const name = (chat: string, before = () => {}) => { meanwhile = before; const { provider, model } = own.chats.get(chat); return newTitle(own.store, own.chats, generation, chat, { provider, model }, 'en'); };
  return { ...own, sent, say, name };
}

describe('a new title of a chat limited to datasets', () => {
  test('is made without the answer that had more than those in front of the model, until linked records are included', async () => {
    const { open, limited, plans, include, sent, say, name } = naming();
    const chat = open(limited);
    say(chat, ASKED, 'For the river evening.', [plans]);
    say(chat, 'And who pays?', 'The Quillfeather grant pays in velvet.');
    expect((await name(chat)).written).toBe(true);
    expect(sent.at(-1)).toContain('For the river evening.');
    expect(sent.at(-1)).toContain('And who pays?');
    expect(sent.at(-1)).not.toMatch(OUTSIDE);
    include(chat);
    await name(chat);
    expect(sent.at(-1)).toContain('Quillfeather');
  });

  test('gives no title of a record outside that stands in a link, also where the text is cut, but leaves what the person wrote', async () => {
    const { open, limited, plans, store, lantern, sent, say, name } = naming();
    store.updateRecord(lantern, { ...store.getRecord(lantern).data, body: 'Ask [[Maple Oduya]] and [[Birch Halloran]].' });
    const chat = open(limited);
    say(chat, 'Whom does Birch Halloran help?', `Ask [[Maple Oduya]] and [[Birch Halloran]].${' '.repeat(340)}${'x'.repeat(8)} [[Maple Oduya]]`, [plans]);
    await name(chat);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toMatch(/Maple|Oduya/);
    expect(sent[0]).toContain('[[Birch Halloran]]');
  });

  test('does not leave when linked records are left out before it is sent, also when they are included again', async () => {
    for (const again of [false, true]) {
      const { open, limited, include, chats, sent, say, name } = naming();
      const chat = open(limited);
      include(chat);
      say(chat, 'And who pays?', 'The Quillfeather grant pays in velvet.');
      const { title } = chats.get(chat);
      await expect(name(chat, () => { include(chat, false); if (again) include(chat); })).rejects.toMatchObject({ code: 'chat_stale' });
      expect(sent).toEqual([]);
      expect(chats.get(chat).title).toBe(title);
    }
  });

  test('can be written, and the chat named, pinned and archived, without touching the choice about linked records', async () => {
    const { open, limited, include, chats, store, say, name } = naming();
    const chat = open(limited);
    include(chat);
    say(chat, ASKED, 'For the river evening.');
    await name(chat);
    chats.update(chat, { pinned: true });
    expect(chats.update(chat, { archived: true })).toMatchObject({ archived: true, pinned: true, linked: true });
    // Leaving them out is no word in the chat, so it stays archived.
    expect(chats.update(chat, { linked: false })).toMatchObject({ archived: true, linked: false });
    expect(chats.list('').find(({ id }) => id === chat)).toMatchObject({ archived: true, linked: false });
    chats.remove(chat);
    expect([store.getSetting('chat.linked'), store.getSetting('chat.archived')]).toEqual([null, null]);
  });
});
