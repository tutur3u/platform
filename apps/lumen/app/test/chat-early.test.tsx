import { afterEach, expect, test } from 'bun:test';
import { useRef, useState } from 'react';
import { browserPage, rest } from './browser-page';
import { pageKeyboard } from './page-keyboard';

const page = browserPage();
const doc = page.document as unknown as Document;
const { keys, use, type } = pageKeyboard(page);
let stop: (() => Promise<void>) | undefined;
afterEach(async () => { await stop?.(); stop = undefined; });

/** The Chat page with nothing but its box, and the moves of the router. */
async function open() {
  const restore = use();
  const [{ createRoot }, early, typed] = await Promise.all([import('react-dom/client'), import('../src/ui/chat-early'), import('../src/ui/lib/typed-text')]);
  const moves: Record<string, (event: { toLocation: { pathname: string; search: object } }) => void> = {};
  const left: string[] = [];
  early.followChatPage({ subscribe: (name, run) => { moves[name] = run; } }, (words) => { left.push(words); });
  const link = doc.createElement('a');
  doc.body.append(link);
  keys.active = link;
  const app = createRoot(doc.getElementById('root')!);
  const drafts: Record<string, string> = {};
  function Chat({ id }: { id: string }) {
    const box = useRef<HTMLTextAreaElement>(null);
    const [text, setText] = useState(drafts[id] ?? '');
    drafts[id] = text;
    early.useChatPageKeyboard(id, box, (words) => setText(typed.addWritten(text, words)));
    return <textarea ref={box} data-chat={id} value={text} readOnly />;
  }
  const go = (pathname: string, search: object = {}, name = 'onBeforeLoad') => moves[name]!({ toLocation: { pathname, search } });
  stop = async () => { app.unmount(); go('/'); await rest(); link.remove(); restore(); };
  const field = () => doc.querySelector<HTMLTextAreaElement>('.chat-early');
  const send = (name: string, more: object = {}) => { const event = Object.assign(new page.Event(name, { bubbles: true, cancelable: true }), more); field()!.dispatchEvent(event as never); return event; };
  return {
    early, typed, link, left, drafts, go, field, send,
    /** What the browser does with keys in the field that has the keyboard. */
    write(words: string, inputType = 'insertText') { for (const letter of words) { expect(keys.active === field()).toBe(true); field()!.value += letter; send('input', { inputType }); } },
    show: async (id?: string) => { app.render(id ? <Chat key={id} id={id} /> : null); await rest(); },
    inBox: (id: string) => keys.active?.getAttribute('data-chat') === id,
  };
}

test('what is typed while a chat loads lands in its box, behind the words that wait there', async () => {
  const { go, early, write, show, drafts, inBox, field, typed } = await open();
  go('/chat', { thread: 'one' });
  write('hel');
  // The page is there and still loads the chat.
  early.chatLoads('one');
  write('lo ');
  await show('one');
  expect(drafts.one).toBe('hello ');
  expect(inBox('one')).toBe(true);
  expect(field()).toBeNull();
  expect(typed.wasTyped('hello')).toBe(true);

  drafts.two = 'A held draft';
  go('/chat', { thread: 'draft-two' });
  write('goes on');
  await show('two');
  expect(drafts.two).toBe('A held draft goes on');
  // Nobody knows who wrote the first part.
  expect(typed.wasTyped('A held draft goes on')).toBe(false);
  expect(keys.moved.every((options) => options?.preventScroll)).toBe(true);
});

test('a new chat gets the words, and not the chat that was open or still loading', async () => {
  const { go, early, write, show, drafts, link, inBox, field } = await open();
  go('/chat', { thread: 'old' });
  await show('old');
  keys.active = link;
  const made = early.expectChat();
  write('for the new one');
  type('x', link);
  expect(keys.active === field()).toBe(true);
  go('/chat', { thread: 'draft-new' });
  made();
  await show('new');
  expect([drafts.old, drafts.new]).toEqual(['', 'for the new one']);

  // Two rows pressed one after the other: the first one still arrives.
  keys.active = link;
  go('/chat', { thread: 'third' });
  go('/chat', { thread: 'fourth' });
  write('hi');
  await show('third');
  expect([drafts.third, inBox('third')]).toEqual(['', false]);
  await show('fourth');
  expect([drafts.fourth, inBox('fourth')]).toEqual(['hi', true]);
});

test('a word that is being composed is finished before the keyboard moves on', async () => {
  const { go, write, send, show, drafts, inBox, field } = await open();
  go('/chat', {});
  send('compositionstart');
  write('tiê', 'insertCompositionText');
  await show('one');
  expect([drafts.one, keys.active === field()]).toEqual(['', true]);
  write('ng', 'insertCompositionText');
  send('compositionend');
  write(' ');
  await rest();
  expect([drafts.one, inBox('one')]).toEqual(['tiêng ', true]);
});

test('without a chat the keyboard goes back, and the words wait for the next one', async () => {
  const { go, early, write, send, show, drafts, link, field, left } = await open();
  const failed = early.expectChat();
  write('kept');
  expect(send('keydown', { key: 'Enter' }).defaultPrevented).toBe(true);
  expect(send('keydown', { key: 'Enter', shiftKey: true }).defaultPrevented).toBe(false);
  failed();
  expect([field(), keys.active]).toEqual([null, link]);
  go('/chat', { thread: 'one' });
  await show('one');
  expect(drafts.one).toBe('kept');

  // It could not be loaded, and the person goes somewhere else.
  await show();
  keys.active = link;
  go('/chat', { thread: 'two' });
  write('lost?');
  early.noChat();
  expect([keys.active, left]).toEqual([link, []]);
  go('/tasks');
  expect(left).toEqual(['lost?']);
  // Chat found nothing to open.
  go('/chat', {});
  expect(keys.active === field()).toBe(true);
  go('/chat', {}, 'onResolved');
  expect(field()).toBeNull();
});

test('it takes the keyboard from nobody, and not on a touch screen or for the chat that shows', async () => {
  const { go, show, link, field, inBox } = await open();
  const search = doc.createElement('input');
  doc.body.append(search);
  keys.active = search;
  go('/chat', { thread: 'one' });
  expect(keys.active).toBe(search);
  await show('one');
  expect(keys.active).toBe(search);
  search.remove();
  // Its address changes after the first answer, or Settings open over it.
  for (const to of [{ thread: 'one' }, { thread: 'one', settingsTab: 'chat' }, { settingsTab: 'chat' }, { empty: true }]) {
    keys.active = link;
    go('/chat', to);
    expect([field(), keys.active]).toEqual([null, link]);
  }
  keys.hover = false;
  go('/chat', { thread: 'two' });
  expect(field()).toBeNull();
  await show('two');
  expect(inBox('two')).toBe(false);
});
