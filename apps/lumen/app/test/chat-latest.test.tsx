// The button that leads to the end of a chat, next to a card that waits for an answer. Everything is invented.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import { asking, checkAsk } from '../src/chat-asks/check';
import type { ChatDetail, ChatTurn } from '../src/chat/types';
import { browserPage, eventually, rest } from './browser-page';

const thread = { id: '7f0c6f0e-0000-4000-8000-0000000000a7', title: 'Roof', pinned: false, scope: { kind: 'all' as const }, provider: null, model: null, createdAt: 1, updatedAt: 1 };
const detail = { studio: [], usage: { requests: 0 }, thread, turns: [] } as unknown as ChatDetail;
const page = browserPage(async (url) => String(url) === `/api/chat/${thread.id}` ? Response.json(detail) : Response.json({ error: 'not_found' }, { status: 404 }));
// Every browser has these, and the page without one does not.
const ownEvent = globalThis.CustomEvent;
beforeAll(() => {
  Object.defineProperty(globalThis, 'CSS', { value: { escape: (text: string) => text }, configurable: true });
  globalThis.CustomEvent = (page as unknown as { CustomEvent: typeof CustomEvent }).CustomEvent;
});
afterAll(() => { Reflect.deleteProperty(globalThis, 'CSS'); globalThis.CustomEvent = ownEvent; });

const found = checkAsk({ questions: [{ kind: 'single', question: 'Which roof?', options: [{ label: 'The barn' }, { label: 'The shed' }] }] }, []);
if (found.state !== 'card') throw new Error(found.state);
const { answer, ask } = asking('There are two.', found, 'en');
const turn = (id: string, more: Partial<ChatTurn>): ChatTurn => ({ id, question: 'What now?', answer: 'Nothing.', provider: 'anthropic', model: 'fixture-large', sources: [], createdAt: 1, ...more });
const waits = [turn('t1', {}), turn('t2', { answer, activity: { mode: 'standard', steps: [], ask } })];
const answered = [...waits, turn('t3', { question: '> Which roof?\n> - The barn', activity: { mode: 'standard', steps: [], answers: [{ picked: [0] }] } })];

const SEEN = 600, ALL = 4000;
/** A card that is higher than what can be seen of the thread. */
const CARD = { from: 1500, to: 2900 };

async function show(place: 'page' | 'window', turns: ChatTurn[]) {
  const [{ createRoot }, query, router, { ChatThreadView }, { ChatWindowLog }, { chatSession }, windows, { I18nProvider }, { TooltipProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/chat-thread'), import('../src/ui/components/chat-window-log'),
    import('../src/ui/components/conversation-session'), import('../src/ui/window-chat'), import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'),
  ]);
  detail.turns = turns;
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(['collections'], []);
  client.setQueryData(['meta'], { providers: [] });
  const none = () => {};
  const Small = (): ReactNode => <ChatWindowLog chat={windows.useWindowChat({ state: 'none' } as never)} to={{}} large={false} needsModel={false} empty={null} dropping={null}
    onSetup={none} onEdit={none} onReply={none} onDraft={none} onPick={none} />;
  const root = router.createRootRoute({ component: place === 'page' ? () => <ChatThreadView detail={detail} /> : Small });
  const routes = router.createRouter({ routeTree: root, history: router.createMemoryHistory() });
  const element = page.document.body.appendChild(page.document.createElement('div'));
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  if (place === 'window') windows.showChat(thread.id);
  await eventually(() => Boolean(element.querySelector('[data-chat-ask]')));
  await rest(100);
  const view = element.querySelector('[data-chat-viewport]')!, card = element.querySelector('[data-chat-ask]')!;
  let top = 0;
  Object.defineProperties(view, { scrollHeight: { value: ALL }, clientHeight: { value: SEEN }, scrollTop: { get: () => top, set: (to: number) => { top = to; } } });
  Object.assign(view, { getBoundingClientRect: () => ({ top: 0, bottom: SEEN }) });
  Object.assign(card, { getBoundingClientRect: () => ({ top: CARD.from - top, bottom: CARD.to - top }) });
  return {
    state: () => card.getAttribute('data-chat-ask'),
    /** Another card in the same place. */
    add: (name: string, value: string) => {
      const other = view.appendChild(page.document.createElement('section'));
      other.setAttribute(name, value);
      Object.assign(other, { getBoundingClientRect: () => ({ top: CARD.from - top, bottom: CARD.to - top }) });
      return () => other.remove();
    },
    /** Whether the button is there after somebody scrolled to this place. */
    leads: async (to: number) => {
      top = to;
      view.dispatchEvent(new page.Event('scroll'));
      await rest();
      return Boolean(element.querySelector('.chat-latest'));
    },
    close: async () => { if (place === 'window') windows.newWindowChat(); chatSession(thread.id).drop(); app.unmount(); await rest(100); client.clear(); element.remove(); },
  };
}

for (const place of ['page', 'window'] as const) {
  test(`the button to the end never lies over a card that waits for an answer: ${place}`, async () => {
    const { state, leads, close } = await show(place, waits);
    try {
      expect(state()).toBe('open');
      expect(await leads(ALL - SEEN)).toBe(false);
      // The card is still below, so nothing of it is covered.
      expect(await leads(800)).toBe(true);
      // Its first line, its middle and its last button are where the button would lie.
      for (const to of [920, 1000, 1700, CARD.to - SEEN, CARD.to - SEEN + 40]) expect([to, await leads(to)]).toEqual([to, false]);
      // All of it is above.
      expect(await leads(CARD.to - SEEN + 80)).toBe(true);
    } finally { await close(); }
  }, 60_000);

  test(`it stays over a card that was answered: ${place}`, async () => {
    const { state, leads, close } = await show(place, answered);
    try {
      expect(state()).toBe('answered');
      expect(await leads(ALL - SEEN)).toBe(false);
      for (const to of [1700, 1000]) expect([to, await leads(to)]).toEqual([to, true]);
    } finally { await close(); }
  }, 60_000);
}

test('the card about the web counts as long as something on it can be pressed', async () => {
  const { add, leads, close } = await show('page', answered);
  try {
    for (const [value, there] of [['off', false], ['on', false], ['unknown', false], ['model', true]] as const) {
      const remove = add('data-web-offer', value);
      expect([value, await leads(1700)]).toEqual([value, there]);
      remove();
      expect(await leads(1000)).toBe(true);
    }
  } finally { await close(); }
}, 60_000);
