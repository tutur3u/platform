import { expect, test } from 'bun:test';
import type { ChatDetail, ChatStreamEvent, ChatTurn } from '../src/chat/types';
import { browserPage, clearWindow, eventually, rest } from './browser-page';

const thread = { id: '7f0c6f0e-0000-4000-8000-000000000011', title: '', pinned: false, scope: { kind: 'all' as const }, provider: null, model: null, createdAt: 1, updatedAt: 1 };
const detail: ChatDetail = { studio: [], usage: { requests: 0 } as ChatDetail['usage'], thread, turns: [] };
let emit: ((event: ChatStreamEvent) => void) | undefined;
const meta = { providers: [{ id: 'anthropic', label: 'Anthropic', defaultModel: 'fixture-large', ready: true, local: false, canAnswer: true, checking: false }] };
const settings = { values: { 'default.ask.provider': 'anthropic', 'default.ask.model': 'fixture-large' } };

const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path === '/api/meta') return Response.json(meta);
  if (path === '/api/settings') return Response.json(settings);
  if (path === '/api/mind/capture') return Response.json({ kind: 'ask' });
  if (path === '/api/chat' && init?.method === 'POST') return Response.json(thread);
  if (path === `/api/chat/${thread.id}`) return Response.json(detail);
  if (path === `/api/chat/${thread.id}/send`) return new Response(new ReadableStream({
    start(controller) {
      emit = (event) => {
        controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'));
        if (event.type === 'done') controller.close();
      };
    },
  }));
  return Response.json({ error: 'not_found' }, { status: 404 });
});

test('the round button stands back while the question box of Home is in view, and only then', async () => {
  let scroll: ((inView: boolean) => Promise<void>) | undefined;
  let watching = 0;
  const focused: string[] = [];
  const proto = (page as unknown as { HTMLElement: { prototype: Record<string, unknown> } }).HTMLElement.prototype;
  const before = { focus: proto.focus, rect: proto.getBoundingClientRect };
  proto.focus = function (this: Element) { focused.push(this.getAttribute('aria-label') ?? this.textContent ?? ''); };
  proto.getBoundingClientRect = () => ({ top: 100, bottom: 150, left: 0, right: 0, width: 0, height: 50 });
  Object.assign(page, { innerHeight: 900 });
  Object.assign(globalThis, { IntersectionObserver: class {
    constructor(tell: (entries: { isIntersecting: boolean }[]) => void) { scroll = async (inView) => { tell([{ isIntersecting: inView }]); await rest(); }; }
    observe() { watching++; }
    disconnect() { watching--; }
  } });
  const [{ createRoot }, { useSyncExternalStore }, query, router, { CaptureBubble }, { QuestionBox }, { I18nProvider }, { TooltipProvider }, bubble] = await Promise.all([
    import('react-dom/client'), import('react'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/capture-bubble'),
    import('../src/ui/routes/home/question-box'), import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'),
  ]);
  let home = true;
  let changed = () => {};
  const go = async (toHome: boolean) => { home = toHome; changed(); await rest(); };
  const Shell = () => <>{useSyncExternalStore((notify) => { changed = notify; return () => {}; }, () => home) && <QuestionBox />}<CaptureBubble /></>;
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(['collections'], []);
  client.setQueryData(['meta'], meta);
  client.setQueryData(['settings'], settings);
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: Shell }), history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const start = () => {
    const root = createRoot(element as unknown as Element);
    root.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
    return root;
  };
  let app = start();
  const round = () => element.querySelector('button[aria-expanded="false"].fixed');
  const shown = () => { expect(round()).not.toBeNull(); return !round()!.className.split(' ').includes('invisible'); };
  const send = (target: { dispatchEvent(event: unknown): unknown } | null, name: string) => target!.dispatchEvent(new page.Event(name, { bubbles: true, cancelable: true }));
  const minimize = async () => { send(element.querySelector('button[aria-label="Minimize"]'), 'click'); await rest(); };
  try {
    // Every test file in one run shares the window. Another one may have left it open, with something said in it.
    bubble.openSmall('');
    await eventually(() => Boolean(element.querySelector('.chat-window')));
    element.querySelector('button[aria-label="New chat"]')?.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
    bubble.closeBubble();
    await rest();
    app.unmount();
    await rest();
    app = start();

    await eventually(() => Boolean(round()));
    // Hidden from the start, not shown for a moment first.
    expect(shown()).toBe(false);
    await scroll!(false);
    expect(shown()).toBe(true);
    await scroll!(true);
    expect(shown()).toBe(false);

    // Closing the small window leads to the box, which stands for the button.
    bubble.openSmall();
    await eventually(() => Boolean(element.querySelector('.chat-window')));
    focused.length = 0;
    await minimize();
    expect(shown()).toBe(false);
    expect(focused).toEqual(['Ask a question, or type something to save']);

    // Somebody who stands on the button keeps it.
    await scroll!(false);
    send(round(), 'focusin');
    await scroll!(true);
    expect(shown()).toBe(true);
    send(round(), 'focusout');
    await rest();
    expect(shown()).toBe(false);

    // Words that wait are in the box itself.
    bubble.setBubbleDraft('Buy tea');
    await rest();
    expect(shown()).toBe(false);
    expect(element.querySelector('[aria-haspopup="dialog"]')!.textContent).toContain('Buy tea');
    bubble.setBubbleDraft(' ');
    await rest();
    expect(shown()).toBe(false);

    // Another page has no such box.
    await go(false);
    expect(shown()).toBe(true);
    expect(watching).toBe(0);
    await go(true);
    expect(shown()).toBe(false);

    bubble.openSmall('What is due this week?');
    await eventually(() => Boolean(element.querySelector('form')));
    send(element.querySelector('form'), 'submit');
    await eventually(() => Boolean(emit));
    focused.length = 0;
    await minimize();
    expect(shown()).toBe(true);
    expect(focused).toEqual([round()!.getAttribute('aria-label')!]);
    send(round(), 'focusout');
    const turn: ChatTurn = { id: '7f0c6f0e-0000-4000-8000-000000000012', question: 'What is due this week?', answer: 'The garden plan.', provider: 'anthropic', model: 'fixture-large', sources: [], createdAt: 2 };
    detail.turns = [turn];
    emit!({ type: 'done', detail });
    await eventually(() => Boolean(round()?.querySelector('.bg-info')));
    expect(shown()).toBe(true);
    // Read. The box leads back to the same chat.
    bubble.openSmall();
    await eventually(() => Boolean(element.querySelector('.chat-window')));
    await minimize();
    send(round(), 'focusout');
    await rest();
    expect(round()!.querySelector('.bg-info')).toBeNull();
    expect(shown()).toBe(false);
  } finally {
    app.unmount();
    await rest();
    await clearWindow(thread.id);
    client.clear();
    proto.focus = before.focus;
    proto.getBoundingClientRect = before.rect;
  }
}, 60_000);
