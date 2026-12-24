import { afterEach, expect, test } from 'bun:test';
import type { ChatDetail } from '../src/chat/types';
import { browserPage, clearWindow, eventually, rest } from './browser-page';
import { pageKeyboard } from './page-keyboard';

const turn = (id: string) => ({ id, question: `Question ${id}`, answer: 'An answer.', provider: 'fixture', model: 'small', sources: [], createdAt: 1 });
const chatOf = (id: string, title: string): ChatDetail => ({
  studio: [], usage: { requests: 0 } as ChatDetail['usage'], turns: [turn(`${id}-1`)],
  thread: { id, title, pinned: false, scope: { kind: 'all' }, provider: 'fixture', model: 'small', createdAt: 1, updatedAt: 1 },
});
const FIRST = chatOf('keyboard-first', 'Lantern workshop');
const SECOND = chatOf('keyboard-second', 'Harbour library');

const page = browserPage(async (url) => {
  const path = String(url).split('?')[0];
  return path === '/api/chat' ? Response.json([]) : Response.json({ error: 'not_found' }, { status: 404 });
});
const doc = page.document as unknown as Document;
const { keys, use, type } = pageKeyboard(page);
let stop: (() => Promise<void>) | undefined;
afterEach(async () => { await stop?.(); stop = undefined; });
const add = (html: string) => { const box = doc.createElement('div'); box.innerHTML = html; const made = box.firstElementChild!; doc.body.append(made); return made; };

async function show(what: 'page' | 'window') {
  const restore = use();
  const [{ createRoot }, { createElement, useSyncExternalStore }, query, router, { ChatThreadView }, { CaptureBubble }, { I18nProvider }, { TooltipProvider }, bubble] = await Promise.all([
    import('react-dom/client'), import('react'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/chat-thread'), import('../src/ui/components/capture-bubble'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(['collections'], []);
  client.setQueryData(['meta'], { providers: [] });
  let detail = FIRST;
  let told = () => {};
  const Page = () => {
    const now = useSyncExternalStore((notify) => { told = notify; return () => {}; }, () => detail);
    return createElement(ChatThreadView, { key: now.thread.id, detail: now });
  };
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: what === 'page' ? Page : CaptureBubble }), history: router.createMemoryHistory() });
  const root = doc.getElementById('root')!;
  const app = createRoot(root);
  const outside = add('<input aria-label="Find chats">');
  const button = add('<button>Beside</button>');
  stop = async () => {
    app.unmount();
    await rest();
    outside.remove(); button.remove();
    for (const layer of doc.querySelectorAll('[data-test-layer]')) layer.remove();
    await clearWindow(FIRST.thread.id);
    client.clear();
    restore();
  };
  const draw = () => app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  const box = () => root.querySelector('.chat-composer textarea, .chat-window-write textarea')!;
  return { draw, box, root, outside, button, bubble, open: (next: ChatDetail) => { detail = next; told(); } };
}
const ready = (root: Element) => eventually(() => Boolean(root.querySelector('.chat-composer textarea')));

test('a chat that opens has the cursor in its box, nothing scrolls, and the page is named', async () => {
  const { draw, box, root, open } = await show('page');
  draw();
  await ready(root);
  await eventually(() => keys.active === box());
  await eventually(() => [...root.querySelectorAll('[role="status"]')].some((item) => item.textContent === 'Chat: Lantern workshop'));
  // Another chat from the list: the link that was pressed has the keyboard.
  const first = box();
  open(SECOND);
  await eventually(() => box() !== first && keys.active === box());
  expect(keys.moved.length).toBe(2);
  expect(keys.moved.every((options) => options?.preventScroll)).toBe(true);
});

test('a chat that opens leaves the keyboard to the search, a dialog, and a touch screen', async () => {
  for (const [why, before] of Object.entries({
    search: (outside: Element) => { keys.active = outside; },
    dialog: () => { add('<div role="dialog" data-state="open" data-test-layer></div>'); },
    touch: () => { keys.hover = false; },
  })) {
    const { draw, box, root, outside } = await show('page');
    before(outside);
    draw();
    await ready(root);
    await rest(80);
    expect([why, keys.active === box()]).toEqual([why, false]);
    await stop!();
    stop = undefined;
  }
});

test('while somebody speaks, the box takes nothing', async () => {
  const [{ dictate, dropSpoken }, { Dictation }] = await Promise.all([import('../src/ui/spoken'), import('../src/ui/dictation')]);
  const speech = new Dictation((options) => { queueMicrotask(options.onStart); return { stop() {}, discard() {} }; });
  const bar = speech.bar();
  try {
    const { draw, box, root, button } = await show('page');
    dictate(FIRST.thread.id, 'cohere-transcribe-2-nano', speech);
    draw();
    await ready(root);
    await rest(80);
    type('a', button);
    expect([speech.current()?.name, keys.active === box()]).toEqual(['recording', false]);
    dropSpoken(FIRST.thread.id);
    type('a', button);
    expect(keys.active).toBe(box());
  } finally {
    dropSpoken(FIRST.thread.id);
    bar();
  }
});

test('a letter typed beside the box lands in it, and everything else keeps its key', async () => {
  const { draw, box, root, outside, button } = await show('page');
  draw();
  await ready(root);
  await eventually(() => keys.active === box());
  const from = (target: Element, key: string, more?: Partial<KeyboardEvent>) => { keys.active = target; type(key, target, more); return keys.active === box(); };
  expect(from(doc.body, 'h')).toBe(true);
  expect(from(button, 'đ')).toBe(true);
  // Space and Enter press a button, and arrows scroll.
  for (const key of [' ', 'Enter', 'Tab', 'Escape', 'ArrowUp']) expect([key, from(button, key)]).toEqual([key, false]);
  for (const held of ['metaKey', 'ctrlKey', 'altKey', 'defaultPrevented', 'isComposing'] as const) expect([held, from(doc.body, 'c', { [held]: true })]).toEqual([held, false]);
  expect(from(outside, 'h')).toBe(false);
  for (const role of ['combobox', 'application', 'menu']) {
    const taker = add(`<div role="${role}" data-test-layer><button>In it</button></div>`);
    expect([role, from(taker.firstElementChild!, 'h')]).toEqual([role, false]);
    taker.remove();
  }
  keys.chosen = 'selected words';
  expect(from(doc.body, 'h')).toBe(false);
  keys.chosen = '';
  const menu = add('<div role="menu" data-state="open" data-test-layer></div>');
  expect(from(doc.body, 'h')).toBe(false);
  menu.remove();
  expect(from(doc.body, 'h')).toBe(true);
});

test('after a dialog or a picker the cursor is in the box, but a menu in a message leaves it there', async () => {
  const { draw, box, root, button, outside } = await show('page');
  draw();
  await ready(root);
  await eventually(() => keys.active === box());
  /** What one of them does: it gives the keyboard back to what opened it, once it is gone. */
  const close = async (html: string, opener: Element) => { keys.active = null; const layer = add(html); await rest(); layer.remove(); setTimeout(() => { keys.active = opener; }); await rest(60); return keys.active === box(); };
  const dialog = '<div role="dialog" data-state="open" data-test-layer></div>';
  const menu = '<div data-radix-popper-content-wrapper data-test-layer><div role="menu" data-state="open"></div></div>';
  const inMessage = root.querySelector('[data-chat-viewport] button')!;
  expect(inMessage).toBeTruthy();
  expect(await close(dialog, button)).toBe(true);
  expect(await close(menu, button)).toBe(true);
  expect(await close(dialog, inMessage)).toBe(true);
  expect(await close(menu, inMessage)).toBe(false);
  // Somebody writes somewhere else, or one dialog leads to the next.
  expect(await close(dialog, outside)).toBe(false);
  add(dialog);
  expect(await close(menu, button)).toBe(false);
});

test('after a source is read the cursor is on what opened it, or in the box when that is gone', async () => {
  const { draw, box, root, button } = await show('page');
  draw();
  await ready(root);
  await eventually(() => keys.active === box());
  const read = async (back: Element | null) => {
    keys.active = null;
    const layer = add('<div role="dialog" data-state="open" data-record-frame="dialog" data-record-over data-test-layer></div>');
    await rest();
    layer.remove();
    keys.active = back;
    await rest(60);
    return keys.active;
  };
  expect(await read(button)).toBe(button);
  expect(await read(null)).toBe(box());
});

test('the small window has the cursor each time it is asked for, and leaves it to the page after a dialog there', async () => {
  const { draw, box, root, button, bubble } = await show('window');
  draw();
  await eventually(() => Boolean(root.querySelector('button')));
  bubble.openSmall();
  await eventually(() => Boolean(box()) && keys.active === box());
  keys.active = button;
  bubble.openBubble();
  await eventually(() => keys.active === box());
  const close = async (opener: Element) => { keys.active = null; const layer = add('<div role="menu" data-state="open" data-test-layer></div>'); await rest(); layer.remove(); keys.active = opener; await rest(60); return keys.active === box(); };
  expect(await close(button)).toBe(false);
  expect(await close(root.querySelector('.chat-window-head button')!)).toBe(true);
  bubble.closeBubble();
  await eventually(() => !box());
  keys.hover = false;
  bubble.openSmall();
  await eventually(() => Boolean(box()));
  await rest(60);
  expect(keys.active).not.toBe(box());
});

test('F2 turns the name above the open chat into a field, unless something lies over the page', async () => {
  const { draw, box, root } = await show('page');
  draw();
  await ready(root);
  const field = () => root.querySelector('input[aria-label="Chat name"]');
  let held = 0;
  const press = (more = {}) => type('F2', box(), { preventDefault() { held++; }, ...more });
  const layer = add('<div role="dialog" data-state="open" data-test-layer=""></div>');
  press();
  layer.remove();
  press({ shiftKey: true });
  await rest();
  expect(field()).toBeNull();
  press();
  await eventually(() => Boolean(field()));
  expect(held).toBe(1);
  expect((field() as HTMLInputElement).value).toBe('Lantern workshop');
});
