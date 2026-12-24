import { afterAll, beforeAll, expect, test } from 'bun:test';
import type { ChatDetail, ChatStreamEvent, ChatTurn } from '../src/chat/types';
import { browserPage, clearWindow, eventually, rest } from './browser-page';

const thread = { id: '7f0c6f0e-0000-4000-8000-000000000001', title: '', pinned: false, scope: { kind: 'all' as const }, provider: null, model: null, createdAt: 1, updatedAt: 1 };
const detail: ChatDetail = { studio: [], usage: { requests: 0 } as ChatDetail['usage'], thread, turns: [] };
let emit!: (event: ChatStreamEvent) => void;
let sent: { question: string; provider: string; model: string }[] = [];

const meta = { providers: [{ id: 'anthropic', label: 'Anthropic', defaultModel: 'fixture-large', ready: true, local: false, canAnswer: true, checking: false }] };
const settings = { values: { 'default.ask.provider': 'anthropic', 'default.ask.model': 'fixture-large' } };

const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path === '/api/meta') return Response.json(meta);
  if (path === '/api/settings') return Response.json(settings);
  if (path === '/api/mind/capture') return Response.json(JSON.parse(String(init!.body)).as ? { kind: 'note' } : { kind: 'ask' });
  if (path === '/api/chat' && init?.method === 'POST') return Response.json(thread);
  if (path === `/api/chat/${thread.id}`) return Response.json(detail);
  if (path === `/api/chat/${thread.id}/send`) {
    sent.push(JSON.parse(String(init!.body)));
    const encoder = new TextEncoder();
    return new Response(new ReadableStream({
      start(controller) {
        init!.signal!.addEventListener('abort', () => controller.error(new DOMException('Stopped', 'AbortError')));
        emit = (event) => {
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
          if (event.type === 'done') controller.close();
        };
      },
    }));
  }
  return Response.json({ error: 'not_found' }, { status: 404 });
});

// Every browser has this, and the page without one does not.
beforeAll(() => { Object.defineProperty(globalThis, 'CSS', { value: { escape: (text: string) => text }, configurable: true }); });
afterAll(() => { Reflect.deleteProperty(globalThis, 'CSS'); });

test('the small window shows words as they arrive, who writes them, and keeps a stopped question', async () => {
  const [{ createRoot }, query, router, { CaptureBubble }, { I18nProvider }, { TooltipProvider }, bubble] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/capture-bubble'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'),
  ]);
  const { forgetErasedItems } = await import('../src/ui/window-chat');
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(['collections'], []);
  client.setQueryData(['meta'], meta);
  client.setQueryData(['settings'], settings);
  const root = router.createRootRoute({ component: CaptureBubble });
  const routes = router.createRouter({ routeTree: root, history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(
    <I18nProvider><query.QueryClientProvider client={client}><TooltipProvider>
      <router.RouterProvider router={routes as never} />
    </TooltipProvider></query.QueryClientProvider></I18nProvider>,
  );
  const text = () => element.textContent ?? '';
  const button = (label: string) => element.querySelector(`button[aria-label="${label}"]`);
  const press = (target: { dispatchEvent: (event: Event) => boolean } | null) => target!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
  const ask = async (question: string) => {
    bubble.setBubbleDraft(question);
    await rest();
    element.querySelector('form')!.dispatchEvent(new page.Event('submit', { bubbles: true, cancelable: true }));
  };
  try {
    bubble.openBubble();
    await eventually(() => Boolean(element.querySelector('.chat-window')));
    // Where questions go is visible before the first one is sent.
    expect(button('Model: Fixture Large, Cloud. Change')).not.toBeNull();

    await ask('What is due this week?');
    await eventually(() => sent.length === 1);
    expect(sent[0]).toMatchObject({ question: 'What is due this week?', provider: 'anthropic', model: 'fixture-large' });
    await eventually(() => element.querySelectorAll('.chat-turn-pending').length === 1);
    const status = () => [...element.querySelectorAll('.chat-status')].map((line) => line.textContent);
    expect(status()).toEqual(['Sent']);
    emit({ type: 'step', step: { kind: 'context', elapsedMs: 40, count: 6, of: 397 } });
    emit({ type: 'thinking', text: 'Tasks have <b>due dates</b>.', kind: 'full' });
    // One line for what happens now, and below it what was searched for with what it found. Every step is a press away.
    await eventually(() => element.querySelector('.search-rows')?.textContent === 'Your question6 records' && element.querySelector('.step-now summary')!.textContent!.startsWith('Thinking'));
    expect(text()).not.toContain('Searched 397 records');
    // Folded away, and never mixed into the answer.
    expect(text()).not.toContain('Tasks have');
    emit({ type: 'delta', text: 'The garden plan ' });
    await eventually(() => text().includes('The garden plan'));
    // The steps are one line now, at the place where the finished answer has its own.
    expect(element.querySelector('.chat-turn-pending .chat-doing')!.textContent).toStartWith('Writing the answer · ');
    expect(element.querySelector('.chat-turn-pending :is(.step-rows, .search-rows)')).toBeNull();
    await eventually(() => status().join() === 'Read');
    // The reply is still open here: no `done` was sent.
    expect(text()).not.toContain('is due on Friday');
    emit({ type: 'delta', text: 'is due on Friday.' });
    await eventually(() => text().includes('is due on Friday.'));
    expect(button('Stop')).toBeTruthy();

    const turn: ChatTurn = { id: '7f0c6f0e-0000-4000-8000-000000000002', question: 'What is due this week?', answer: 'The garden plan is due on Friday.',
      provider: 'anthropic', model: 'fixture-large', sources: [], createdAt: 2,
      activity: { mode: 'standard', steps: [{ kind: 'context', elapsedMs: 1, count: 25 }, { kind: 'facts', elapsedMs: 1, count: 4 }, { kind: 'answer', elapsedMs: 2 }] },
      leftOut: { organizations: [{ id: 'o1', collectionId: 'mind-organizations', title: 'Fernlight Studio' }], records: [{ id: 'r1', collectionId: 'c1', title: 'Museum exhibition' }, { id: 'r2', collectionId: 'c1', title: '' }] } };
    detail.turns = [turn];
    emit({ type: 'done', detail });
    await eventually(() => element.querySelectorAll(`[data-chat-turn="${turn.id}"]`).length === 1 && !element.querySelector('.chat-turn-pending'));
    expect(element.querySelector(`[data-chat-turn="${turn.id}"] .chat-name`)!.textContent).toBe('Fixture Large');
    expect(element.querySelector(`[data-chat-turn="${turn.id}"] .chat-doing`)!.textContent).toBe('Read 25 records');
    // The answered question does not go back to Sent.
    expect(status()).toEqual(['Read']);
    // Lumen says what was not used without anything being opened, and the window ends an answer in the same row as the page.
    const foot = element.querySelector(`[data-chat-turn="${turn.id}"] .chat-foot`)!;
    expect([...foot.querySelectorAll('button')].map((each) => each.getAttribute('aria-label') ?? each.textContent)).toEqual([
      'Left out: records about Fernlight Studio · some facts of 4 records', 'What was used', 'Copy answer', 'Reply', 'More for this answer']);

    // A reply goes straight to the chat, with the quote above it, as on the Chat page.
    press([...foot.querySelectorAll('button')].find((each) => each.textContent === 'Reply')!);
    const quoted = () => element.querySelector('.chat-window-write .chat-context')?.textContent;
    await eventually(() => quoted() === 'Replying toThe garden plan is due on Friday.');
    press(button('Cancel reply'));
    await eventually(() => !quoted());
    // Deleting something for good takes the quoted words along, wherever they came from.
    press([...foot.querySelectorAll('button')].find((each) => each.textContent === 'Reply')!);
    await eventually(() => Boolean(quoted()));
    forgetErasedItems({ stamp: '', records: ['gone'], chats: [] });
    await eventually(() => !quoted());
    press(button('Reply to your message'));
    await eventually(() => quoted() === 'Replying toWhat is due this week?');
    // Once in the conversation. The line for screen readers repeats it.
    expect([...element.querySelectorAll('[data-chat-turn]')].filter((turn) => turn.textContent!.includes('The garden plan')).length).toBe(1);

    await ask('And next week?');
    await eventually(() => sent.length === 2);
    expect(sent[1]!.question).toBe('> What is due this week?\n\nAnd next week?');
    expect(quoted()).toBeUndefined();
    await eventually(() => status().join() === 'Sent');
    // Its quote leads back to the message, while it waits and after it was stopped.
    const found: string[] = [];
    Object.assign(element.querySelector(`[data-chat-turn="${turn.id}"] .chat-bubble-mine`)!, { scrollIntoView: () => found.push('mine') });
    press(element.querySelector('.chat-turn-pending button.chat-quote'));
    expect(found).toEqual(['mine']);
    emit({ type: 'delta', text: 'Nothing is' });
    await eventually(() => text().includes('Nothing is'));
    press(button('Stop'));
    await eventually(() => Boolean(element.querySelector('[data-chat-failed]')));
    // The question, the words so far and a way on all stay.
    expect(text()).toContain('And next week?');
    expect(text()).toContain('Nothing is');
    expect(text()).toContain('Try again');
    press(element.querySelector('[data-chat-failed] button.chat-quote'));
    expect(found).toEqual(['mine', 'mine']);
    // The answered one was read, the stopped one never says so.
    expect(element.querySelector('[data-chat-failed] .chat-status')).toBeNull();
    // Stop goes once the server has been asked whether the question was stored.
    await eventually(() => !button('Stop'));
  } finally {
    app.unmount();
    await rest();
    await clearWindow(thread.id);
    client.clear();
  }
}, 60_000);
