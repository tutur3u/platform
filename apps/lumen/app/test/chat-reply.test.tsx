import { afterAll, beforeAll, expect, test } from 'bun:test';
import type { ChatDetail, ChatTurn } from '../src/chat/types';
import type { apiStream } from '../src/ui/api';
import { browserPage, eventually, rest } from './browser-page';

/** The questions that left. */
const sent: string[] = [];
const page = browserPage(async (url, init) => {
  if (String(url).endsWith('/send')) sent.push(JSON.parse(String(init!.body)).question);
  return Response.json({ error: 'not_found' }, { status: 404 });
});
// Every browser has this, and the page without one does not.
const ownEvent = globalThis.CustomEvent;
beforeAll(() => {
  Object.defineProperty(globalThis, 'CSS', { value: { escape: (text: string) => text }, configurable: true });
  // A dialog sends one of the page's own when it takes the keyboard.
  globalThis.CustomEvent = (page as unknown as { CustomEvent: typeof CustomEvent }).CustomEvent;
});
afterAll(() => { Reflect.deleteProperty(globalThis, 'CSS'); globalThis.CustomEvent = ownEvent; });
const turn = (id: string, question: string, answer: string, createdAt: number): ChatTurn => ({ id, question, answer, provider: 'google', model: 'gemini-helium', sources: [], createdAt });
const chat = (id: string, title: string, turns: ChatTurn[]): ChatDetail => ({
  studio: [], usage: { requests: 0 } as ChatDetail['usage'], turns,
  thread: { id, title, pinned: false, scope: { kind: 'all' }, provider: null, model: null, createdAt: 1, updatedAt: 1 },
});

async function show(detail: ChatDetail, providers: object[] = []) {
  const [{ createRoot }, query, router, { ChatThreadView }, { chatSession }, { I18nProvider }, { TooltipProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/chat-thread'),
    import('../src/ui/components/conversation-session'), import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(['collections'], []);
  client.setQueryData(['meta'], { providers });
  if (providers.length) client.setQueryData(['settings'], { values: {} });
  const root = router.createRootRoute({ component: () => <ChatThreadView detail={detail} /> });
  const routes = router.createRouter({ routeTree: root, history: router.createMemoryHistory() });
  // Each chat gets a place of its own, so one test leaves nothing for the next.
  const element = page.document.body.appendChild(page.document.createElement('div'));
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  await eventually(() => Boolean(element.querySelector('.chat-composer')));
  const session = chatSession(detail.thread.id);
  return { element, client, session, title: () => element.querySelector('h2')!.textContent,
    press: (target: { dispatchEvent: (event: Event) => boolean } | null) => target!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true })),
    close: async () => { session.drop(); app.unmount(); await rest(); client.clear(); } };
}

test('any message can be replied to, and its quote leads back to exactly that message', async () => {
  const { element, session, client, press, title, close } = await show(chat('reply', 'Trees', [
    turn('one', 'Which tree is **oldest**?', 'The willow.', 1_000),
    turn('two', '> Which tree is oldest?\n\nAre you sure?', 'Yes.', 2_000),
    turn('three', '> The willow.\n\nHow old?', 'Forty years.', 3_000),
  ]));
  try {
    const at = (id: string) => element.querySelector(`[data-chat-turn="${id}"]`)!;
    const quoted = () => element.querySelector('.chat-context')?.textContent;
    await eventually(() => element.querySelectorAll('[data-chat-turn]').length === 3);
    expect(title()).toBe('Trees');
    expect(at('one').querySelector('.chat-name')!.textContent).toBe('Gemini Helium');
    // The id stays where somebody looks for it.
    expect(at('one').querySelector('.chat-name')!.getAttribute('title')).toBe('gemini-helium');
    // Only the last question has a status, and it was read.
    expect([...element.querySelectorAll('.chat-status')].map((line) => line.textContent)).toEqual(['Read']);
    expect(at('three').querySelector('.chat-status')).not.toBeNull();

    press(at('one').querySelector('button[aria-label="Reply to your message"]'));
    await eventually(() => quoted() === 'Replying toWhich tree is oldest?');
    press([...at('three').querySelectorAll('.chat-actions button')].find((button) => button.textContent === 'Reply')!);
    await eventually(() => quoted() === 'Replying toForty years.');

    const found: string[] = [];
    for (const kind of ['mine', 'theirs']) {
      const bubble = at('one').querySelector(`.chat-bubble-${kind}`)!;
      Object.assign(bubble, { scrollIntoView: () => found.push(kind) });
    }
    press(at('two').querySelector('button.chat-quote'));
    press(at('three').querySelector('button.chat-quote'));
    expect(found).toEqual(['mine', 'theirs']);

    // The quote of a question that has no answer yet leads back as well, and so does the one of a question that failed.
    const stream = ((_path, options) => new Promise<void>((_, reject) => { options.signal?.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError'))); })) as typeof apiStream;
    void session.send(client, { question: '> The willow.\n\nWhere is it?', provider: 'google', model: 'gemini-helium', thinking: 'standard', locale: 'en',
      from: { kind: 'draft' }, observed: { scope: { kind: 'all' }, studio: [], latest: { id: 'three', createdAt: 3_000 } } }, { stream, pause: async () => {} });
    await eventually(() => Boolean(element.querySelector('.chat-turn-pending button.chat-quote')));
    press(element.querySelector('.chat-turn-pending button.chat-quote'));
    session.stop();
    await eventually(() => Boolean(element.querySelector('[data-chat-failed] button.chat-quote')));
    press(element.querySelector('[data-chat-failed] button.chat-quote'));
    expect(found).toEqual(['mine', 'theirs', 'theirs', 'theirs']);
  } finally { await close(); }
}, 60_000);

test('a record deleted for good closes the question about replacing answers, which still holds a quote', async () => {
  const { forgetErased } = await import('../src/ui/lib/forget-erased');
  const detail = chat('replace', 'Trees', [turn('one', 'What does it cost?', 'The zebrafinch costs 40.', 1_000),
    turn('two', '> The zebrafinch costs 40.\n\nWhy so much?', 'It is rare.', 2_000), turn('three', 'And now?', 'The same.', 3_000)]);
  Object.assign(detail.thread, { provider: 'google', model: 'gemini-helium' });
  const { element, client, press, close } = await show(detail, [{ id: 'google', label: 'Google', defaultModel: 'gemini-helium', ready: true, local: false, canAnswer: true, checking: false }]);
  const asked = () => page.document.querySelector('[role="alertdialog"]');
  const box = () => element.querySelector('.chat-dock')!;
  const send = () => box().querySelector('form')!.dispatchEvent(new page.Event('submit', { bubbles: true, cancelable: true }));
  try {
    await eventually(() => element.querySelectorAll('[data-chat-turn]').length === 3);
    press(element.querySelector('[data-chat-turn="two"] button[aria-label="Edit and resend"]'));
    await eventually(() => Boolean(box().textContent?.includes('zebrafinch')));
    send();
    await eventually(() => Boolean(asked()));
    await forgetErased(client, { stamp: crypto.randomUUID(), records: ['gone'], chats: [] });
    await eventually(() => !asked());
    expect(box().textContent).not.toContain('zebrafinch');
    expect(sent).toEqual([]);
    // The person's own words are still there and can be sent.
    send();
    await eventually(() => Boolean(asked()));
    press([...asked()!.querySelectorAll('button')].find((button) => button.textContent === 'Replace answer')!);
    await eventually(() => sent.length > 0);
    expect(sent).toEqual(['Why so much?']);
  } finally { await close(); }
}, 60_000);

test('a new chat goes by its first question until its title is stored', async () => {
  const { session, client, title, close } = await show(chat('fresh', '', []));
  try {
    expect(title()).toBe('New chat');
    // It ends when the chat is closed, or it would keep every later question of this process waiting.
    const stream = ((_path, options) => new Promise<void>((_, reject) => { options.signal?.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError'))); })) as typeof apiStream;
    void session.send(client, { question: 'Which tree is oldest?', provider: 'google', model: 'gemini-helium', thinking: 'standard', locale: 'en',
      from: { kind: 'draft' }, observed: { scope: { kind: 'all' }, studio: [], latest: null } }, { stream, pause: async () => {} });
    await eventually(() => title() === 'Which tree is oldest?');
  } finally { await close(); }
}, 60_000);

test('only words selected inside one message are quoted', async () => {
  const { messageAround, selectedIn } = await import('../src/ui/components/chat-quote');
  const box = page.document.createElement('div');
  box.innerHTML = '<p id="in">Forty years</p>';
  const outside = page.document.createElement('p');
  const range = (from: unknown, to: unknown, after: string) => ({
    startContainer: from, endContainer: to, cloneRange: () => ({ setStartAfter() {}, toString: () => after }),
  });
  const pick = (value: unknown, words = 'Forty') => {
    (page as unknown as { getSelection: () => unknown }).getSelection = () => value && { isCollapsed: false, rangeCount: 1, getRangeAt: () => value, toString: () => words };
  };
  const inside = box.querySelector('p');
  try {
    pick(null);
    expect(selectedIn(box as unknown as Element)).toBe('');
    pick(range(inside, inside, ''));
    expect(selectedIn(box as unknown as Element)).toBe('Forty');
    // The gap a source number leaves goes, and a name that begins with a full stop stays.
    pick(range(inside, inside, ''), 'count \n. Use .NET 9 , then');
    expect(selectedIn(box as unknown as Element)).toBe('count. Use .NET 9, then');
    // Three presses select a whole paragraph, up to the start of the next thing.
    pick(range(inside, outside, ''));
    expect(selectedIn(box as unknown as Element)).toBe('Forty');
    pick(range(inside, outside, 'words of the next message'));
    expect(selectedIn(box as unknown as Element)).toBe('');
    pick(range(outside, inside, ''));
    expect(selectedIn(box as unknown as Element)).toBe('');
    // Words over two bubbles of one answer are inside one message, words over two answers are not.
    const thread = page.document.createElement('div');
    thread.innerHTML = '<div class="chat-parts"><div class="chat-bubble"><p>One</p></div><div class="chat-bubble"><p>Two</p></div></div><div class="chat-bubble"><p>Three</p></div>';
    const [one, two, three] = [...thread.querySelectorAll('p')];
    pick(range(one, two, ''), 'One\nTwo');
    expect(selectedIn(messageAround(one as unknown as Element))).toBe('One\nTwo');
    pick(range(two, three, 'Three'), 'Two\nThree');
    expect(selectedIn(messageAround(two as unknown as Element))).toBe('');
    expect(messageAround(three as unknown as Element)?.className).toBe('chat-bubble');
  } finally { (page as unknown as { getSelection: () => null }).getSelection = () => null; }
});
