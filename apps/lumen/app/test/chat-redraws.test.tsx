import { expect, test } from 'bun:test';
import type { ChatDetail, ChatStreamEvent, ChatTurn } from '../src/chat/types';
import type { apiStream } from '../src/ui/api';
import { browserPage, eventually, rest } from './browser-page';

const page = browserPage();

test('while a reply is written in a chat of 300 messages, none of them is read or drawn again', async () => {
  // The page is loaded only now, so it finds the browser above.
  const [{ createRoot }, query, router, { ChatThreadView }, { chatSession }, { I18nProvider }, { TooltipProvider }, { chatQuery }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/chat-thread'),
    import('../src/ui/components/conversation-session'), import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/chat-api'),
  ]);
  let reads = 0;
  const turns = Array.from({ length: 300 }, (_, index): ChatTurn => new Proxy({
    id: `turn-${index}`, question: `Question ${index}`, answer: `Answer **${index}** [1].`, provider: 'fixture', model: 'small', createdAt: 1_000 + index,
    sources: [{ id: `r${index}`, collectionId: 'default-notes', title: `Note ${index}`, linked: false }],
  }, { get: (value, key) => { reads++; return Reflect.get(value, key); } }));
  const detail: ChatDetail = {
    studio: [], usage: { requests: 0 } as ChatDetail['usage'], turns,
    thread: { id: 'long', title: 'A long chat', pinned: false, scope: { kind: 'all' }, provider: 'fixture', model: 'small', createdAt: 1, updatedAt: 1 },
  };
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(['collections'], []);
  client.setQueryData(['meta'], { providers: [] });
  const root = router.createRootRoute({ component: () => <ChatThreadView detail={detail} onRemoved={() => {}} /> });
  const routes = router.createRouter({ routeTree: root, history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(
    <I18nProvider><query.QueryClientProvider client={client}><TooltipProvider>
      <router.RouterProvider router={routes as never} />
    </TooltipProvider></query.QueryClientProvider></I18nProvider>,
  );
  const drawn = () => element.querySelectorAll('[data-chat-turn]').length;
  try {
    await eventually(() => drawn() === 300);
    let quiet = -1;
    await eventually(() => { const same = quiet === reads; quiet = reads; return same; });

    let emit!: (event: ChatStreamEvent) => void;
    let end!: () => void;
    const stream = ((_, options) => new Promise<void>((resolve) => { emit = options.onEvent as never; end = resolve; })) as typeof apiStream;
    const session = chatSession('long');
    const sending = session.send(client, {
      question: 'And now?', provider: 'fixture', model: 'small', thinking: 'standard', locale: 'en', from: { kind: 'draft' },
      observed: { scope: { kind: 'all' }, studio: [], latest: { id: 'turn-299', createdAt: 1_299 } },
    }, { stream, pause: async () => {} });
    await eventually(() => element.querySelectorAll('.chat-turn-pending').length === 1);
    await eventually(() => { const same = quiet === reads; quiet = reads; return same; });

    reads = 0;
    let pieces = 0;
    session.watchReply(() => { pieces++; });
    for (let word = 0; word < 400; word++) {
      emit({ type: 'delta', text: `word${word} ` });
      if (word % 40 === 39) await rest(80);
    }
    await eventually(() => element.querySelector('.chat-turn-pending')!.textContent.includes('word399'));
    expect(reads).toBe(0);
    expect(pieces).toBeGreaterThan(1);
    expect(pieces).toBeLessThan(100);

    // Typing the next question leaves the messages alone too, apart from the last one.
    reads = 0;
    session.compose((state) => ({ ...state, draft: { text: 'Next question' } }));
    await rest(80);
    expect(reads).toBeLessThan(10);

    client.setQueryData(chatQuery('long').queryKey, detail);
    session.stop();
    end();
    await sending;
  } finally {
    app.unmount();
    await rest();
    client.clear();
    // What it holds would otherwise wait for a later test in the same process.
    chatSession('long').drop();
  }
}, 60_000);
