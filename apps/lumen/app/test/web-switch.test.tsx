// The switch for the web beside the model, and the card under an answer that needs it. Everything is invented.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import type { ChatScope } from '../src/chat/types';
import { browserPage, eventually, rest } from './browser-page';

const thread = { id: '7f0c6f0e-0000-4000-8000-0000000000b3', title: 'Boats', pinned: false, scope: { kind: 'all' } as ChatScope, provider: null, model: null, createdAt: 1, updatedAt: 1 };
let on = false, key = false, here = false;
/** Every setting that was saved. */
let saved: Record<string, unknown>[] = [];
const settings = () => ({ values: { 'web.enabled': on, 'web.dailyCredits': 60 } });
const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path === '/api/settings' && init?.method === 'PUT') {
    const { values } = JSON.parse(String(init.body)) as { values: Record<string, unknown> };
    saved.push(values);
    if ('web.enabled' in values) on = values['web.enabled'] === true;
    return Response.json(settings());
  }
  if (path === '/api/settings') return Response.json(settings());
  if (path === '/api/web') return Response.json({ on, here, key, daily: 60, today: { credits: 0, searches: 0, pages: 0 } });
  return Response.json({ error: 'not_found' }, { status: 404 });
});
const ownEvent = globalThis.CustomEvent;
beforeAll(() => { globalThis.CustomEvent = (page as unknown as { CustomEvent: typeof CustomEvent }).CustomEvent; });
afterAll(() => { globalThis.CustomEvent = ownEvent; });
beforeEach(() => { on = key = here = false; saved = []; });

const cloud = { id: 'google', label: 'Google', defaultModel: 'gemini-helium', ready: true, local: false, canAnswer: true, checking: false };
const press = (target: { dispatchEvent: (event: Event) => boolean } | null | undefined) => target!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
const named = (name: string) => [...page.document.querySelectorAll('button')].find((item) => item.textContent === name);

async function show(make: (parts: typeof import('../src/ui/components/web-switch')) => ReactNode, scope: ChatScope = { kind: 'all' }) {
  const [{ createRoot }, query, router, { I18nProvider }, parts, { chatQuery }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/i18n'), import('../src/ui/components/web-switch'), import('../src/ui/chat-api'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(['settings'], settings());
  client.setQueryData(chatQuery(thread.id).queryKey, { studio: [], usage: { requests: 0 }, thread: { ...thread, scope }, turns: [] } as never);
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: () => <main>{make(parts)}</main> }), history: router.createMemoryHistory() });
  const element = page.document.body.appendChild(page.document.createElement('div'));
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  await eventually(() => Boolean(element.querySelector('main')));
  await rest();
  return { element, close: async () => { app.unmount(); await rest(100); client.clear(); element.remove(); } };
}

test('the switch says who gets the words and what it costs, and only the yes turns the web on', async () => {
  const { element, close } = await show(({ WebSwitch }) => <WebSwitch provider={cloud as never} model="gemini-helium" scope={{ kind: 'all' }} disabled={false} />);
  const button = () => element.querySelector('.chat-web')!;
  const dialog = () => page.document.querySelector('[role="alertdialog"]');
  try {
    expect(button().getAttribute('aria-pressed')).toBe('false');
    press(button());
    await eventually(() => Boolean(dialog()));
    for (const part of ['Firecrawl, a service in the USA', 'Not your records.', 'costs nothing without a key', 'in this project']) expect(dialog()!.textContent).toContain(part);
    press(named('Cancel'));
    await eventually(() => !dialog());
    expect(saved).toEqual([]);
    press(button());
    await eventually(() => Boolean(dialog()));
    press(named('Turn on'));
    await eventually(() => button().getAttribute('aria-pressed') === 'true');
    // The setting of the page in Settings, and nothing besides it.
    expect(saved).toEqual([{ 'web.enabled': true }]);
    press(button());
    await eventually(() => button().getAttribute('aria-pressed') === 'false');
    expect(saved).toEqual([{ 'web.enabled': true }, { 'web.enabled': false }]);
    expect(dialog()).toBeNull();
  } finally { await close(); }
}, 60_000);

test('a new chat that has no scope yet is about everything, so the switch works in it', async () => {
  const { element, close } = await show(({ WebSwitch }) => <WebSwitch provider={cloud as never} model="gemini-helium" scope={undefined} disabled={false} />);
  try {
    expect(element.querySelector('.chat-web')!.hasAttribute('disabled')).toBe(false);
    expect(element.querySelector('.chat-web')!.getAttribute('title')).toBe('Web search is off. Press to turn it on.');
  } finally { await close(); }
}, 60_000);

test('where nothing can use the web, the switch is off and says why, also while the setting is on', async () => {
  on = true;
  const { element, close } = await show(({ WebSwitch }) => <>
    <WebSwitch provider={cloud as never} model="gemini-helium" scope={{ kind: 'collections', ids: ['boats'] }} disabled={false} />
    <WebSwitch provider={{ ...cloud, id: 'ollama', local: true } as never} model="small" scope={{ kind: 'all' }} disabled={false} />
  </>);
  try {
    const all = [...element.querySelectorAll('.chat-web')];
    expect(all.map((item) => [item.getAttribute('aria-pressed'), item.hasAttribute('disabled'), item.getAttribute('title')])).toEqual([
      ['false', true, 'Only chats about all your records can search the web.'], ['false', true, 'This model cannot search the web. Choose another one.'],
    ]);
  } finally { await close(); }
}, 60_000);

test('the card turns the web on with one press, and then the same question is asked again', async () => {
  key = true;
  /** What the setting was when the question was asked again. */
  const again: boolean[] = [];
  const { element, close } = await show(({ WebOfferCard }) => <WebOfferCard threadId={thread.id} target={{ provider: 'google', model: 'gemini-helium' }} disabled={false} onAgain={() => { again.push(on); }} />);
  try {
    const card = () => element.querySelector('[data-web-offer]');
    await eventually(() => Boolean(card()?.textContent?.includes('2 credits for a search')));
    for (const part of ['Turn on web search?', 'Firecrawl, a service in the USA', 'After 60 credits in a day']) expect(card()!.textContent).toContain(part);
    await rest(550);
    press(named('Turn on and search'));
    await eventually(() => again.length === 1);
    expect(saved).toEqual([{ 'web.enabled': true }]);
    expect(again).toEqual([true]);
    await eventually(() => card()?.getAttribute('data-web-offer') === 'on');
  } finally { await close(); }
}, 60_000);

test('a press right after the card came changes nothing, and a chat that was limited since shows no card', async () => {
  const early = await show(({ WebOfferCard }) => <WebOfferCard threadId={thread.id} target={{ provider: 'google', model: 'gemini-helium' }} disabled={false} onAgain={() => {}} />);
  try {
    press(named('Turn on and search'));
    await rest(100);
    expect(saved).toEqual([]);
  } finally { await early.close(); }
  const limited = await show(({ WebOfferCard }) => <WebOfferCard threadId={thread.id} target={{ provider: 'google', model: 'gemini-helium' }} disabled={false} onAgain={() => {}} />, { kind: 'collections', ids: ['boats'] });
  try { expect(limited.element.querySelector('[data-web-offer]')).toBeNull(); } finally { await limited.close(); }
}, 60_000);

test('in a project that stays on this Mac there is no card, and the switch is off', async () => {
  on = here = true;
  const { element, close } = await show(({ WebOfferCard, WebSwitch }) => <><WebSwitch provider={cloud as never} model="gemini-helium" scope={{ kind: 'all' }} disabled={false} /><WebOfferCard threadId={thread.id} target={{ provider: 'google', model: 'gemini-helium' }} disabled={false} onAgain={() => {}} /></>);
  try {
    await eventually(() => element.querySelector('.chat-web')!.hasAttribute('disabled'));
    expect(element.querySelector('.chat-web')!.getAttribute('aria-pressed')).toBe('false');
    expect(element.querySelector('[data-web-offer]')).toBeNull();
  } finally { await close(); }
}, 60_000);

test('an answer shows one card, also when the thread is drawn again', async () => {
  const [{ ChatAnswer }, { useState }] = await Promise.all([import('../src/ui/components/chat-answer'), import('react')]);
  const turn = { id: 'turn-one', question: 'What do lanterns cost today?', answer: 'I have to search the web for this, and that is turned off.', sources: [], provider: 'google', model: 'gemini-helium', createdAt: 7,
    activity: { mode: 'standard', steps: [], bubbles: true, webOffer: true } };
  const actions = { hold() {}, edit() {}, retry() {}, save() {}, open() {}, jump() {}, draft() {} };
  let again = (_: number) => {};
  function Thread() {
    const [times, set] = useState(0);
    again = set;
    return <ChatAnswer turn={turn as never} threadId={thread.id} last fresh={false} showTime={false} trackViewed={false} disabled={false} canRetry actions={{ ...actions } as never} later={times} planTarget={{ provider: 'google', model: times ? 'gemini-helium' : 'gemini-4-neon' } as never} />;
  }
  const { element, close } = await show(() => <Thread />);
  try {
    await eventually(() => Boolean(element.querySelector('[data-web-offer]')));
    for (const times of [1, 2, 3]) { again(times); await rest(60); }
    expect(element.querySelectorAll('[data-web-offer]')).toHaveLength(1);
  } finally { await close(); }
}, 60_000);
