import { afterAll, beforeAll, expect, test } from 'bun:test';
import type { ChatTurn } from '../src/chat/types';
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

const turn = (id: string, question: string, answer: string): ChatTurn => ({ id, question, answer, provider: 'google', model: 'gemini-helium', sources: [], createdAt: 1 });

test('a right-click offers to reply, quote and copy, and only what is still there leaves', async () => {
  const [{ createRoot }, { I18nProvider }, { TooltipProvider }, { MessageMenu }] = await Promise.all([
    import('react-dom/client'), import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/components/message-menu'),
  ]);
  const replies: string[] = [];
  const shown: string[] = [];
  const started: string[] = [];
  const actions = { startFrom: (turn: ChatTurn) => started.push(turn.id), hold() {}, reply: (quote: string) => replies.push(quote), edit() {}, retry() {}, save() {}, open() {}, jump() {}, draft() {} };
  const element = page.document.body.appendChild(page.document.createElement('div'));
  const app = createRoot(element as unknown as Element);
  /** `drawn` changes when the answer is drawn anew, as it is once it is finished. */
  const show = (turns: ChatTurn[], drawn = 0, writing = false) => app.render(<I18nProvider><TooltipProvider><div>
    <div data-chat-viewport="">
      <article data-chat-turn="one"><div className="chat-mine-stack"><ul className="chat-files-sent">
        <li><button type="button" aria-label="Show pier.png" onClick={() => shown.push('pier')}><img alt="" /></button></li>
        <li><button type="button" aria-label="Show trees.pdf" onClick={() => shown.push('trees')}>trees.pdf</button></li><li><span>gone.pdf</span></li>
      </ul><div className="chat-bubble chat-bubble-mine">Which tree?</div></div><div key={drawn} className="chat-bubble chat-bubble-theirs">The <b>willow</b>, by the pier. <a href="https://example.org">More</a></div></article>
      <article><div className="chat-bubble chat-bubble-mine">A note</div></article>
      <article><div className="chat-mine-stack"><ul className="chat-files-sent"><li><button type="button" aria-label="Show map.png" onClick={() => shown.push('map')}>map.png</button></li></ul></div></article>
      {writing && <div className="chat-turn-pending"><div className="chat-bubble chat-bubble-theirs">The boat</div></div>}
    </div>
    <MessageMenu turns={turns} shown actions={actions} />
  </div></TooltipProvider></I18nProvider>);
  const one = turn('one', '> The oak.\n\nWhich tree?', 'The **willow**, by the pier.');
  const send = (target: unknown, type: string, more = {}) => {
    const event = Object.assign(new page.Event(type, { bubbles: true, cancelable: true }), { clientX: 20, clientY: 20, pointerType: 'mouse', ...more });
    (target as { dispatchEvent: (event: Event) => boolean }).dispatchEvent(event);
    return event.defaultPrevented;
  };
  const entries = () => [...page.document.querySelectorAll('[role="menuitem"]')];
  const names = () => entries().map((entry) => entry.textContent);
  /** What is selected when the pointer goes down, and what the browser made of it when the menu is asked for. */
  const rightClick = (target: Element, before = '', after = before, more = {}) => {
    const select = (words: string) => {
      const range = { startContainer: target, endContainer: target };
      Object.assign(page, { getSelection: () => words ? { isCollapsed: false, rangeCount: 1, getRangeAt: () => range, toString: () => words, removeAllRanges: () => select('') } : null });
    };
    select(before);
    send(target, 'pointerdown', more);
    select(after);
    return send(target, 'contextmenu', more);
  };
  const choose = async (name: string) => {
    send(entries().find((entry) => entry.textContent === name), 'click');
    await eventually(() => !entries().length);
    await rest();
  };
  try {
    show([one]);
    await eventually(() => element.querySelector('[data-chat-viewport]')?.getAttribute('aria-label') === 'Messages');
    const [mine, theirs, note] = [...element.querySelectorAll('.chat-bubble')] as unknown as Element[];

    expect(rightClick(theirs!)).toBe(true);
    await eventually(() => entries().length > 0);
    expect(names()).toEqual(['Reply', 'Copy', 'New chat from here']);
    await choose('Copy');
    expect(copied).toEqual(['The **willow**, by the pier.']);

    // One's own words, without what they reply to.
    rightClick(mine!);
    await eventually(() => entries().length > 0);
    expect(names()).toEqual(['Reply', 'Copy', 'New chat from here', 'Show pier.png', 'Show trees.pdf']);
    await choose('Reply');
    await eventually(() => replies.length === 1);
    expect(replies).toEqual(['Which tree?']);

    rightClick(theirs!, 'by the pier');
    await eventually(() => entries().length > 0);
    expect(names()).toEqual(['Reply', 'Quote selection', 'Copy', 'Copy selection', 'New chat from here']);
    await choose('Quote selection');
    await eventually(() => replies.length === 2);
    expect(replies[1]).toBe('by the pier');

    // A Mac selects the word under the pointer by itself.
    rightClick(theirs!, '', 'willow');
    await eventually(() => entries().length > 0);
    expect(names()).toEqual(['Reply', 'Copy', 'New chat from here']);
    await choose('Copy');

    // What is not stored as a question or an answer can only be copied.
    rightClick(note!);
    await eventually(() => entries().length > 0);
    expect(names()).toEqual(['Copy']);
    await choose('Copy');
    expect(copied.at(-1)).toBe('A note');

    // A link and a finger keep what the browser does.
    expect(rightClick(theirs!.querySelector('a')!)).toBe(false);
    expect(rightClick(theirs!, '', '', { pointerType: 'touch' })).toBe(false);

    // On a file, a picture as well, the menu is for that file and the message it came with.
    rightClick(element.querySelector('.chat-files-sent img') as unknown as Element);
    await eventually(() => entries().length > 0);
    expect(names()).toEqual(['Reply', 'Copy', 'New chat from here', 'Show pier.png']);
    // It has the keyboard before it opens, so closing what it shows brings the keyboard back to it.
    const focused: number[] = [];
    Object.assign(element.querySelector('[aria-label="Show pier.png"]')!, { focus: () => focused.push(shown.length) });
    await choose('Show pier.png');
    await eventually(() => shown.length === 1);
    expect(focused).toEqual([0]);
    // One that is gone cannot be shown.
    rightClick(element.querySelector('.chat-files-sent span') as unknown as Element);
    await eventually(() => entries().length > 0);
    expect(names()).toEqual(['Reply', 'Copy', 'New chat from here']);
    await choose('Copy');
    expect(copied.at(-1)).toBe('Which tree?');
    // Files without words have nothing to reply to or copy.
    rightClick(element.querySelector('[aria-label="Show map.png"]') as unknown as Element);
    await eventually(() => entries().length > 0);
    expect(names()).toEqual(['Show map.png']);
    await choose('Show map.png');
    await eventually(() => shown.length === 2);
    expect(shown).toEqual(['pier', 'map']);

    // What it was opened for goes once it is closed, and with it the words that were selected.
    const place = () => (element.querySelector('.message-menu-at') as unknown as HTMLElement).style.left;
    rightClick(theirs!, 'by the pier');
    await eventually(() => entries().length > 0);
    expect(place()).toBeTruthy();
    send(page.document, 'keydown', { key: 'Escape' });
    await eventually(() => !entries().length && !place());

    // The keyboard stays with an answer that is drawn anew, while the menu is open and after that.
    const at = () => [...element.querySelectorAll('.chat-bubble[aria-label]')];
    const answer = () => element.querySelector('.chat-bubble-theirs');
    send(theirs, 'keydown', { key: 'Shift' });
    send(theirs, 'contextmenu');
    await eventually(() => entries().length > 0);
    show([one], 1);
    await eventually(() => answer() !== (theirs as unknown));
    send(page.document, 'keydown', { key: 'Escape' });
    await eventually(() => at().length === 1);
    expect(at()[0] === answer()).toBe(true);
    const drawn = answer();
    show([one], 2);
    await eventually(() => answer() !== drawn);
    expect(at().length).toBe(1);
    expect(at()[0] === answer()).toBe(true);

    // Copy takes the whole answer that was finished while the menu was open. Without one the menu closes.
    const pending = () => element.querySelector('.chat-turn-pending .chat-bubble') as unknown as Element;
    const after = async (from: ChatTurn[], to: ChatTurn[], words = '') => {
      show(from, 2, true);
      await eventually(() => Boolean(pending()));
      rightClick(pending(), words);
      await eventually(() => entries().length > 0);
      show(to, 2);
      await eventually(() => !pending());
      await rest();
      return names();
    };
    const two = turn('two', 'And then?', 'The **boat** leaves at nine.');
    // The last ones: an earlier question was edited, and the last answer was tried again.
    for (const [from, to] of [[[one], [one, two, turn('three', 'Why?', 'The tide.')]], [[], [two]], [[one, turn('old', 'Then?', 'At ten.')], [one, two]], [[one, { ...two, answer: 'At ten.' }], [one, { ...two, createdAt: 2 }]]] as [ChatTurn[], ChatTurn[]][]) {
      const count = copied.length;
      expect(await after(from, to)).toEqual(['Copy']);
      await choose('Copy');
      expect(copied.slice(count)).toEqual([two.answer]);
    }
    expect(await after([one], [one])).toEqual([]);
    expect(await after([one, two], [one])).toEqual([]);
    // The words that were selected can still be copied, unless the answer is gone.
    expect(await after([one], [one, two], 'The boat')).toEqual(['Copy', 'Copy selection']);
    await choose('Copy selection');
    expect(copied.at(-1)).toBe('The boat');
    expect(await after([one], [one], 'The boat')).toEqual([]);

    // A new chat starts with the stored message, and not when that is gone.
    show([one], 2);
    await rest();
    for (const there of [true, false]) {
      rightClick(mine!);
      await eventually(() => entries().length > 0);
      if (there) await choose('New chat from here');
      else {
        show([], 2);
        await eventually(() => !names().includes('New chat from here'));
        send(page.document, 'keydown', { key: 'Escape' });
        await eventually(() => !entries().length);
      }
      expect(started).toEqual(['one']);
    }

    // The chat was cleared while the menu was open.
    show([one], 2);
    await rest();
    rightClick(mine!);
    await eventually(() => entries().length > 0);
    show([]);
    await eventually(() => !names().includes('Reply'));
    expect(replies.length).toBe(2);
  } finally { app.unmount(); Object.assign(page, { getSelection: () => null }); await rest(); }
}, 60_000);

test('a tap or a long touch shows the buttons of one message, and an open menu keeps them', async () => {
  const [{ createRoot }, { I18nProvider }, { MessageMenu }] = await Promise.all([import('react-dom/client'), import('../src/ui/i18n'), import('../src/ui/components/message-menu')]);
  Object.assign(page, { getSelection: () => null });
  const actions = { hold() {}, edit() {}, retry() {}, save() {}, open() {}, jump() {}, draft() {} };
  const element = page.document.body.appendChild(page.document.createElement('div'));
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><div>
    <div data-chat-viewport="">
      <article data-chat-turn="one"><div className="chat-mine"><div className="chat-bubble chat-bubble-mine">Which tree?</div></div><div className="chat-theirs"><div className="chat-bubble chat-bubble-theirs">The willow.</div></div></article>
    </div>
    <MessageMenu turns={[turn('one', 'Which tree?', 'The willow.')]} shown actions={actions} />
  </div></I18nProvider>);
  try {
    await eventually(() => Boolean(element.querySelector('[data-chat-viewport][tabindex]')));
    const [mine, theirs] = ['.chat-bubble-mine', '.chat-bubble-theirs'].map((name) => element.querySelector(name)!);
    const send = (target: unknown, type: string, pointerType = 'touch') => {
      (target as EventTarget).dispatchEvent(Object.assign(new page.Event(type, { bubbles: true, cancelable: true }), { pointerType, clientX: 20, clientY: 20 }) as unknown as Event);
    };
    const touched = () => [...element.querySelectorAll('[data-touched]')].map((side) => side.className);
    const tap = (target: unknown) => { for (const type of ['pointerdown', 'pointerup', 'click']) send(target, type); };
    tap(mine);
    expect(touched()).toEqual(['chat-mine']);
    tap(theirs);
    expect(touched()).toEqual(['chat-theirs']);
    // A finger that scrolls touches nothing.
    send(mine, 'pointerdown');
    send(mine, 'pointercancel');
    await rest(500);
    expect(touched()).toEqual(['chat-theirs']);
    send(mine, 'pointerdown');
    await rest(500);
    expect(touched()).toEqual(['chat-mine']);
    tap(element.querySelector('article'));
    expect(touched()).toEqual([]);

    send(theirs, 'pointerdown', 'mouse');
    send(theirs, 'contextmenu', 'mouse');
    await eventually(() => Boolean(page.document.querySelector('[role="menuitem"]')));
    expect(theirs!.hasAttribute('data-menu-open')).toBe(true);
    send(page.document, 'keydown');
    (page.document as unknown as EventTarget).dispatchEvent(Object.assign(new page.Event('keydown', { bubbles: true, cancelable: true }), { key: 'Escape' }) as unknown as Event);
    await eventually(() => !theirs!.hasAttribute('data-menu-open'));
  } finally { app.unmount(); await rest(); element.remove(); }
});
