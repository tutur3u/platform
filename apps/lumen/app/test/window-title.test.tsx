// "New title" for the chat that the window shows: it goes to the model that stands above that chat, or to none.
import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ChatThread } from '../src/chat/types';
import { LumenError } from '../src/errors';
import type { TextInput } from '../src/generate/types';
import { dispatch } from '../src/server/router';
import { browserPage, clearWindow, eventually, rest } from './browser-page';
import { memoryKeychain, temporaryHome } from './helpers';

const LOCAL = { provider: 'ollama', model: 'small' };
const CLOUD = { provider: 'openai', model: 'cloud-model' };
/** No longer set up, so the window offers the others in plain sight. */
const GONE = { provider: 'retired', model: 'old-model' };
const source = (id: string, local = false) => ({ id, label: id, defaultModel: `${id}-default`, ready: !local, local, canAnswer: true, checking: false });
let app: ReturnType<typeof openApp>;
let settings: Record<string, string | null> = {};
/** Every text that reached a model. */
let read: { provider: string; model: string }[] = [];
let asked: object[] = [];
/** The chat's model cannot be saved. */
let refuse = false;

/** Chats come from Lumen itself, everything around them from here. */
const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path === '/api/meta') return Response.json({ providers: [source('openai'), source('ollama', true)] });
  if (path === '/api/settings') return Response.json({ values: settings });
  if (path === '/api/models/choices') return Response.json({ models: [{ provider: 'ollama', label: 'Ollama', model: 'small', place: 'device' }], more: [], usual: {} });
  if (path === '/api/local-providers/ollama') return Response.json({ id: 'ollama', label: 'Ollama', baseURL: 'http://127.0.0.1:11434', defaultBaseURL: 'http://127.0.0.1:11434', state: 'running', models: [{ id: 'small' }] });
  if (path === '/api/collections') return Response.json([]);
  if (!path.startsWith('/api/chat')) return Response.json({ error: 'not_found' }, { status: 404 });
  if (path.endsWith('/title')) asked.push(JSON.parse(String(init!.body)));
  if (refuse && init?.method === 'PATCH') return Response.json({ error: 'offline' }, { status: 503 });
  try {
    const { signal: _, ...rest } = init ?? {};
    const value = await dispatch(app.routes, new Request(`http://localhost${path}`, { ...rest, headers: { 'content-type': 'application/json' } }));
    return value instanceof Response ? value : Response.json(value);
  } catch (error) {
    if (!(error instanceof LumenError)) throw error;
    return Response.json({ error: error.code }, { status: error.status });
  }
});

let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; });

/** The large window with one chat, answered by a model that is gone since. */
async function open() {
  const home = temporaryHome();
  app = openApp(home.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  read = []; asked = []; refuse = false;
  settings = { 'default.ask.provider': CLOUD.provider, 'default.ask.model': CLOUD.model };
  for (const [key, value] of Object.entries(settings)) app.store.setSetting(key, value);
  const { generators } = app.generation as unknown as { generators: Map<string, object> };
  for (const id of ['openai', 'ollama', 'retired']) generators.set(id, { id, label: id, defaultModel: 'small', local: id === 'ollama', ready: async () => true, generate: async () => [],
    prepareText: async (model: string) => async (input: TextInput) => { input.still?.(); read.push({ provider: id, model }); return '{"title":"Lanterns"}'; } });
  const chat = crypto.randomUUID();
  app.db.query("INSERT INTO chat_threads (id, title, scope, provider, model, created_at, updated_at) VALUES (?, 'Who leads it?', '{\"kind\":\"all\"}', ?, ?, 1, 5)").run(chat, GONE.provider, GONE.model);
  app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, 'Who leads it?', 'Ines.', '[]', ?, ?, 1)").run(crypto.randomUUID(), chat, GONE.provider, GONE.model);

  const [{ createRoot }, query, router, { CaptureBubble }, { ChatDialogs }, { I18nProvider }, { TooltipProvider }, bubble, { showChat }, { askForChat }, { toast }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/capture-bubble'), import('../src/ui/components/chat-thread-actions'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'), import('../src/ui/window-chat'), import('../src/ui/chat-actions'), import('@tuturuuu/ui/sonner'),
  ]);
  const proto = (page as unknown as { HTMLElement: { prototype: Record<string, unknown> } }).HTMLElement.prototype;
  const before = { rect: proto.getBoundingClientRect, focus: proto.focus };
  proto.getBoundingClientRect = () => ({ top: 100, bottom: 150, left: 0, right: 0, width: 0, height: 50 });
  proto.focus = () => {};
  Object.assign(page, { innerHeight: 900, innerWidth: 1440 });
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: () => <><CaptureBubble /><ChatDialogs /></> }), history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const root = createRoot(element as unknown as Element);
  root.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  close = async () => {
    // Every test file of a run shares the notices.
    toast.dismiss(`chat-title-${chat}`);
    askForChat(); root.unmount(); await rest(); await clearWindow(chat); client.clear();
    proto.getBoundingClientRect = before.rect; proto.focus = before.focus;
    app.close(); home.cleanup();
  };
  bubble.openBubble();
  const { enlarge } = await import('../src/ui/large-chat');
  await eventually(() => Boolean(element.querySelector('form')));
  enlarge();
  showChat(chat);
  /** What the list beside the chat knows, which is what its menu goes by. */
  const listed = () => client.getQueriesData<ChatThread[]>({ queryKey: ['chats'] }).flatMap(([, list]) => list ?? []).find(({ id }) => id === chat);
  const model = () => element.querySelector('.chat-window-head button[title*=" · "]')?.getAttribute('title')?.split(' · ')[1] ?? '';
  await eventually(() => Boolean(listed()) && Boolean(element.querySelector('.chat-log')?.textContent?.includes('Ines.')));
  return {
    chat, client, listed, model,
    pick: async (name: string) => {
      await eventually(() => Boolean(element.querySelector(`[data-model-choice="${name}"]`)));
      element.querySelector(`[data-model-choice="${name}"]`)!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
    },
    title: () => askForChat({ kind: 'title', chat: listed()! }),
    notice: () => (toast.getToasts() as { id: unknown; title?: unknown }[]).find(({ id }) => id === `chat-title-${chat}`)?.title,
    /** Another window chooses a model for this chat, and this one hears of it. */
    elsewhere: async (to: object) => {
      await dispatch(app.routes, new Request(`http://localhost/api/chat/${chat}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(to) }));
      await client.invalidateQueries({ queryKey: ['chats'] });
    },
    small: () => bubble.closeBubble(),
  };
}

test('the model picked in the window is in the list too, and names the chat at the first try', async () => {
  const at = await open();
  await at.pick('small');
  await eventually(() => at.model() === 'small' && at.listed()?.model === 'small');
  at.title();
  await eventually(() => at.listed()?.title === 'Lanterns');
  expect(asked).toEqual([{ locale: 'en', ...LOCAL }]);
  expect(read).toEqual([LOCAL]);
}, 30_000);

test('nothing is sent while the window still says local and another window picked a cloud model', async () => {
  const at = await open();
  await at.pick('small');
  await eventually(() => at.model() === 'small' && at.listed()?.model === 'small');
  await at.elsewhere(CLOUD);
  await eventually(() => at.listed()?.model === CLOUD.model);
  expect(at.model()).toBe('small');
  at.title();
  await eventually(() => String(at.notice()).startsWith('No new title: another model'));
  expect(asked).toEqual([{ locale: 'en', ...LOCAL }]);
  expect(read).toEqual([]);
  expect(at.listed()?.title).toBe('Who leads it?');
}, 30_000);

test('nothing is sent when the model picked in the window could not be saved, and a closed window decides nothing', async () => {
  const at = await open();
  refuse = true;
  await at.pick('small');
  await eventually(() => at.model() === 'small');
  await rest(100);
  expect(at.listed()?.model).toBe(GONE.model);
  at.title();
  await eventually(() => String(at.notice()).startsWith('No new title: another model'));
  expect(read).toEqual([]);

  at.small();
  await rest(100);
  at.title();
  await eventually(() => at.listed()?.title === 'Lanterns');
  expect(read).toEqual([GONE]);
}, 30_000);
