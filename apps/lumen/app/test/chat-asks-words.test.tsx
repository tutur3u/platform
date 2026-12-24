import { expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { AskCard } from '../src/chat-asks/types';
import type { ChatTurn } from '../src/chat/types';
import { browserPage, eventually, rest } from './browser-page';

const page = browserPage(async () => Response.json({ supported: false, models: [], job: { state: 'idle' } }));
const card: AskCard = { tail: 0, questions: [{ kind: 'text', question: 'What budget?' }] };
const turn = (id: string, activity: object = {}): ChatTurn => ({ id, question: 'Q', answer: 'A', sources: [], provider: 'p', model: 'm', createdAt: 1, activity: { mode: 'standard', steps: [], ...activity } });
const words = 'Five hundred, but only until the roof is paid for';

test('words sent on a card that takes no answer any more wait in the message box', async () => {
  const [{ ChatSession }, { ApiError }] = await Promise.all([import('../src/ui/components/conversation-session'), import('../src/ui/api')]);
  const session = new ChatSession('stale');
  session.compose((state) => ({ ...state, draft: { text: 'Typed before' } }));
  const client = new QueryClient();
  const outcome = await session.send(client, { question: `> What budget?\n\n${words}`, provider: 'p', model: 'm', thinking: 'standard', locale: 'en', from: { kind: 'turn' }, answers: [{ text: words }],
    observed: { scope: { kind: 'all' }, studio: [], latest: null } }, { stream: (async () => { throw new ApiError('chat_ask_closed'); }) as never, pause: async () => {} });
  expect(outcome?.state).toBe('stale');
  expect(session.read().composer.draft.text).toContain('Typed before');
  expect(session.read().composer.draft.text).toContain(words);
  expect(session.words()).not.toContain('What budget?');
  // The small window gives its message an id and has a box of its own, so nothing is added here.
  const before = session.words();
  const again = await session.send(client, { id: 'item', question: `> What budget?\n\n${words}`, provider: 'p', model: 'm', thinking: 'standard', locale: 'en', from: { kind: 'turn' }, answers: [{ text: words }],
    observed: { scope: { kind: 'all' }, studio: [], latest: null } }, { stream: (async () => { throw new ApiError('chat_ask_closed'); }) as never, pause: async () => {} });
  expect(again?.state).toBe('stale');
  expect(session.words()).toBe(before);
  session.drop();
  client.clear();
});

test('after a record was deleted for good, an answer on its way leaves only the own words, and is not kept to be sent again', async () => {
  const [{ ChatSession }, { ApiError }] = await Promise.all([import('../src/ui/components/conversation-session'), import('../src/ui/api')]);
  const client = new QueryClient();
  const submission = { question: `> Is it about Ines Vale?\n> - Yes\n\n${words}`, provider: 'p', model: 'm', thinking: 'standard' as const, locale: 'en' as const, from: { kind: 'turn' as const }, answers: [{ picked: [0], text: words }],
    observed: { scope: { kind: 'all' as const }, studio: [], latest: null } };
  for (const here of [true, false]) {
    const session = new ChatSession(`erased-${here}`);
    // This window deletes it, or another one does and Lumen says so.
    const stream = async (_path: string, { signal }: { signal: AbortSignal }) => {
      if (!here) throw new ApiError('answer_erased');
      setTimeout(() => session.forgetErased(false, ['r1']));
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new ApiError('cancelled')), { once: true }));
    };
    await session.send(client, submission, { stream: stream as never, pause: async () => {} });
    expect(session.read().composer.failures).toEqual([]);
    expect(session.words()).toBe(words);
    session.drop();
  }
  client.clear();
});

test('unsent words on a card hold back an update, and move to the message box once the card takes no answer', async () => {
  const [{ createRoot }, drafts, { useStrayWords }, { unsentMessage }] = await Promise.all([
    import('react-dom/client'), import('../src/ui/lib/ask-drafts'), import('../src/ui/lib/ask-stray'), import('../src/ui/lib/unsent'),
  ]);
  const asked = turn('one', { ask: card });
  const keep = (thread = 'chat') => drafts.keepAsk(drafts.askKey(asked), thread, [{ picked: [], other: true, text: words }]);
  const put: string[] = [];
  const Box = ({ turns, busy }: { turns: ChatTurn[]; busy: boolean }) => { useStrayWords('chat', turns, busy, (text) => put.push(text)); return <p>{turns.length}{busy ? ' busy' : ''}</p>; };
  const place = page.document.getElementById('root')!;
  const root = createRoot(place as unknown as HTMLElement);
  const show = async (turns: ChatTurn[], busy = false) => { root.render(<Box turns={turns} busy={busy} />); await eventually(() => place.textContent === `${turns.length}${busy ? ' busy' : ''}`); await Bun.sleep(20); };
  keep();
  expect(unsentMessage()).toMatchObject({ at: 'chat', thread: 'chat' });
  await show([asked]);
  expect(put).toEqual([]);
  // Another window answered.
  await show([asked, turn('two', { answers: [{ text: 'Nine' }] })], true);
  expect(put).toEqual([]);
  await show([asked, turn('two', { answers: [{ text: 'Nine' }] })]);
  expect(put).toEqual([words]);
  expect(unsentMessage()).toBeUndefined();
  // The chat may not read any more what the card names.
  keep();
  await show([turn('one'), turn('two'), turn('three')]);
  expect(put).toEqual([words, words]);
  // Sent, they are the message's. Those of another chat stay.
  keep();
  keep('chat');
  drafts.sentAsk('other', [{ text: words }]);
  expect(unsentMessage()).toBeDefined();
  drafts.sentAsk('chat', [{ text: words }]);
  expect(unsentMessage()).toBeUndefined();
  // What was sent already is not unsent, although its answer is open for a change.
  drafts.keepAsk('one 1 two', 'chat', [{ picked: [], other: true, text: 'Nine' }], [{ text: 'Nine' }]);
  expect(unsentMessage()).toBeUndefined();
  drafts.dropAsks('chat');
  root.unmount();
  // React ends its work after that, and still needs the page.
  await rest(100);
});

test('what stands on a card goes with its chat, also when nothing else of that chat is held here', async () => {
  const [drafts, { unsentMessage }, { forgetErasedWords, heldSession }] = await Promise.all([
    import('../src/ui/lib/ask-drafts'), import('../src/ui/lib/unsent'), import('../src/ui/components/conversation-session'),
  ]);
  const keep = (thread: string, draft: object) => drafts.keepAsk(`${thread} 1 `, thread, [{ picked: [], other: false, text: '', ...draft }]);
  keep('gone', { other: true, text: words });
  keep('stays', { other: true, text: 'Nine' });
  expect(heldSession('gone')).toBeUndefined();
  expect(drafts.askedWords('gone')).toBe(words);
  forgetErasedWords(['gone']);
  expect(drafts.askedWords('gone')).toBe('');
  expect(drafts.askedWords('stays')).toBe('Nine');
  drafts.dropAsks('stays');
  expect(unsentMessage()).toBeUndefined();
  // An amount or a day that was entered holds back an update too. A box that was ticked does not.
  keep('amount', { picked: [1] });
  expect(unsentMessage()).toBeUndefined();
  keep('amount', { value: 35 });
  expect(unsentMessage()).toMatchObject({ thread: 'amount' });
  drafts.dropAsks('amount');
});
