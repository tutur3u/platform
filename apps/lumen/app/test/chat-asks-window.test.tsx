// An answer to a card from the small window that comes too late, or fails. Everything is invented.
import { beforeEach, expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import type { AskPick } from '../src/chat-asks/types';
import type { ChatDetail } from '../src/chat/types';
import { browserPage, eventually, rest } from './browser-page';

const thread = { id: '7f0c6f0e-0000-4000-8000-000000000001', title: 'Roof', pinned: false, scope: { kind: 'all' as const }, provider: null, model: null, createdAt: 1, updatedAt: 1 };
const detail = { studio: [], usage: { requests: 0 }, thread, turns: [] } as unknown as ChatDetail;
const meta = { providers: [{ id: 'anthropic', label: 'Anthropic', defaultModel: 'fixture-large', ready: true, local: false, canAnswer: true, checking: false }] };
const settings = { values: { 'default.ask.provider': 'anthropic', 'default.ask.model': 'fixture-large' } };
/** What the window sent, and how the chat answers it. */
let sent: { question: string; replace?: string; answers?: AskPick[] }[] = [];
let refusal = ['chat_ask_closed', 409] as const as readonly [string, number];
const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path === '/api/meta') return Response.json(meta);
  if (path === '/api/settings') return Response.json(settings);
  if (path === '/api/chat' && init?.method === 'POST') return Response.json(thread);
  if (path === `/api/chat/${thread.id}`) return Response.json(detail);
  if (path === `/api/chat/${thread.id}/send`) { sent.push(JSON.parse(String(init!.body))); return Response.json({ error: refusal[0] }, { status: refusal[1] }); }
  return Response.json({ error: 'not_found' }, { status: 404 });
});

/** The window without its frame. */
async function open() {
  const [{ createRoot }, query, router, { I18nProvider }, { useWindowChat }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/i18n'),
    import('../src/ui/window-chat'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(['collections'], []);
  client.setQueryData(['meta'], meta);
  client.setQueryData(['settings'], settings);
  let chat!: ReturnType<typeof useWindowChat>;
  const Window = (): ReactNode => { chat = useWindowChat({ state: 'ready', provider: meta.providers[0], model: 'fixture-large' } as never); return <p>window</p>; };
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: Window }), history: router.createMemoryHistory() });
  const app = createRoot(page.document.getElementById('root') as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  await eventually(() => chat !== undefined);
  return { chat: () => chat, close: async () => { app.unmount(); client.clear(); await rest(100); } };
}
beforeEach(() => { sent = []; });

test('the words wait in the box of the window, hold back an update, and nothing offers to try again', async () => {
  const [windows, { addToDraft, bubbleDraft, bubbleForChat, setBubbleDraft }, { unsentMessage }] = await Promise.all([import('../src/ui/window-chat'), import('../src/ui/bubble'), import('../src/ui/lib/unsent')]);
  const { chat, close } = await open();
  try {
    const words = 'Five hundred, but only until the roof is paid for';
    chat().answer(`> What budget?\n\n${words}\n\n> From when?\n> - You decide`, [{ text: words }, {}]);
    await eventually(() => sent.length === 1 && bubbleDraft() !== '');
    // Only what the person wrote, without a word of the card.
    expect(bubbleDraft()).toBe(words);
    expect(unsentMessage()).toMatchObject({ at: 'bubble' });
    // They were an answer in the chat and stay a message for it, until the box is empty.
    expect(bubbleForChat()).toBe(true);
    setBubbleDraft(`${words}, really`);
    expect(bubbleForChat()).toBe(true);
    setBubbleDraft('');
    addToDraft('Water the moss');
    expect(bubbleForChat()).toBe(false);
    await rest();
    expect(windows.unsavedNote()).toBe(false);
    expect(chat().items.map(({ state }) => state)).toEqual([]);
  } finally {
    setBubbleDraft('');
    await close();
  }
});

test('a stored answer that is asked again and fails stays that answer, however often it is tried', async () => {
  const [{ showChat, newWindowChat }, { chatSession }] = await Promise.all([import('../src/ui/window-chat'), import('../src/ui/components/conversation-session')]);
  refusal = ['provider_error', 502];
  const words = 'Mai Tran works at Harbour Clinic.', question = `> What should I know?\n\n${words}`, answers: AskPick[] = [{ text: words }];
  const turn = { provider: 'anthropic', model: 'fixture-large', sources: [], createdAt: 1 };
  detail.turns = [{ ...turn, id: 't1', question: 'Help me', answer: '**What should I know?**', activity: { mode: 'standard', steps: [], ask: { questions: [{ kind: 'text', question: 'What should I know?' }], tail: 24 } } },
    { ...turn, id: 't2', question, answer: 'Fine.', activity: { mode: 'standard', steps: [], answers } }];
  const { chat, close } = await open();
  const failed = () => chat().items.find(({ state }) => state === 'failed');
  try {
    showChat(thread.id);
    await eventually(() => chat().items.some(({ turnId }) => turnId === 't2'));
    chat().retry(chat().items.find(({ turnId }) => turnId === 't2')!);
    for (const times of [2, 3]) {
      await eventually(() => sent.length === times - 1 && Boolean(failed()));
      expect(failed()).toMatchObject({ text: question, replace: 't2', answers });
      if (times < 3) chat().retry(failed()!);
    }
    // Never a new message, whose words would be the person's own.
    expect(sent).toMatchObject([1, 2].map(() => ({ question, replace: 't2', answers })));
    // What is left of it when its chat goes away is only what the person wrote.
    expect(chatSession(thread.id).words()).toBe(words);
  } finally {
    newWindowChat();
    chatSession(thread.id).drop();
    detail.turns = [];
    await close();
  }
});
