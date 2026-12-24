import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import type { ChatDetail, ChatTurn } from '../src/chat/types';
import { browserPage, clearWindow, eventually, rest } from './browser-page';

const NEW = '7f0c6f0e-0000-4000-8000-0000000000c1';
const OLD = '7f0c6f0e-0000-4000-8000-0000000000c2';
const turn = (id: string, question: string): ChatTurn => ({ id, question, answer: `Answer to ${question}`, provider: 'anthropic', model: 'other', createdAt: 1,
  sources: [{ id: 'r1', collectionId: 'plans', title: 'Lantern plan', linked: false }] });
const chatOf = (id: string, turns: ChatTurn[]): ChatDetail => ({
  studio: [], usage: { requests: 0 } as ChatDetail['usage'], turns,
  thread: { id, title: turns[0]?.question ?? '', pinned: false, scope: { kind: 'all' }, provider: turns.length ? 'anthropic' : null, model: turns.length ? 'other' : null, createdAt: 1, updatedAt: 1 },
});
const EARLIER = 'Who leads the lantern workshop?';
const no = (error: string) => Response.json({ error }, { status: 503 });
const provider = { id: 'anthropic', label: 'Anthropic', defaultModel: 'first', ready: true, local: false, canAnswer: true, checking: false };
const asks = (model: string) => ({ values: { 'default.ask.provider': 'anthropic', 'default.ask.model': model } });

let chats: Record<string, ChatDetail> = {};
let sent: { chat: string; question: string; model: string }[] = [];
let settings = asks('first');
/** What the server does with each kind of request, and what keeps it waiting. */
/** What Lumen says to Undo of what the window saved. */
let undoNew = () => Response.json({ kept: false });
let capture = () => Response.json({ kind: 'ask' });
let wait: { path: string; ready: Promise<void> } | undefined;
const hold = (path: string) => {
  let release!: () => void;
  wait = { path, ready: new Promise<void>((resolve) => { release = resolve; }) };
  return () => { wait = undefined; release(); };
};
/** A model that never answers, one that fails, or none of both: the question stays on its way. */
let model = () => no('provider_down');

const page = browserPage(async (url, init) => {
  const path = String(url).split('?')[0]!;
  if (wait && path.endsWith(wait.path)) await wait.ready;
  if (path === '/api/meta') return Response.json({ providers: [provider] });
  if (path === '/api/settings') return Response.json(settings);
  if (path === '/api/mind/capture') return capture();
  if (path === '/api/mind/sources/upload' || path === '/api/chat-files') return no('offline');
  if (path === '/api/chat-files/goes') return Response.json({ receivers: [], files: [], reads: false });
  if (path.endsWith('/undo-new')) return undoNew();
  if (path === '/api/chat' && init?.method === 'POST') { chats[NEW] = chatOf(NEW, []); return Response.json(chats[NEW].thread); }
  if (path === '/api/chat') return Response.json(Object.values(chats).filter(({ turns }) => turns.length).map(({ thread }) => thread));
  const [, id = '', send] = /^\/api\/chat\/([^/]+)(\/send)?$/.exec(path) ?? [];
  if (send) { sent.push({ chat: id, ...JSON.parse(String(init!.body)) }); return model(); }
  return chats[id] ? Response.json(chats[id]) : Response.json({ error: 'not_found' }, { status: 404 });
});
const doc = page.document as unknown as Document;
// The frame of a record looks for what can have the keyboard with it.
const filter = Object.getOwnPropertyDescriptor(globalThis, 'NodeFilter');
beforeAll(() => { Object.defineProperty(globalThis, 'NodeFilter', { value: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 }, configurable: true, writable: true }); });
afterAll(() => { if (filter) Object.defineProperty(globalThis, 'NodeFilter', filter); else Reflect.deleteProperty(globalThis, 'NodeFilter'); });
const root = () => doc.getElementById('root')!;
const find = (query: string) => root().querySelector(query);
const words = () => find('.chat-log')?.textContent ?? '';
const fire = (target: Element | null | undefined, name: string, more: object = {}) => target!.dispatchEvent(Object.assign(new page.Event(name, { bubbles: true, cancelable: true }), more) as unknown as Event);
const press = (target: Element | null | undefined) => fire(target, 'click');
const named = (label: string) => [...doc.querySelectorAll('button')].find((each) => (each.getAttribute('aria-label') ?? each.textContent) === label);
const row = (title: string) => find(`.chat-large-side button[title="${title}"]`);

const choose = (...names: string[]) => {
  const input = find('input[type="file"]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: names.map((name) => new File(['x'], name)) });
  fire(input, 'change');
};
/** A zip becomes part of the data, so it asks first. */
const addZips = async (...names: string[]) => {
  choose(...names);
  await eventually(() => Boolean(named('Add to data')));
  expect(words()).not.toContain(names[0]!);
  press(named('Add to data'));
};

let stop: (() => Promise<void>) | undefined;
afterEach(async () => { await stop?.(); stop = undefined; });

/** The large chat over a page of the app. */
async function open({ width = 1440, behind = null }: { width?: number; behind?: ReactNode } = {}) {
  const [{ createRoot }, query, router, { CaptureBubble }, { I18nProvider }, { TooltipProvider }, bubble] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/capture-bubble'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'),
  ]);
  const proto = (page as unknown as { HTMLElement: { prototype: Record<string, unknown> } }).HTMLElement.prototype;
  const before = { getBoundingClientRect: proto.getBoundingClientRect, focus: proto.focus };
  Object.assign(proto, { getBoundingClientRect: () => ({ top: 100, bottom: 150, left: 0, right: 0, width: 0, height: 50 }), focus() {} });
  Object.assign(page, { innerHeight: 900, innerWidth: width });
  chats = { [OLD]: chatOf(OLD, [turn('t1', EARLIER)]) };
  sent = [];
  settings = asks('first');
  capture = () => Response.json({ kind: 'ask' });
  model = () => no('provider_down');
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['collections'], []);
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: () => <>{behind}<CaptureBubble /></> }), history: router.createMemoryHistory() });
  const app = createRoot(root());
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  stop = async () => {
    wait = undefined;
    app.unmount();
    await rest();
    await clearWindow(NEW);
    await clearWindow(OLD);
    client.clear();
    Object.assign(proto, before);
  };
  await rest();
  bubble.openSmall();
  await eventually(() => Boolean(named('Model: First, Cloud. Change')));
  press(named('Enlarge'));
  await eventually(() => Boolean(find('.chat-large')) && (width < 1024 || Boolean(row(EARLIER))));
  const ask = async (text: string) => { bubble.setBubbleDraft(text); await rest(); fire(find('form'), 'submit'); };
  const earlier = async () => { press(row(EARLIER)); await eventually(() => words().includes(`Answer to ${EARLIER}`)); };
  return { bubble, client, ask, earlier };
}

test('a first question that failed goes back into the box when another chat is opened', async () => {
  const { bubble, ask, earlier } = await open();
  await ask('What about the plum tree?');
  await eventually(() => Boolean(named('Try again')) && words().includes('plum tree'));
  await earlier();
  expect(bubble.bubbleDraft()).toBe('What about the plum tree?');

  // The same with a new chat, where a note that was not saved is kept as well.
  press(named('New chat'));
  await ask('What about the pear tree?');
  await eventually(() => Boolean(named('Try again')));
  capture = () => no('offline');
  await ask('Buy lantern paper');
  await eventually(() => words().includes('Buy lantern paper') && Boolean(named('Save as note') ?? named('Save it instead')));
  await rest(80);
  press(named('New chat'));
  expect(bubble.bubbleDraft()).toBe('What about the pear tree?\nBuy lantern paper');

});

test('a first question that fails only after another chat was opened goes back into the box', async () => {
  const { bubble, ask, earlier } = await open();
  const release = hold('/send');
  await ask('What about the fig tree?');
  await eventually(() => Boolean(find('.chat-turn-pending')));
  await earlier();
  expect(bubble.bubbleDraft()).toBe('');
  release();
  await eventually(() => bubble.bubbleDraft() === 'What about the fig tree?');
});

const PLUM = 'What about the plum tree?';
/** Asks the first question of a new chat, and opens that chat again from the list, where it stands until it is answered. */
async function askedAndOpenedAgain({ ask, earlier }: Awaited<ReturnType<typeof open>>) {
  await ask(PLUM);
  await eventually(() => Boolean(find('.chat-turn-pending')));
  await earlier();
  await eventually(() => Boolean(row(PLUM)));
  press(row(PLUM));
  await eventually(() => words().includes(PLUM));
}

test('a first question that fails after its chat was opened again goes back into the box with the next chat', async () => {
  const tools = await open();
  const release = hold('/send');
  await askedAndOpenedAgain(tools);
  release();
  await eventually(() => Boolean(named('Try again')));
  await rest(100);
  await tools.earlier();
  await eventually(() => tools.bubble.bubbleDraft() === PLUM);
  expect(row(PLUM)).toBeNull();
});

test('a first question tried again from the list goes back into the box when it fails after another chat was opened', async () => {
  const tools = await open();
  const first = hold('/send');
  await askedAndOpenedAgain(tools);
  first();
  await eventually(() => Boolean(named('Try again')));
  await rest(100);
  const second = hold('/send');
  press(named('Try again'));
  await eventually(() => Boolean(find('.chat-turn-pending')));
  await rest(100);
  await tools.earlier();
  expect(tools.bubble.bubbleDraft()).toBe('');
  second();
  await eventually(() => tools.bubble.bubbleDraft() === PLUM);
});

test('a question that finds its chat answering another one goes back into the box', async () => {
  const { bubble, ask, earlier } = await open();
  const { setQuote } = await import('../src/ui/window-chat');
  await earlier();
  let sorted!: (answer: Response) => void;
  capture = () => new Promise<Response>((resolve) => { sorted = resolve; }) as never;
  await ask(PLUM);
  await eventually(() => Boolean(sorted));
  press(named('New chat'));
  await earlier();
  const release = hold('/send');
  setQuote('A line');
  await ask('And who pays?');
  await eventually(() => Boolean(find('.chat-turn-pending')));
  await rest(100);
  sorted(Response.json({ kind: 'ask' }));
  await eventually(() => bubble.bubbleDraft() === PLUM);
  release();
  await eventually(() => sent.length === 1);
  expect(sent[0]!.question).toContain('And who pays?');
});

test('a failed question of a chat in the list waits there', async () => {
  const { bubble, ask, earlier } = await open();
  await earlier();
  await ask('And who helps?');
  await eventually(() => sent.length === 1 && Boolean(named('Try again')));
  press(named('New chat'));
  await eventually(() => !words().includes('And who helps?'));
  expect(bubble.bubbleDraft()).toBe('');
  await earlier();
  await eventually(() => words().includes('And who helps?'));
});

test('a note that is asked instead goes to the chat it was in, also when another was opened meanwhile', async () => {
  const { ask, earlier } = await open();
  capture = () => Response.json({ kind: 'note', record: { id: 'n1', collectionId: 'notes', title: 'Lantern paper is red' } });
  await ask('Lantern paper is red');
  await eventually(() => Boolean(named('Ask it instead')));
  const release = hold('/undo-new');
  press(named('Ask it instead'));
  await eventually(() => !named('Ask it instead'));
  // Nothing else can be sent into this chat meanwhile.
  expect(named('Undo')).toBeUndefined();
  await earlier();
  release();
  await eventually(() => sent.length === 1);
  expect(sent[0]).toMatchObject({ chat: NEW, question: 'Lantern paper is red', model: 'first' });
});

test('a question never goes to a model chosen after it was sent', async () => {
  const { client, ask } = await open();
  const release = hold('/api/mind/capture');
  await ask('What is left?');
  await rest(60);
  settings = asks('second');
  await client.invalidateQueries({ queryKey: ['settings'] });
  await eventually(() => Boolean(named('Model: Second, Cloud. Change')));
  release();
  await eventually(() => words().includes('What is left?') && Boolean(named('Try again')));
  expect(sent.length).toBe(0);
});

test('words that go back into the box after a note was asked instead leave the quote behind', async () => {
  const { bubble, client, ask, earlier } = await open();
  const [{ setQuote }, { chatQuery }] = await Promise.all([import('../src/ui/window-chat'), import('../src/ui/chat-api')]);
  await earlier();
  setQuote('The zebrafinch costs 900');
  await ask('Why so much?');
  await eventually(() => sent.length === 1 && Boolean(named('Save it instead')));
  capture = () => Response.json({ kind: 'note', record: { id: 'n1', collectionId: 'notes', title: 'Why so much?' } });
  press(named('Save it instead'));
  await eventually(() => Boolean(named('Ask it instead')));
  const release = hold('/undo-new');
  // What this chat may read is not known at the press, so nothing is sent.
  client.removeQueries({ queryKey: chatQuery(OLD).queryKey });
  press(named('Ask it instead'));
  press(named('New chat'));
  release();
  await eventually(() => bubble.bubbleDraft().includes('Why so much?'));
  expect(bubble.bubbleDraft()).toBe('Why so much?');
  expect(sent.length).toBe(1);
});

test('a zip that fails says so after another chat was opened', async () => {
  const { bubble, earlier } = await open();
  const { toast } = await import('@tuturuuu/ui/sonner');
  const said = () => JSON.stringify(toast.getHistory());
  const release = hold('/api/mind/sources/upload');
  await addZips('harbour-plan.zip', 'garden-plan.zip');
  await eventually(() => words().includes('harbour-plan.zip'));
  await earlier();
  release();
  await eventually(() => said().includes('harbour-plan.zip') && said().includes('garden-plan.zip'));
  expect(words()).not.toContain('garden-plan.zip');
});

test('the name of a zip that failed is no question', async () => {
  const { bubble, earlier } = await open();
  await addZips('museum-plan.zip');
  await eventually(() => words().includes('museum-plan.zip') && !find('.typing-dots'));
  await rest(80);
  await earlier();
  expect(bubble.bubbleDraft()).toBe('');
});

test('a file that could not be saved goes back into the box as a file, and its name is no question', async () => {
  const { bubble, earlier } = await open();
  choose('museum-plan.txt');
  await eventually(() => bubble.bubbleFiles().length === 1 && find('button.chat-submit')?.hasAttribute('disabled') === false);
  fire(find('form'), 'submit');
  await eventually(() => Boolean(named('Check and send again')) && words().includes('museum-plan.txt'));
  expect(bubble.bubbleFiles()).toEqual([]);
  await earlier();
  expect(bubble.bubbleDraft()).toBe('');
  expect(bubble.bubbleFiles().map(({ name }) => name)).toEqual(['museum-plan.txt']);
  bubble.setBubbleFiles([]);
});

test('letters are no shortcuts of the page behind the large chat', async () => {
  const { useHotkey } = await import('@tanstack/react-hotkeys');
  let added = 0;
  function Page() { useHotkey('N', () => { added++; }, { ignoreInputs: true }); return null; }
  await open({ behind: <Page /> });
  const type = (target: Element | null | undefined) => fire(target, 'keydown', { key: 'n', code: 'KeyN' });
  type(named('Make small'));
  type(doc.body);
  expect(added).toBe(0);
  press(named('Make small'));
  await eventually(() => Boolean(find('.chat-window')));
  type(named('Enlarge'));
  expect(added).toBe(1);
});

/** A browser asks who listens to the whole page first. This page asks them last, so the test does it. */
let early: Set<EventListener> | undefined;
const escape = (target: Element | null | undefined) => {
  for (const listener of early!) target!.addEventListener('keydown', listener, { once: true });
  return fire(target, 'keydown', { key: 'Escape', code: 'Escape' });
};
async function overRecord(close: () => void) {
  const { RecordFrame } = await import('../src/ui/components/record-frame');
  const native = globalThis.CustomEvent;
  // The frame sends events of its own, which have to be this page's.
  globalThis.CustomEvent = (page as unknown as { CustomEvent: typeof CustomEvent }).CustomEvent;
  const listeners = early = new Set<EventListener>();
  const { addEventListener, removeEventListener } = doc;
  Object.assign(doc, {
    addEventListener(name: string, listener: EventListener, how?: { capture?: boolean } | boolean) {
      if (name === 'keydown' && (how === true || (how as { capture?: boolean } | undefined)?.capture)) listeners.add(listener);
      else addEventListener.call(doc, name, listener, how);
    },
    removeEventListener(name: string, listener: EventListener, how?: { capture?: boolean } | boolean) {
      if (!listeners.delete(listener)) removeEventListener.call(doc, name, listener, how);
    },
  });
  await open({ behind: <RecordFrame onClose={close}>Lantern plan</RecordFrame> });
  const end = stop!;
  stop = async () => { await end(); globalThis.CustomEvent = native; Object.assign(doc, { addEventListener, removeEventListener }); };
}

test('Escape over a record makes the chat small and leaves the record, wherever the keyboard is', async () => {
  let closed = 0;
  await overRecord(() => { closed++; });
  escape(doc.body);
  await eventually(() => Boolean(find('.chat-window')));
  expect(closed).toBe(0);
  // Then the record closes as before.
  escape(doc.body);
  await eventually(() => closed === 1);
});

test('a source opens in front of the chat like records everywhere, and Escape closes it first', async () => {
  let closed = 0;
  await overRecord(() => { closed++; });
  press(row(EARLIER));
  await eventually(() => words().includes(`Answer to ${EARLIER}`));
  const chat = find('.chat-large')!;
  const cited = () => doc.querySelector('[data-record-over]');
  await eventually(() => Boolean(find('.source-card') ?? find('.answer-used')));
  // It stands below the answer, or in the list that the row opens.
  if (!find('.source-card')) press(find('.answer-used'));
  await eventually(() => Boolean(doc.querySelector('.source-card')));
  press(doc.querySelector('.source-card'));
  await eventually(() => Boolean(cited()?.textContent?.includes('Lantern plan')));
  expect(cited()!.getAttribute('data-record-frame')).toBe('near');
  for (const label of ['Window', 'Side panel']) expect([label, [...cited()!.querySelectorAll('button')].some((each) => each.getAttribute('aria-label') === label)]).toEqual([label, true]);
  press([...cited()!.querySelectorAll('button')].find((each) => each.getAttribute('aria-label') === 'Window'));
  await eventually(() => cited()?.getAttribute('data-record-frame') === 'dialog');
  (await import('../src/ui/record-mode')).setRecordSize({ mode: 'near' });
  expect(chat.closest('[inert]')).not.toBeNull();
  escape(cited());
  await eventually(() => !cited());
  expect(find('.chat-large')).not.toBeNull();
  expect(chat.closest('[inert]')).toBeNull();
  expect(closed).toBe(0);
});

test('Escape in the search over a record clears the search first', async () => {
  await overRecord(() => {});
  const search = find('.chat-large-side input') as HTMLInputElement;
  // React does not hear this page's input events, so its own handler is called.
  const props = Object.entries(search).find(([key]) => key.startsWith('__reactProps'))![1] as unknown as { onChange(event: object): void };
  Object.assign(search, { attachEvent() {}, detachEvent() {} });
  fire(search, 'focusin');
  props.onChange({ target: { value: 'plum' } });
  await eventually(() => search.hasAttribute('value') || search.value === 'plum');
  escape(search);
  await rest(400);
  expect(find('.chat-large')).not.toBeNull();
});

test('records asked for on the map bring the large chat back to its corner', async () => {
  const { bubble } = await open();
  const ask = await import('../src/ui/graph-ask');
  ask.openMap(false);
  try {
    ask.showOnMap([{ id: 'r1', collectionId: 'plans', title: 'Lantern plan', linked: false }]);
    expect(bubble.isLarge()).toBe(false);
    expect(bubble.bubbleOpen()).toBe(true);
    expect(ask.graphAsk()?.one).toBe(true);
  } finally { ask.closeMap(); }
});

test('on a narrow screen the open list keeps the conversation under it out of reach', async () => {
  await open({ width: 390 });
  const out = () => [...find('.chat-large')!.children].filter((part) => part.hasAttribute('inert')).map((part) => part.className);
  expect(out()).toEqual([]);
  press(named('Earlier chats'));
  await eventually(() => Boolean(row(EARLIER)));
  expect(out()).toContain('chat-stage');
  expect(out()).toContain('chat-window-write');
  expect(find('.chat-large-side')!.hasAttribute('inert')).toBe(false);
  press(row(EARLIER));
  await eventually(() => words().includes(`Answer to ${EARLIER}`));
  expect(out()).toEqual([]);
});
