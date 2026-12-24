import { afterAll, beforeAll, expect, test } from 'bun:test';
import type { ChatTurn } from '../src/chat/types';
import { trackActivity } from '../src/chat/activity';
import { quotedPart, quotedTurn } from '../src/ui/components/conversation-text';
import { unfold } from '../src/ui/reading-words';
import { browserPage, eventually, rest } from './browser-page';

const page = browserPage();
const ownEvent = globalThis.CustomEvent;
const copied: string[] = [];
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
beforeAll(() => {
  globalThis.CustomEvent = (page as unknown as { CustomEvent: typeof CustomEvent }).CustomEvent;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { copied.push(text); } }, configurable: true });
});
afterAll(() => {
  globalThis.CustomEvent = ownEvent;
  if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard); else Reflect.deleteProperty(navigator, 'clipboard');
});

const PARTS = ['The **willow** stands by the pier, behind the shed [1].', 'It was planted in the spring of 2019. The old oak beside it fell in a storm.', 'Bring a coat.'];
const answer = `${PARTS[0]}\n\n${PARTS[1]} ${'Nobody misses it. '.repeat(8).trim()}\n\n${PARTS[2]}`;
const turn: ChatTurn = { id: 'one', question: 'Which tree?', answer, provider: 'google', model: 'gemini-helium', sources: [], createdAt: 1 };

test('a new answer is marked for several bubbles, which an older one is not', () => {
  expect(trackActivity('standard', () => {}).activity).toEqual({ mode: 'standard', steps: [], bubbles: true });
});

test('one bubble is copied, replied to and taken along alone, and the answer stays one', async () => {
  const [{ createRoot }, { I18nProvider }, { TooltipProvider }, { MessageMenu }, { AnswerBubbles }] = await Promise.all([
    import('react-dom/client'), import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/components/message-menu'), import('../src/ui/components/answer-bubbles'),
  ]);
  const replies: string[] = [];
  const started: unknown[] = [];
  const actions = { startFrom: (from: ChatTurn, quote?: string) => started.push([from.id, quote]), hold() {}, reply: (quote: string) => replies.push(quote), edit() {}, retry() {}, save() {}, open() {}, jump() {}, draft() {} };
  const element = page.document.body.appendChild(page.document.createElement('div'));
  const app = createRoot(element as unknown as Element);
  const send = (target: unknown, type: string, more = {}) => (target as { dispatchEvent: (event: Event) => boolean }).dispatchEvent(Object.assign(new page.Event(type, { bubbles: true, cancelable: true }), { clientX: 20, clientY: 20, pointerType: 'mouse', ...more }));
  const entries = () => [...page.document.querySelectorAll('[role="menuitem"]')];
  const choose = async (at: number, name: string) => {
    const bubble = element.querySelectorAll('.chat-bubble-theirs')[at];
    send(bubble, 'pointerdown');
    send(bubble, 'contextmenu');
    await eventually(() => entries().length > 0);
    send(entries().find((entry) => entry.textContent === name), 'click');
    await eventually(() => !entries().length);
    await rest();
  };
  const show = (text: string) => app.render(<I18nProvider><TooltipProvider><div>
    <div data-chat-viewport=""><article className="chat-turn" data-chat-turn="one"><AnswerBubbles text={text}>{(words, last) => <p data-last={last}>{words}</p>}</AnswerBubbles></article></div>
    <MessageMenu turns={[{ ...turn, answer: text }]} shown actions={actions} />
  </div></TooltipProvider></I18nProvider>);
  try {
    show(answer);
    await eventually(() => element.querySelector('[data-chat-viewport]')?.getAttribute('aria-label') === 'Messages');
    expect(element.querySelectorAll('.chat-parts')).toHaveLength(1);
    expect([...element.querySelectorAll('.chat-bubble-theirs p')].map((words) => words.getAttribute('data-last'))).toEqual(['false', 'false', 'true']);
    await choose(0, 'Copy');
    await choose(2, 'Copy');
    expect(copied).toEqual([PARTS[0]!, PARTS[2]!]);
    await choose(2, 'Reply');
    await eventually(() => replies.length === 1);
    expect(replies).toEqual(['Bring a coat.']);
    await choose(0, 'New chat from here');
    await eventually(() => started.length === 1);
    expect(started).toEqual([['one', 'The willow stands by the pier, behind the shed.']]);
    // An answer of one bubble is taken along as before, without a quote.
    show(PARTS[0]!);
    await eventually(() => element.querySelectorAll('.chat-bubble-theirs').length === 1);
    await choose(0, 'New chat from here');
    await eventually(() => started.length === 2);
    expect(started[1]).toEqual(['one', undefined]);
  } finally {
    app.unmount();
    await rest();
    element.remove();
  }
});

test('a quote leads back to its bubble', () => {
  expect(quotedTurn([turn], 1, 'It was planted in the spring of 2019. The old oak beside it fell in a storm.')).toEqual({ id: 'one', mine: false });
  const shown = ['The willow stands by the pier, behind the shed 1.', 'It was planted in the spring of 2019. The old oak'];
  expect(quotedPart(shown, 'It was planted in the spring of 2019. The old oak beside…')).toBe(1);
  expect(quotedPart(shown, 'The willow stands by the pier, behind the shed.')).toBe(0);
  // Words over two bubbles lead to where they begin, and words that are not there to the first one.
  expect(quotedPart(shown, 'behind the shed. It was planted in the spring of 2019.')).toBe(0);
  expect(quotedPart(shown, 'A pine.')).toBe(0);
});

test('a quote that begins with a short sentence leads to the bubble that has the rest of it too', () => {
  const shown = ['Yes. The willow stands by the pier.', 'Yes. The oak fell in a storm 2. Nobody misses it.'];
  expect(quotedPart(shown, 'Yes. The oak fell in a storm. Nobody misses it.')).toBe(1);
  expect(quotedPart(shown, 'Yes. The willow stands by the pier.')).toBe(0);
});

test('only the folded bubble with the word that is read opens, once', () => {
  const root = page.document.createElement('div');
  root.innerHTML = [0, 1].map((n) => `<div class="chat-bubble"><div class="chat-fold" data-folded="true"><p>word ${n}</p></div><button class="chat-fold-toggle"></button></div>`).join('');
  const pressed: number[] = [];
  const folds = [...root.querySelectorAll('.chat-fold')];
  folds.forEach((fold) => { fold.getBoundingClientRect = () => ({ bottom: 100 }) as never; });
  root.querySelectorAll('.chat-fold-toggle').forEach((button, n) => button.addEventListener('click', () => { pressed.push(n); folds[n]!.toggleAttribute('data-folded'); }));
  const word = root.querySelectorAll('p')[1] as unknown as Element;
  unfold(word, 90);
  expect(pressed).toEqual([]);
  for (let frame = 0; frame < 3; frame += 1) unfold(word, 140);
  expect(pressed).toEqual([1]);
});
