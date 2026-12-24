import { afterEach, expect, test } from 'bun:test';
import type { QueryClient } from '@tanstack/react-query';
import { type AskChoice, stillChosen } from '../src/generate/chosen-model';
import { isPreference } from '../src/preference-key';
import { keptChoice, windowModel } from '../src/ui/lib/window-model';
import { onPreferenceChange, writePreference } from '../src/ui/preferences';
import type { LocalProviderStatus, ProviderInfo } from '../src/ui/types';
import { browserPage, clearWindow, eventually, rest } from './browser-page';

const id = '7f0c6f0e-0000-4000-8000-000000000001';
const thread = { id, title: '', pinned: false, scope: { kind: 'all' }, provider: null, model: null, createdAt: 1, updatedAt: 1 };
const source = (name: string, ready = true, local = false): ProviderInfo => ({ id: name, label: name, defaultModel: `${name}-default`, ready, local, canAnswer: true, checking: false });
const ollama = (state: LocalProviderStatus['state'], ...models: string[]) => ({ id: 'ollama', label: 'Ollama', defaultBaseURL: 'http://127.0.0.1:11434', baseURL: 'http://127.0.0.1:11434', state, models: models.map((model) => ({ id: model })) }) as LocalProviderStatus;
const ask = (provider?: string | null, model?: string | null) => ({ 'default.ask.provider': provider ?? null, 'default.ask.model': model ?? null });

/** What Lumen's own server says, and everything that would lead to a model. */
let providers: ProviderInfo[] = [source('openai'), source('anthropic', false), source('ollama', false, true)];
let values = ask();
const answered = async () => Response.json({ values });
let settings: () => Promise<Response> = answered;
let local = ollama('running', 'small');
let out: { path: string; provider?: string; model?: string; chosen?: object }[] = [];
/** The questions that Lumen passed on to a model. */
let asked: { provider?: string; model?: string }[] = [];
/** What Lumen says to a question. */
let reply: () => Response = () => Response.json({ error: 'not_found' }, { status: 404 });

const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path === '/api/meta') return Response.json({ providers });
  if (path === '/api/settings') return settings();
  if (path === '/api/models/choices') return Response.json({ models: local.models.map((item) => ({ provider: 'ollama', label: 'Ollama', model: item.id, place: 'device' })), more: [], usual: {} });
  if (path === '/api/local-providers/ollama') return Response.json(local);
  if (path === '/api/mind/capture') return Response.json({ kind: 'ask' });
  if (path === `/api/chat/${id}`) return Response.json({ studio: [], usage: { requests: 0 }, thread, turns: [] });
  if (init?.method === 'POST') out.push({ path, ...JSON.parse(String(init.body)) });
  if (path === '/api/chat') return Response.json(thread);
  if (path.endsWith('/send')) return reply();
  return Response.json({ error: 'not_found' }, { status: 404 });
});
const sends = () => out.filter((item) => item.path.endsWith('/send')).map(({ provider, model }) => ({ provider, model }));

let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; reply = () => Response.json({ error: 'not_found' }, { status: 404 }); });

async function open() {
  const [{ createRoot }, query, router, { CaptureBubble }, { I18nProvider }, { TooltipProvider }, bubble] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/capture-bubble'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'),
  ]);
  out = []; asked = [];
  const client: QueryClient = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: CaptureBubble }), history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  close = async () => { app.unmount(); await rest(); await clearWindow(id); client.clear(); };
  const press = (button: Element | null | undefined) => (button as unknown as EventTarget).dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
  const find = (selector: string) => element.querySelector(selector) as unknown as Element | null;
  bubble.openBubble('What is due this week?');
  await eventually(() => Boolean(find('form')));
  // A test before this one may have left its questions here.
  if (find('button[aria-label="New chat"]')) press(find('button[aria-label="New chat"]'));
  await eventually(() => !find('.chat-turn'));
  return {
    client, find,
    text: () => element.textContent ?? '',
    /** The model the header names. */
    head: () => find('.chat-window-head button[title*=" · "]')?.getAttribute('title')?.split(' · ')[1] ?? '',
    choice: (model: string) => find(`[data-model-choice="${model}"]`),
    pick: (model: string) => press(find(`[data-model-choice="${model}"]`)),
    again: () => press(([...element.querySelectorAll('button')] as unknown as Element[]).filter((item) => item.textContent === 'Try again').at(-1)),
    async submit() {
      bubble.setBubbleDraft('What is due this week?');
      await rest();
      find('form')!.dispatchEvent(new page.Event('submit', { bubbles: true, cancelable: true }) as unknown as Event);
    },
    refused: () => eventually(() => Boolean(find('[role="alert"]'))),
    saved: () => client.invalidateQueries({ queryKey: ['settings'] }),
    /** Lumen is answering another chat, so the next question waits there until this is called. Then the choice is checked with its own rule. */
    async busy() {
      const { chatSession } = await import('../src/ui/components/conversation-session');
      let free!: () => void;
      const gate = new Promise<void>((resolve) => { free = resolve; });
      const before = reply;
      reply = () => {
        const { chosen, provider, model } = out.findLast((item) => item.path.endsWith('/send'))!;
        const say = (event: object) => new TextEncoder().encode(`${JSON.stringify(event)}\n`);
        return new Response(new ReadableStream({ async start(controller) {
          controller.enqueue(say({ type: 'waiting', waiting: true }));
          await gate;
          const now = () => ({ provider: values['default.ask.provider'], model: values['default.ask.model'] });
          try {
            stillChosen({ now, seen: chosen as AskChoice, none: 'suggest_no_model' }, { provider: provider!, model: model!, defaultModel: `${provider}-default` })();
            asked.push({ provider, model });
            controller.enqueue(say({ type: 'error', code: 'generation_failed' }));
          } catch (error) { controller.enqueue(say({ type: 'error', code: (error as { code: string }).code })); }
          controller.close();
        } }));
      };
      return {
        waiting: () => eventually(() => chatSession(id).read().waiting === true),
        async free() { free(); await rest(300); reply = before; },
      };
    },
  };
}

test('only a model somebody picked counts, and nothing takes its place', () => {
  const all = [source('openai'), source('anthropic', false), source('ollama', false, true)];
  const picked = { provider: 'openai', model: 'mine', ask: '' };
  expect(windowModel(undefined, ask(), picked).state).toBe('loading');
  expect(windowModel(all, undefined, picked).state).toBe('loading');
  expect(windowModel(all, ask()).state).toBe('none');
  expect(windowModel(all, ask('off')).state).toBe('none');
  // A source alone does not stand for its default model.
  expect(windowModel(all, ask('openai')).state).toBe('none');
  expect(windowModel(all, ask('openai', 'mine'))).toMatchObject({ state: 'ready', provider: { id: 'openai' }, model: 'mine' });
  // Another choice for Ask is the later one, and so is taking it back.
  expect(windowModel(all, ask(), picked)).toMatchObject({ state: 'ready', model: 'mine' });
  expect(windowModel(all, ask('ollama', 'small'), picked)).toMatchObject({ state: 'ready', provider: { id: 'ollama' }, model: 'small' });
  expect(windowModel(all, ask('ollama', 'other'), { ...picked, ask: 'ollama\nsmall' })).toMatchObject({ model: 'other' });
  expect(windowModel(all, ask(), { ...picked, ask: 'ollama\nsmall' }).state).toBe('none');
  expect(windowModel(all, ask('off'), picked).state).toBe('none');
  expect(windowModel(all, ask('off'), { ...picked, ask: 'off' }).state).toBe('ready');
  expect(windowModel(all, ask('openai', 'mine'), { provider: 'anthropic', model: 'big' })).toMatchObject({ state: 'unavailable', name: 'big' });
  expect(windowModel(all, ask('openai', 'mine'), { provider: 'removed', model: 'old' })).toMatchObject({ state: 'unavailable', name: 'old' });
  const small = { provider: 'ollama', model: 'small' };
  expect(windowModel(all, ask('openai', 'mine'), small, ollama('offline')).state).toBe('unavailable');
  expect(windowModel(all, ask('openai', 'mine'), small, ollama('running', 'other')).state).toBe('unavailable');
  expect(windowModel(all, ask('openai', 'mine'), small, ollama('running', 'small')).state).toBe('ready');
});

test('a kept pick counts only until Ask is changed after it', () => {
  const changed = (at: number) => JSON.stringify({ ask: '', at });
  const kept = JSON.stringify({ provider: 'openai', model: 'mine', ask: '', at: 200 });
  expect(keptChoice(kept, null)).toMatchObject({ provider: 'openai', model: 'mine' });
  expect(keptChoice(kept, changed(100))).toBeDefined();
  // Also when Ask is back to what it was at the pick.
  expect(keptChoice(kept, changed(200))).toBeUndefined();
  expect(keptChoice(kept, changed(300))).toBeUndefined();
  // What older versions kept does not say enough.
  expect(keptChoice(JSON.stringify({ provider: 'openai', model: 'mine' }), null)).toBeUndefined();
  expect(keptChoice(JSON.stringify({ provider: 'openai', model: 'mine', ask: null, at: 200 }), null)).toBeUndefined();
  expect(keptChoice(null, null)).toBeUndefined();
  expect(isPreference('window-model', kept)).toBe(false);
});

test('nothing is sent while settings are not there, or cannot be read', async () => {
  providers = [source('openai')];
  let fail!: () => void;
  settings = () => new Promise((resolve) => { fail = () => resolve(Response.json({ error: 'internal' }, { status: 500 })); });
  const window = await open();
  await window.submit();
  await rest(300);
  expect(out).toEqual([]);
  expect(window.choice('openai-default')).toBeNull();
  const asked = setInterval(() => fail(), 20);
  try { await window.refused(); } finally { clearInterval(asked); }
  expect(out).toEqual([]);
}, 60_000);

test('without a choice nothing is sent; one press chooses, and only then a question goes there', async () => {
  providers = [source('openai'), source('anthropic', false), source('ollama', false, true)];
  local = ollama('running', 'small');
  values = ask();
  settings = answered;
  const window = await open();
  await eventually(() => Boolean(window.choice('openai-default') && window.choice('small')));
  // Each says where it runs before it is pressed.
  expect(window.choice('openai-default')!.textContent).toContain('Cloud');
  expect(window.choice('small')!.textContent).not.toContain('Cloud');
  expect(window.choice('anthropic-default')).toBeNull();
  await window.submit();
  await window.refused();
  expect(out).toEqual([]);
  window.pick('small');
  await eventually(() => window.head() === 'small');
  expect(window.choice('small')).toBeNull();
  await rest(100);
  expect(out).toEqual([]);
  window.again();
  await eventually(() => sends().length === 1);
  expect(sends()).toEqual([{ provider: 'ollama', model: 'small' }]);
}, 60_000);

test('a picked local model that is gone is named, and no cloud model takes its place', async () => {
  // A cloud source is ready and chosen for Ask, though without a model.
  values = ask('openai');
  const window = await open();
  await eventually(() => Boolean(window.choice('small')));
  window.pick('small');
  await eventually(() => window.head() === 'small');
  local = ollama('offline');
  await window.submit();
  await window.refused();
  await rest(100);
  expect(out).toEqual([]);
  expect(window.find('[role="alert"]')!.textContent).toContain('“small” is not available now');
  await eventually(() => Boolean(window.choice('openai-default')));
}, 60_000);

test('Ask set to None takes back a model picked in the window, until one is picked again', async () => {
  // What goes to Lumen's own data, and from there to every other browser.
  const shared: string[] = [];
  onPreferenceChange((key, value) => { shared.push(`${key} ${value}`); });
  local = ollama('running', 'small');
  const window = await open();
  // Picked by the test before; Ask was not changed since.
  await eventually(() => window.head() === 'small');
  values = ask('off');
  // What the settings page does after saving.
  await window.saved();
  await eventually(() => Boolean(window.choice('openai-default')));
  await window.submit();
  await window.refused();
  expect(out).toEqual([]);
  window.pick('openai-default');
  await eventually(() => window.head() === 'openai-default');
  window.again();
  await eventually(() => sends().length === 1);
  expect(sends()).toEqual([{ provider: 'openai', model: 'openai-default' }]);
  // Lumen goes on from this once it has the key.
  expect(out.find((item) => item.path.endsWith('/send'))!.chosen).toEqual({ provider: 'off', model: null, follows: true });
  expect(shared.filter((item) => item.startsWith('lumen.askChanged ')).length).toBe(1);
  expect(shared.join()).not.toContain('openai-default');
  onPreferenceChange(undefined);
}, 60_000);

/** The window with a model picked in it, while the one for Ask cannot answer. */
async function picked() {
  values = ask('ollama', 'gone');
  local = ollama('running', 'small');
  const window = await open();
  await eventually(() => Boolean(window.choice('openai-default')));
  window.pick('openai-default');
  await eventually(() => window.head() === 'openai-default');
  await rest(100);
  return window;
}

test('None saved elsewhere counts for the next question, though the window still shows a model', async () => {
  const window = await picked();
  values = ask('off');
  await window.submit();
  await window.refused();
  await rest(100);
  expect(out).toEqual([]);
  // The pick is forgotten, so the choice for Ask counts again.
  values = ask('openai', 'first');
  await window.saved();
  await eventually(() => window.head() === 'first');
  values = ask('openai', 'second');
  await window.submit();
  await eventually(() => window.text().includes('The model is now “second”'));
  await rest(100);
  expect(out).toEqual([]);
}, 60_000);

test('another model saved for Ask after a pick is the one the window uses', async () => {
  const window = await picked();
  values = ask('openai', 'second');
  await window.saved();
  await eventually(() => window.head() === 'second');
  await window.submit();
  await eventually(() => sends().length === 1);
  expect(sends()).toEqual([{ provider: 'openai', model: 'second' }]);
}, 60_000);

test('None saved and then replaced by another model before the window looks again also drops the pick', async () => {
  const window = await picked();
  // Neither is seen here before the question.
  values = ask('off');
  values = ask('openai', 'second');
  await window.submit();
  await eventually(() => window.text().includes('The model is now “second”'));
  await rest(100);
  expect(out).toEqual([]);
  window.again();
  await eventually(() => sends().length === 1);
  expect(sends()).toEqual([{ provider: 'openai', model: 'second' }]);
}, 60_000);

test('Ask changed and changed back in another window of this browser also drops the pick', async () => {
  const kept = new Map<string, string>();
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); },
  } });
  try {
    const window = await picked();
    expect(kept.get('window-model')).toContain('openai-default');
    // What the other window notes when it sees the change back.
    writePreference('lumen.askChanged', JSON.stringify({ ask: 'ollama\ngone', at: Date.now() }));
    await window.submit();
    await window.refused();
    await rest(100);
    expect(out).toEqual([]);
    expect(kept.has('window-model')).toBe(false);
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before); else Reflect.deleteProperty(globalThis, 'localStorage');
  }
}, 60_000);

test('Ask set back to "Not chosen yet" drops the pick, and the window asks again', async () => {
  const window = await picked();
  values = ask();
  await window.saved();
  await eventually(() => window.head() !== 'openai-default' && Boolean(window.choice('openai-default')));
  await window.submit();
  await window.refused();
  await rest(100);
  expect(out).toEqual([]);
}, 60_000);

test('a pick made after Ask was changed elsewhere counts, though the window had not seen the change', async () => {
  values = ask('ollama', 'gone');
  const window = await open();
  await eventually(() => Boolean(window.choice('openai-default')));
  values = ask('ollama', 'small');
  window.pick('openai-default');
  await rest(100);
  expect(window.head()).toBe('openai-default');
  await window.submit();
  await eventually(() => sends().length === 1);
  expect(sends()).toEqual([{ provider: 'openai', model: 'openai-default' }]);
}, 60_000);

for (const [name, next, says] of [
  ['None', ask('off'), 'Choose a model for questions'], ['another model', ask('openai', 'second'), 'The model was changed in the meantime'], ['"Not chosen yet"', ask(), 'Choose a model for questions'],
] as const) test(`${name} saved while the window's question waits: it is not sent, stays, and goes only when asked again`, async () => {
  values = ask('openai', 'first');
  const window = await open();
  await eventually(() => window.head() === 'first');
  const other = await window.busy();
  await window.submit();
  await other.waiting();
  values = next;
  await other.free();
  await window.refused();
  await rest(300);
  expect(asked).toEqual([]);
  expect(window.text()).toContain('What is due this week?');
  expect(window.find('[role="alert"]')!.textContent).toContain(says);
  values = ask('openai', 'third');
  await window.saved();
  await eventually(() => window.head() === 'third');
  // Another choice sends nothing by itself.
  expect(sends()).toEqual([{ provider: 'openai', model: 'first' }]);
  window.again();
  await eventually(() => sends().length === 2);
  expect(sends()[1]).toEqual({ provider: 'openai', model: 'third' });
}, 60_000);

test('None saved between two tries stops the window from trying again', async () => {
  values = ask('openai', 'first');
  const window = await open();
  await eventually(() => window.head() === 'first');
  reply = () => { values = ask('off'); return Response.json({ error: 'generation_busy' }, { status: 409 }); };
  await window.submit();
  await window.refused();
  await rest(300);
  expect(sends()).toEqual([{ provider: 'openai', model: 'first' }]);
}, 60_000);
