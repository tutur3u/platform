import { afterEach, expect, test } from 'bun:test';
import { chatKind, isSmallTalk } from '../src/generate/plain-chat';
import { warmUp } from '../src/generate/warm';
import { LumenError } from '../src/errors';
import type { AskRequest } from '../src/generate/ask-request';
import type { Generator } from '../src/generate/types';
import { talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

const SMALL = { tokens: 32_768, chars: 40_000, reply: 8_192, bytes: 3_000_000_000 };
const RECORDS = /Counted by Lumen|Records:|cite|\[2\]/;

test('greetings, thanks and questions about the assistant are small talk, in both languages', () => {
  for (const words of ['hello', 'Hi Mira!', 'Hey there, how are you?', 'What’s up', 'Thanks a lot!', 'good night', 'Who are you?', 'What can you do?',
    'Chào bạn', 'xin chao', 'Chào Mira ơi!', 'Cảm ơn bạn nhiều nhé', 'Bạn là ai?', 'bạn khoẻ không', 'Tạm biệt 👋'])
    expect([words, isSmallTalk(words)]).toEqual([words, true]);
  // An answer to what the model asked, or one word that makes it a question.
  for (const words of ['ok', 'yes', 'great', 'có', 'Mira', 'you', '', '👋', 'hello Ines, when is the review?', 'Who are you meeting today?', 'thanks, and the second one?',
    'hi who is Ines', 'cảm ơn, còn cuộc họp thì sao', 'morning tasks', `hello ${'hello '.repeat(40)}`])
    expect([words, isSmallTalk(words)]).toEqual([words, false]);
});

for (const [name, room, provider] of [['a small model', SMALL, 'local'], ['a cloud model', undefined, 'cloud']] as const)
  test(`where nothing is saved, ${name} chats without a word about records`, async () => {
    const { ask, open } = talk(cleanup, room);
    const chat = open();
    const { input, last, turn } = await ask(chat, 'What is the capital of France?', 'Paris.', { provider });
    expect(input.system).toContain('You are Mira');
    expect(input.system).toContain('Nothing is saved');
    expect(input.system).not.toMatch(RECORDS);
    expect(last).toBe('What is the capital of France?');
    expect(turn.activity!.steps.map(({ kind }) => kind)).toEqual(['history', 'answer', 'citations', 'complete']);
    // The next one gets what was said before.
    const next = await ask(chat, 'And of Spain?', 'Madrid.', { provider });
    expect(next.input.messages.map(({ content }) => content)).toEqual(['What is the capital of France?', 'Paris.', 'And of Spain?'].map((words) => expect.stringContaining(words)));
  });

test('a greeting reaches no record, and the question after it finds them', async () => {
  const { app, ask, open } = talk(cleanup, SMALL);
  app.store.createRecords('default-notes', [{ title: 'Ines Vale', body: 'Leads the harbour survey.' }]);
  const chat = open();
  const hello = await ask(chat, 'Hello!', 'Hi! How can I help?', { provider: 'local' });
  expect(JSON.stringify(hello.input)).not.toContain('Ines');
  expect(hello.input.system).not.toMatch(RECORDS);
  expect(hello.turn.activity!.steps.some(({ kind }) => kind === 'search' || kind === 'context')).toBe(false);
  const { last, input, turn } = await ask(chat, 'Who leads the harbour survey?', 'Ines Vale [1].', { provider: 'local' });
  expect(last).toContain('Leads the harbour survey.');
  expect(input.system).toContain('general knowledge');
  expect(turn.activity!.steps.map(({ kind }) => kind)).toContain('search');
  // Thanks are only thanks, also after records.
  expect((await ask(chat, 'Thank you!', 'Welcome.', { provider: 'local' })).input.system).toContain('You are Mira');
});

test('a conversation that grows keeps its rules once it had records', async () => {
  const { app, ask, open } = talk(cleanup);
  app.store.createRecords('default-notes', [{ title: 'Ines Vale', body: 'Leads the harbour survey.' }]);
  const chat = open();
  const { input } = await ask(chat, 'Who leads the harbour survey?', 'Ines Vale [1].');
  expect((await ask(chat, 'Thank you!', 'Welcome.')).input.system).toBe(input.system);
});

test('damaged notes of an earlier answer do not stop the next message', () => {
  for (const given of [undefined, null, '?', 7, {}, [], { records: null, named: '' }, { records: {}, named: 3 }])
    expect(chatKind({ threadId: 't', turns: [{ activity: { given } }] } as unknown as AskRequest, undefined, 'Hello', 0).small).toBe(true);
  expect(chatKind({ threadId: 't', turns: [{ activity: { given: { records: [{}], named: [] } } }] } as unknown as AskRequest, undefined, 'Hello', 0).small).toBe(false);
});

test('a chosen record goes along with any words', async () => {
  const { app, ask, open } = talk(cleanup, SMALL);
  const [one] = app.store.createRecords('default-notes', [{ title: 'Ines Vale', body: 'Leads the harbour survey.' }]);
  const { last } = await ask(open({ kind: 'records', ids: [one!.id] }), 'Hello', 'Hi.', { provider: 'local' });
  expect(last).toContain('Ines Vale');
});

test('only a model on this computer is loaded early, and never while another one works', async () => {
  const asked: string[] = [];
  const made = (more: Partial<Generator>) => ({ id: 'x', label: 'x', defaultModel: 'm', local: true, warm: async (model: string) => { asked.push(model); }, ...more }) as Generator;
  const open = new AbortController().signal;
  expect(await warmUp(made({}), 'm', false, open)).toBe(true);
  expect(await warmUp(made({ local: false }), 'cloud', false, open)).toBe(false);
  expect(await warmUp(made({}), 'busy', true, open)).toBe(false);
  expect(await warmUp(made({}), 'closed', false, AbortSignal.abort())).toBe(false);
  expect(await warmUp(undefined, 'none', false, open)).toBe(false);
  expect(asked).toEqual(['m']);
  // Too little memory: the first question says so, not this.
  expect(await warmUp(made({ warm: async () => { throw new LumenError('local_memory', 409); } }), 'm', false, open)).toBe(false);
});
