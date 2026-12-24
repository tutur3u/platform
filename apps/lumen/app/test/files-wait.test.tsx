import { expect, test } from 'bun:test';
import type { ChatDetail } from '../src/chat/types';
import type { Goes } from '../src/chat-files/types';
import { browserPage, clearWindow, eventually, rest } from './browser-page';

const id = '7f0c6f0e-0000-4000-8000-0000000000d1';
const thread = { id, title: '', pinned: false, scope: { kind: 'all' as const }, provider: null, model: null, createdAt: 1, updatedAt: 1 };
const detail: ChatDetail = { studio: [], usage: { requests: 0 } as ChatDetail['usage'], thread, turns: [] };
const meta = { providers: [{ id: 'anthropic', label: 'Anthropic', defaultModel: 'fixture-large', ready: true, local: false, canAnswer: true, checking: false }] };
const settings = { values: { 'default.ask.provider': 'anthropic', 'default.ask.model': 'fixture-large' } };
const goes: Goes = { receivers: [{ label: 'Anthropic', place: 'cloud', uses: ['answer'] }, { label: 'Google Gemini', place: 'cloud', uses: ['search'] }], files: [{ picture: false, part: 'text' }], reads: false };
const sent: { question: string; page?: unknown }[] = [];
let saved = 0, answers = false;

const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path === '/api/meta') return Response.json(meta);
  if (path === '/api/settings') return Response.json(settings);
  if (path.startsWith('/api/chat-files/goes?')) return answers ? Response.json(goes) : Response.json({ error: 'internal_error' }, { status: 500 });
  if (path === '/api/chat-files') { saved++; return Response.json({ existed: false, cut: false, original: { id: 'raw', record: 'record-1', title: 'offer', name: 'offer.txt', collectionId: 'mind-library', bytes: 5, mime: 'text/plain', text: true, kind: 'text' } }); }
  if (path === '/api/chat' && init?.method === 'POST') return Response.json(thread);
  if (path === `/api/chat/${id}`) return Response.json(detail);
  if (path === `/api/chat/${id}/send`) {
    sent.push(JSON.parse(String(init!.body)));
    // It ends with the question, so the next test finds nothing in front of it.
    return new Response(new ReadableStream({ start(controller) { init!.signal!.addEventListener('abort', () => controller.error(new DOMException('Stopped', 'AbortError'))); } }));
  }
  return Response.json({ error: 'not_found' }, { status: 404 });
});

test('Send waits while a dropped file is read, and until the row can say who gets it', async () => {
  const [{ createRoot }, query, router, { CaptureBubble }, { I18nProvider }, { TooltipProvider }, bubble] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/capture-bubble'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['collections'], []);
  client.setQueryData(['meta'], meta);
  client.setQueryData(['settings'], settings);
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: CaptureBubble }), history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  const button = () => element.querySelector('button.chat-submit') as unknown as HTMLButtonElement;
  const row = () => element.querySelector('.chat-files-note')?.textContent ?? '';
  const send = async () => { element.querySelector('form')!.dispatchEvent(new page.Event('submit', { bubbles: true, cancelable: true })); await rest(80); };
  try {
    bubble.openBubble();
    await eventually(() => Boolean(element.querySelector('.chat-window')));
    bubble.setBubbleDraft('What does the offer say?');
    await eventually(() => !button().disabled);

    let read!: () => void;
    const slow = new File(['Words'], 'offer.txt');
    const bytes = new TextEncoder().encode('Words').buffer;
    const held = new Promise<ArrayBuffer>((resolve) => { read = () => resolve(bytes as ArrayBuffer); });
    slow.arrayBuffer = () => held;
    const drop = Object.assign(new page.Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: { types: ['Files'], files: [slow], items: [{ kind: 'file', type: 'text/plain', getAsFile: () => slow }] } });
    element.querySelector('.chat-window')!.dispatchEvent(drop as never);
    await eventually(() => row() === 'Send works once all files are read.');
    expect(button().disabled).toBe(true);
    await send();
    expect(sent).toEqual([]);
    expect(bubble.bubbleDraft()).toBe('What does the offer say?');

    // It is read, but nobody can say yet who would get it.
    read();
    await eventually(() => row().startsWith('Lumen cannot tell who would get these files'));
    expect(button().disabled).toBe(true);
    await send();
    expect([sent, saved]).toEqual([[], 0]);

    answers = true;
    await client.invalidateQueries({ queryKey: ['settings', 'files-go'] });
    await eventually(() => row().startsWith('The text in them goes to Anthropic (answer) and Google Gemini (search), with anything added to it in Library.'));
    expect(button().disabled).toBe(false);
    await send();
    await eventually(() => sent.length === 1);
    expect(saved).toBe(1);
    expect(sent[0]).toMatchObject({ question: 'What does the offer say?', page: { kind: 'files', ids: ['record-1'] } });
    expect(bubble.bubbleFiles()).toEqual([]);
  } finally {
    app.unmount();
    client.clear();
    bubble.setBubbleFiles([]);
    await clearWindow(id);
    // React finishes on its own time, and needs the window for that.
    await rest(100);
  }
}, 30_000);
