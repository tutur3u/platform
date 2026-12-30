import { afterEach, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { ask, chatKeys, chatsQuery, deleteChat, label, newChat } from '../src/ui/routes/chat/calls';

const CHAT = '33333333-3333-4333-8333-333333333333';
const before = globalThis.window;
afterEach(() => { globalThis.window = before; });

/** A main process that gives every call this answer, and notes the calls. */
function answering(answer: object) {
  const calls: string[] = [];
  globalThis.window = { tuturuuu: { call: async (name: string) => { calls.push(name); return answer; } } } as never;
  return calls;
}
const codeOf = (work: Promise<unknown>) => work.then(() => 'done', (error: { code?: string }) => error.code);
const question = { chat: CHAT, question: 'When is the bread ready?', resolve: true, picked: null, locale: 'en', seen: '0'.repeat(64) } as const;
/** A client that has read the list of chats already. */
function aClient() {
  const client = new QueryClient();
  client.setQueryData(chatsQuery('').queryKey, []);
  return { client, isOld: () => client.getQueryState([...chatKeys.lists, ''])?.isInvalidated };
}

test('a question that the lock cut off may have been asked, and goes out once', async () => {
  const calls = answering({ ok: false, why: 'unknown' });
  expect(await codeOf(ask(question))).toBe('unknown');
  expect(calls).toEqual(['chat.ask']);
});

test('a new chat that the lock cut off may be there, so the list is read again and nothing is made twice', async () => {
  const calls = answering({ ok: false, why: 'unknown' });
  const { client, isOld } = aClient();
  expect(isOld()).toBe(false);
  expect(await codeOf(newChat(client))).toBe('unknown');
  expect(isOld()).toBe(true);
  expect(calls).toEqual(['chat.newChat']);
});

test('the same for a name and for deleting', async () => {
  const calls = answering({ ok: false, why: 'unknown' });
  expect(await codeOf(label(CHAT, { title: 'Bread' }))).toBe('unknown');
  expect(await codeOf(deleteChat(CHAT))).toBe('unknown');
  expect(calls).toEqual(['chat.label', 'chat.deleteChat']);
});

test('every other no means that nothing was done', async () => {
  for (const why of ['failed', 'not-allowed', 'keychain', 'changed']) {
    answering({ ok: false, why });
    const { client, isOld } = aClient();
    expect(await codeOf(ask(question))).toBe('not_done');
    expect(await codeOf(newChat(client))).toBe('not_done');
    expect(isOld()).toBe(false);
  }
});

test('an uncertain first send still offers review with no run or turn', async () => {
  const { arrived, awaitingReview, rememberUnknown, unresolved } = await import('../src/ui/routes/chat/use-answer');
  const { drafts } = await import('../src/ui/routes/chat/drafts');
  const person = drafts.person();
  rememberUnknown(CHAT, 'Bread?');
  const pending = unresolved(CHAT, person);
  expect(awaitingReview(pending)).toBe(true);
  expect(arrived(pending, [], [])).toBe(false);
  const answered = [{ id: 'one', question: 'Bread?' }];
  expect(arrived(pending, answered, answered)).toBe(true);
  expect(arrived({ question: 'Bread?' }, answered, answered)).toBe(false);
  expect(unresolved(CHAT, person + 1)).toBeUndefined();
  expect(unresolved('another', person)).toBeUndefined();
});
