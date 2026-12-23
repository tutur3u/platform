import { expect, test } from 'bun:test';
import { browserPage, clearWindow, eventually, rest } from './browser-page';

const id = '7f0c6f0e-0000-4000-8000-000000000001';
const thread = { id, title: '', pinned: false, scope: { kind: 'all' }, provider: null, model: null, createdAt: 1, updatedAt: 1 };
const sent: { provider: string; model: string; question: string }[] = [];
type Chosen = Record<string, string | null>;
let values: Chosen = {};
let settingsWait = 0;
const cloud = (name: string, ready: boolean) => ({ id: name, label: name, defaultModel: `${name}-default`, ready, local: false, canAnswer: true, checking: false });
let providers = [cloud('openai', true)];

const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path === '/api/meta') return Response.json({ providers });
  if (path === '/api/settings') { const now = { ...values }; await rest(settingsWait); return Response.json({ values: now }); }
  if (path === '/api/mind/capture') return Response.json({ kind: 'ask' });
  if (path === '/api/chat' && init?.method === 'POST') return Response.json(thread);
  if (path === `/api/chat/${id}`) return Response.json({ studio: [], usage: { requests: 0 }, thread, turns: [] });
  if (path === `/api/chat/${id}/send`) sent.push(JSON.parse(String(init!.body)));
  return Response.json({ error: 'not_found' }, { status: 404 });
});

type Root = NonNullable<ReturnType<typeof page.document.getElementById>>;
const send = (element: Root) => element.querySelector('form')!.dispatchEvent(new page.Event('submit', { bubbles: true, cancelable: true }));

/** `elsewhere` runs once this window has read the settings, like a choice made in another window. `then` goes on after the first try. */
async function ask({ elsewhere, then }: { elsewhere?: () => void; then?: (element: Root) => Promise<void> } = {}) {
  const [{ createRoot }, query, router, { CaptureBubble }, { I18nProvider }, { TooltipProvider }, bubble, { settingsQuery }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/capture-bubble'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'), import('../src/ui/settings-api'),
  ]);
  // The page without a browser cannot scroll.
  Object.assign(Object.getPrototypeOf(page.document.createElement('div')) as object, { scrollTo() {} });
  sent.length = 0;
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5_000 } } });
  if (elsewhere) { await client.prefetchQuery(settingsQuery); elsewhere(); }
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: CaptureBubble }), history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  try {
    bubble.openBubble('What is due this week?');
    await eventually(() => Boolean(element.querySelector('form')));
    // The window keeps what was said in it, also from the test before.
    element.querySelector('button[aria-label="New chat"]')?.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
    await eventually(() => !element.querySelector('.chat-turn'));
    send(element);
    // Either it was sent, or the window says why not.
    await eventually(() => sent.length > 0 || Boolean(element.querySelector('[role="alert"]')));
    await rest(100);
    await then?.(element);
    return element.textContent ?? '';
  } finally {
    app.unmount();
    await rest();
    await clearWindow(id);
    client.clear();
  }
}

test('the small window sends nothing until a model is chosen for Ask', async () => {
  const none: Chosen[] = [{}, { 'default.ask.provider': null, 'default.ask.model': null }, { 'default.ask.provider': 'off', 'default.ask.model': null },
    { 'default.ask.provider': 'openai', 'default.ask.model': null }];
  for (const chosen of none) {
    values = chosen;
    const text = await ask();
    expect(sent).toEqual([]);
    expect(text).toContain('Choose a model');
  }
}, 60_000);

test('a chosen source that is not ready is never replaced by another', async () => {
  providers = [cloud('openai', true), cloud('anthropic', false)];
  values = { 'default.ask.provider': 'anthropic', 'default.ask.model': 'picked' };
  await ask();
  expect(sent.filter((item) => item.provider !== 'anthropic')).toEqual([]);
}, 60_000);

test('a choice that arrives late still counts', async () => {
  values = { 'default.ask.provider': 'anthropic', 'default.ask.model': 'picked' };
  providers = [cloud('openai', true), cloud('anthropic', true)];
  settingsWait = 200;
  await ask();
  expect(sent).toMatchObject([{ provider: 'anthropic', model: 'picked' }]);
}, 60_000);

test('None saved elsewhere a moment ago counts, although this window read the settings just before', async () => {
  values = { 'default.ask.provider': 'openai', 'default.ask.model': 'picked' };
  providers = [cloud('openai', true)];
  settingsWait = 0;
  const text = await ask({ elsewhere: () => { values = { 'default.ask.provider': 'off', 'default.ask.model': null }; } });
  expect(sent).toEqual([]);
  expect(text).toContain('Choose a model');
}, 60_000);

test('after "Choose a model" the question is back in the box and waits to be sent', async () => {
  providers = [cloud('openai', true)];
  settingsWait = 0;
  values = { 'default.ask.provider': 'off', 'default.ask.model': null };
  await ask({ then: async (element) => {
    const choose = [...element.querySelectorAll('[role="alert"] button')].find((button) => button.textContent === 'Choose a model')!;
    choose.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
    await eventually(() => !element.querySelector('[role="alert"]'));
    values = { 'default.ask.provider': 'openai', 'default.ask.model': 'picked' };
    await rest(300);
    expect(sent).toEqual([]);
    send(element);
    await eventually(() => sent.length > 0);
    expect(sent).toMatchObject([{ provider: 'openai', model: 'picked', question: 'What is due this week?' }]);
  } });
}, 60_000);
