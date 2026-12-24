import { expect, test } from 'bun:test';
import type { ChatDetail, ChatStreamEvent, ChatTurn } from '../src/chat/types';
import type { SessionState } from '../src/ui/components/conversation-session';
import { withStored } from '../src/ui/lib/stored-items';
import type { WindowItem } from '../src/ui/window-chat';
import { browserPage, clearWindow, eventually, rest } from './browser-page';

const turn = (id: string, question: string, createdAt = 1): ChatTurn => ({ id, question, answer: `Answer to ${question}`, provider: 'ollama', model: 'small', sources: [], createdAt });
const chatOf = (id: string, turns: ChatTurn[], more: Partial<ChatDetail['thread']> = {}): ChatDetail => ({
  studio: [], usage: { requests: 0 } as ChatDetail['usage'], turns,
  thread: { id, title: turns[0]?.question ?? '', pinned: false, scope: { kind: 'all' }, provider: null, model: null, createdAt: 1, updatedAt: 1, ...more },
});
const A = '7f0c6f0e-0000-4000-8000-0000000000b1';
const OLD = '7f0c6f0e-0000-4000-8000-0000000000b2';
const chats: Record<string, ChatDetail> = {};
let sent: { chat: string; body: Record<string, unknown>; emit: (event: ChatStreamEvent) => void }[] = [];
let hold: Promise<void> | undefined;
let capture = () => Response.json({ kind: 'ask' });
const meta = { providers: [{ id: 'anthropic', label: 'Anthropic', defaultModel: 'fixture-large', ready: true, local: false, canAnswer: true, checking: false }, { id: 'ollama', label: 'Ollama', defaultModel: 'small', ready: false, local: true, canAnswer: true, checking: false }] };
const settings = { values: { 'default.ask.provider': 'anthropic', 'default.ask.model': 'fixture-large' } };

const page = browserPage(async (url, init) => {
  const path = String(url).split('?')[0]!;
  if (path === '/api/meta') return Response.json(meta);
  if (path === '/api/settings') return Response.json(settings);
  if (path === '/api/local-providers/ollama') return Response.json({ id: 'ollama', label: 'Ollama', baseURL: 'http://127.0.0.1:11434', defaultBaseURL: 'http://127.0.0.1:11434', state: 'running', models: [{ id: 'small' }] });
  if (path === '/api/mind/capture') { await hold; return capture(); }
  if (path === '/api/chat' && init?.method === 'POST') { chats[A] = chatOf(A, []); return Response.json(chats[A].thread); }
  if (path === '/api/chat') return Response.json(Object.values(chats).filter(({ turns }) => turns.length).map(({ thread }) => thread));
  const [, id = '', send] = /^\/api\/chat\/([^/]+)(\/send)?$/.exec(path) ?? [];
  if (send) return new Response(new ReadableStream({
    start(controller) {
      const emit = (event: ChatStreamEvent) => { controller.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`)); if (event.type === 'done') controller.close(); };
      sent.push({ chat: id, body: JSON.parse(String(init!.body)), emit });
    },
  }));
  return chats[id] ? Response.json(chats[id]) : Response.json({ error: 'not_found' }, { status: 404 });
});

const item = (id: string, more: Partial<WindowItem> = {}): WindowItem => ({ id, text: id, state: 'done', asked: true, turnId: id, ...more });
const quiet = (more: Partial<SessionState> = {}): SessionState => ({ composer: { draft: { text: '' }, failures: [] }, ...more });
const message = (id: string, replace?: string) => ({ id, question: id, replace, provider: 'ollama', model: 'small', phase: 'sent' as const, text: '' });

test('the window shows what its chat holds, once and in order', () => {
  const turns = [turn('a', 'a'), turn('b', 'b'), turn('c', 'c')];
  const ids = (items: WindowItem[]) => items.map(({ id, state }) => `${id}:${state}`);
  expect(ids(withStored([], turns, quiet()))).toEqual(['a:done', 'b:done', 'c:done']);
  const same = withStored([], turns, quiet());
  // Nothing new: the same list, or the window would draw itself again and again.
  expect(withStored(same, turns, quiet())).toBe(same);
  // A saved note keeps its place, a question without an answer stays last, and what is no longer stored goes.
  const mixed = [item('a'), item('note', { asked: false, turnId: undefined }), item('gone'), item('failed', { state: 'failed', turnId: undefined })];
  expect(ids(withStored(mixed, turns, quiet()))).toEqual(['a:done', 'note:done', 'b:done', 'c:done', 'failed:failed']);
  // Its own question on the way is left alone.
  const own = [item('a'), item('mine', { state: 'working', turnId: undefined })];
  expect(withStored(own, turns, quiet({ outgoing: message('mine') }))).toBe(own);
  // One the Chat page asked is shown until it is stored, and stands in for the answer it replaces.
  const adopted = withStored(same, turns, quiet({ outgoing: message('again', 'c') }));
  expect(ids(adopted)).toEqual(['a:done', 'b:done', 'again:working']);
  expect(ids(withStored(adopted, turns, quiet()))).toEqual(['a:done', 'b:done', 'c:done']);
  const failures = [{ ...message('again', 'c'), error: new Error('no') }];
  const failed = withStored(adopted, turns, quiet({ composer: { draft: { text: '' }, failures } }));
  expect(ids(failed)).toEqual(['a:done', 'b:done', 'c:done', 'again:failed']);
  expect(failed.at(-1)!.replace).toBe('c');
});

test('a question that comes back with its chat still has its files', () => {
  const files = [{ id: 'f', name: 'oven.pdf', record: 'r1' }];
  const failures = [{ ...message('lost'), files, error: new Error('no') }];
  expect(withStored([], [], quiet({ composer: { draft: { text: '' }, failures } }))).toMatchObject([{ id: 'lost', state: 'failed', files }]);
  expect(withStored([], [], quiet({ outgoing: { ...message('going'), files } }))).toMatchObject([{ id: 'going', state: 'working', files }]);
  expect(withStored([], [], quiet({ outgoing: message('plain') }))[0]).not.toHaveProperty('files');
});

test('the large chat is the small window: same draft, same conversation, and an answer stays with its chat', async () => {
  const [{ createRoot }, query, router, { CaptureBubble }, { QuestionBox }, { I18nProvider }, { TooltipProvider }, bubble] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/capture-bubble'), import('../src/ui/routes/home/question-box'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'),
  ]);
  const proto = (page as unknown as { HTMLElement: { prototype: Record<string, unknown> } }).HTMLElement.prototype;
  const before = { rect: proto.getBoundingClientRect, focus: proto.focus };
  proto.getBoundingClientRect = () => ({ top: 100, bottom: 150, left: 0, right: 0, width: 0, height: 50 });
  proto.focus = () => {};
  Object.assign(page, { innerHeight: 900, innerWidth: 1440 });
  chats[OLD] = chatOf(OLD, [turn('t1', 'Who leads the lantern workshop?')], { provider: 'ollama', model: 'small', scope: { kind: 'collections', ids: ['plans'] } });
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['collections'], [{ id: 'plans', name: 'Plans', kind: 'dataset', fields: [{ key: 'title', label: 'Title', type: 'text' }], createdAt: 1, updatedAt: 1, count: 3 }]);
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: () => <><QuestionBox /><CaptureBubble /></> }), history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  const press = (target: { dispatchEvent(event: unknown): unknown } | null | undefined) => target!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
  const button = (label: string) => element.querySelector(`button[aria-label="${label}"]`);
  const row = (title: string) => element.querySelector(`.chat-large-side button[title="${title}"]`);
  const field = () => element.querySelector('textarea') as unknown as { value: string } | null;
  const words = () => element.querySelector('.chat-log')?.textContent ?? '';
  const ask = async (text: string) => { bubble.setBubbleDraft(text); await rest(); element.querySelector('form')!.dispatchEvent(new page.Event('submit', { bubbles: true, cancelable: true })); };
  try {
    await eventually(() => Boolean(element.querySelector('[aria-haspopup="dialog"]')));
    bubble.setBubbleDraft('Half a question');
    await rest();
    press(element.querySelector('[aria-haspopup="dialog"]'));
    await eventually(() => Boolean(element.querySelector('.chat-large[aria-modal="true"]')));
    expect(element.querySelector('.chat-window')).toBeNull();
    const input = field();
    expect(bubble.bubbleDraft()).toBe('Half a question');
    // Small and large again without a new field, so the cursor and a letter being composed survive.
    press(button('Make small'));
    await eventually(() => Boolean(element.querySelector('.chat-window')));
    expect(field()).toBe(input);
    press(button('Enlarge'));
    await eventually(() => Boolean(element.querySelector('.chat-large')));
    expect(field()).toBe(input);
    // A question pressed on Home goes behind the words that wait there.
    bubble.openBubble('What is due?');
    expect(bubble.bubbleDraft()).toBe('Half a question\nWhat is due?');

    // Another chat is opened while this question is still being sorted: it still gets a chat of its own, and the model of Ask.
    let release!: () => void;
    hold = new Promise((resolve) => { release = resolve; });
    await ask('What is left?');
    await eventually(() => words().includes('What is left?') && Boolean(row('Who leads the lantern workshop?')));
    press(row('Who leads the lantern workshop?'));
    await eventually(() => words().includes('Answer to Who leads the lantern workshop?'));
    release();
    hold = undefined;
    await eventually(() => sent.length === 1);
    // Word for word what the small window sends: nothing says that the chat is large.
    expect(sent[0]).toMatchObject({ chat: A });
    expect(sent[0]!.body).toEqual({ question: 'What is left?', typed: false, thinking: 'standard', provider: 'anthropic', model: 'fixture-large', chosen: expect.anything(), locale: 'en', opening: true, run: expect.any(String), observed: { scope: { kind: 'all' }, studio: [], latest: null } });
    expect(words()).not.toContain('What is left?');
    // What the earlier chat is limited to is in sight.
    expect(element.querySelector('.chat-limits')!.textContent).toContain('Answers use only the records in Plans.');

    // The earlier chat goes on with its own model, whatever Ask is set to. Its question goes to Lumen at once, which decides when it is its turn.
    await ask('And who helps?');
    await eventually(() => sent.length === 2);
    chats[A] = chatOf(A, [turn('t2', 'What is left?', 5)], { provider: 'anthropic', model: 'fixture-large' });
    sent[0]!.emit({ type: 'done', detail: chats[A] });
    expect(sent[1]).toMatchObject({ chat: OLD, body: { question: 'And who helps?', provider: 'ollama', model: 'small', observed: { scope: { kind: 'collections', ids: ['plans'] } } } });
    expect(words()).not.toContain('What is left?');
    chats[OLD] = { ...chats[OLD]!, turns: [...chats[OLD]!.turns, turn('t3', 'And who helps?', 6)] };
    sent[1]!.emit({ type: 'done', detail: chats[OLD] });
    await eventually(() => words().includes('Answer to And who helps?'));
    expect(element.querySelectorAll('.chat-turn').length).toBe(2);

    // Its records were changed elsewhere: shown first, nothing sent.
    chats[OLD] = { ...chats[OLD]!, thread: { ...chats[OLD]!.thread, scope: { kind: 'all' } } };
    await ask('Anything else?');
    await eventually(() => words().includes('changed elsewhere'));
    expect(sent.length).toBe(2);

    // The question that never went out is not lost with the next chat, and neither is a note that could not be saved.
    bubble.setBubbleDraft('');
    press(row('What is left?'));
    await eventually(() => words().includes('Answer to What is left?'));
    expect(bubble.bubbleDraft()).toBe('Anything else?');
    bubble.setBubbleDraft('');
    hold = new Promise((resolve) => { release = resolve; });
    capture = () => Response.json({ error: 'offline' }, { status: 503 });
    await ask('Buy lantern paper');
    await rest();
    press(row('Who leads the lantern workshop?'));
    await eventually(() => words().includes('Answer to And who helps?'));
    release();
    hold = undefined;
    await eventually(() => bubble.bubbleDraft() === 'Buy lantern paper');

    press(button('Close'));
    await eventually(() => !element.querySelector('.chat-large'));
    expect(element.querySelector('.chat-window')).toBeNull();
  } finally {
    app.unmount();
    await rest();
    await clearWindow(A);
    await clearWindow(OLD);
    client.clear();
    sent = [];
    capture = () => Response.json({ kind: 'ask' });
    Object.assign(proto, { getBoundingClientRect: before.rect, focus: before.focus });
  }
}, 60_000);
