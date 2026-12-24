import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import type { ChatThread } from '../src/chat/types';
import { browserPage, eventually, rest } from './browser-page';

const DAY = 86_400_000;
const now = Date.now();
const chat = (id: string, title: string, updatedAt: number, pinned = false): ChatThread =>
  ({ id, title, pinned, scope: { kind: 'all' }, provider: 'fixture', model: 'small', createdAt: 1, updatedAt });
let stored: ChatThread[] = [];
let refuse = false;
/** Chats in which Lumen writes an answer that this window does not watch. */
let writing: string[] = [];
let askProvider: string | null = 'here';
let held: Promise<void> | undefined;
const calls: { method: string; path: string; body?: unknown }[] = [];
const page = browserPage(async (url, init) => {
  const path = String(url).split('?')[0]!;
  const method = init?.method ?? 'GET';
  if (path === '/api/settings') return Response.json({ values: { 'default.ask.provider': askProvider } });
  if (path === '/api/chat' && method === 'GET') return Response.json(stored);
  if (path === '/api/answers') return Response.json(writing.map((chat) => ({ chat, state: 'writing' })));
  const found = stored.find(({ id }) => path === `/api/chat/${id}`);
  const named = stored.find(({ id }) => path === `/api/chat/${id}/title`);
  if (named) {
    const { title } = named;
    calls.push({ method, path, body: JSON.parse(String(init!.body)) });
    await held;
    const written = named.title === title;
    return Response.json({ thread: written ? Object.assign(named, { title: 'Beds and hours' }) : named, written });
  }
  if (!found) return Response.json({ error: 'not_found' }, { status: 404 });
  if (method !== 'GET') calls.push({ method, path, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
  if (refuse) return Response.json({ error: 'invalid_request' }, { status: 400 });
  if (method === 'DELETE') { stored = stored.filter((item) => item !== found); return Response.json({ ok: true }); }
  if (method === 'PATCH') Object.assign(found, JSON.parse(String(init!.body)));
  return Response.json(method === 'PATCH' ? found : { thread: found, turns: [], studio: [], usage: { requests: 0 } });
});
// Menus and dialogs also need these two of the page.
const before = ['CustomEvent', 'NodeFilter'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
beforeAll(() => {
  const { CustomEvent } = page as unknown as { CustomEvent: unknown };
  for (const [name, value] of Object.entries({ CustomEvent, NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 } })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
});
afterAll(() => { for (const [name, found] of before) if (found) Object.defineProperty(globalThis, name, found); else Reflect.deleteProperty(globalThis, name); });
let stop: (() => Promise<void>) | undefined;
afterEach(async () => { await stop?.(); stop = undefined; });

async function list(chats: ChatThread[], query = '') {
  stored = chats; refuse = false; calls.length = 0;
  const [{ createRoot }, queries, router, { ThreadList }, { ChatDialogs }, { I18nProvider }, { TooltipProvider }, { toast }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/chat-list'),
    import('../src/ui/components/chat-thread-actions'), import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('@tuturuuu/ui/sonner'),
  ]);
  const { askForChat } = await import('../src/ui/chat-actions');
  const client = new queries.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const picked: string[] = [];
  const routes = router.createRouter({ history: router.createMemoryHistory(), routeTree: router.createRootRoute({
    component: () => <><ThreadList query={query} onNavigate={() => {}} onPick={(id) => picked.push(id)} /><ChatDialogs /></>,
  }) });
  const root = page.document.getElementById('root')! as unknown as HTMLElement;
  const app = createRoot(root);
  app.render(<I18nProvider><queries.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></queries.QueryClientProvider></I18nProvider>);
  stop = async () => { askForChat(); app.unmount(); await rest(); client.clear(); };
  const send = (target: unknown, type: string, more = {}) => {
    const event = Object.assign(new page.Event(type, { bubbles: true, cancelable: true }), more);
    (target as { dispatchEvent: (event: Event) => boolean }).dispatchEvent(event);
    return event.defaultPrevented;
  };
  const row = (name: string) => [...root.querySelectorAll('li')].find((item) => item.textContent === name)!;
  const opener = (name: string) => row(name).querySelector('button')!;
  const field = () => root.querySelector<HTMLInputElement>('input[aria-label="Chat name"]');
  const entries = () => [...page.document.querySelectorAll('[role="menuitem"]')];
  // This page has no typing that React hears.
  const write = (value: string) => {
    const input = field()! as unknown as Record<string, { onChange: (event: object) => void }>;
    input[Object.keys(input).find((key) => key.startsWith('__reactProps'))!]!.onChange({ target: { value } });
  };
  const choose = async (name: string) => {
    send(entries().find((entry) => entry.textContent === name), 'click');
    await eventually(() => !entries().length);
    await rest();
  };
  const groups = () => [...root.querySelectorAll('section')].map((section) => [section.querySelector('h2')!.textContent, ...[...section.querySelectorAll('li')].map((item) => item.textContent)]);
  await eventually(() => root.querySelectorAll('li').length === (query ? chats : chats.filter((item) => !item.archived)).length && (chats.length === 0 || Boolean(root.querySelector('li, button'))));
  const refetch = () => client.invalidateQueries({ queryKey: ['chats'] });
  return { root, refetch, send, row, opener, field, entries, write, choose, groups, picked, notices: () => toast.getToasts() as { title?: unknown; description?: unknown; action?: { label: string; onClick: () => void } }[] };
}

test('pinned chats stand on top and go by last use, as do the others', async () => {
  const { chatGroups } = await import('../src/ui/lib/chat-groups');
  const at = new Date(2026, 4, 20, 12);
  const day = at.getTime();
  const groups = chatGroups([chat('a', '', day), chat('b', '', day - 40 * DAY, true), chat('c', '', day - DAY), chat('d', '', day - 2 * DAY, true), chat('e', '', day + 1)], 'en', at);
  expect(groups.map(({ name, items }) => [name, items.map(({ id }) => id)])).toEqual([['pinned', ['d', 'b']], ['today', ['e', 'a']], ['yesterday', ['c']]]);
});

test('a right-click on a chat opens the menu of its button, and pinning moves it to the top', async () => {
  const at = await list([chat('one', 'Harbour', now), chat('two', 'Lantern', now - 1)]);
  expect(at.groups()).toEqual([['Today', 'Harbour', 'Lantern']]);
  expect(at.row('Lantern').querySelector('.chat-row-menu')!.getAttribute('aria-label')).toBe('Chat actions: Lantern');
  expect(at.send(at.opener('Lantern'), 'contextmenu')).toBe(true);
  await eventually(() => at.entries().length > 4);
  expect(at.entries().map((entry) => entry.textContent)).toEqual(['Rename chat', 'New title', 'Pin chat', 'Archive', 'Export JSON', 'Delete']);
  expect(at.picked).toEqual([]);
  await at.choose('Pin chat');
  await eventually(() => at.groups().length === 2);
  expect(at.groups()).toEqual([['Pinned', 'Lantern'], ['Today', 'Harbour']]);
  expect(calls).toEqual([{ method: 'PATCH', path: '/api/chat/two', body: { pinned: true } }]);
});

test('the order waits while a menu is open, so its row stays under the pointer', async () => {
  const at = await list([chat('one', 'Harbour', now), chat('two', 'Lantern', now - 1), chat('three', 'Ferry', now - 2)]);
  at.send(at.opener('Lantern'), 'contextmenu');
  await eventually(() => at.entries().length > 4);
  stored = [chat('three', 'Ferry timetable', now + 5), chat('one', 'Harbour', now), chat('two', 'Lantern', now - 1)];
  await at.refetch();
  // A new name shows at once.
  await eventually(() => Boolean(at.row('Ferry timetable')));
  expect(at.groups()).toEqual([['Today', 'Harbour', 'Lantern', 'Ferry timetable']]);
  await at.choose('Pin chat');
  await eventually(() => at.groups().length === 2);
  expect(at.groups()).toEqual([['Pinned', 'Lantern'], ['Today', 'Ferry timetable', 'Harbour']]);
});

test('while a menu is open its chats stand there, and nothing says that there are none', async () => {
  const at = await list([chat('one', 'Harbour', now)]);
  at.send(at.opener('Harbour'), 'contextmenu');
  await eventually(() => at.entries().length > 4);
  stored = [];
  await at.refetch();
  await rest();
  expect(at.groups()).toEqual([['Today', 'Harbour']]);
  expect(at.root.textContent).not.toContain('No chats yet');
  at.send(page.document, 'keydown', { key: 'Escape' });
  await eventually(() => at.groups().length === 0);
  expect(at.root.textContent).toContain('No chats yet');
});

test('a name is changed where it stands: Enter saves, Escape and an empty name keep the old one', async () => {
  const at = await list([chat('one', 'Harbour', now)]);
  const names = () => calls.map(({ body }) => (body as { title: string }).title);
  expect(at.send(at.opener('Harbour'), 'keydown', { key: 'F2' })).toBe(true);
  await eventually(() => Boolean(at.field()));
  expect(at.field()!.value).toBe('Harbour');
  at.write('Old harbour');
  await eventually(() => at.field()!.value === 'Old harbour');
  // Enter that ends the composing of a letter does not save.
  at.send(at.field(), 'keydown', { key: 'Enter', isComposing: true });
  at.send(at.field(), 'keydown', { key: 'Enter', keyCode: 229 });
  await rest();
  expect(at.field()).toBeTruthy();
  expect(names()).toEqual([]);
  at.send(at.field(), 'keydown', { key: 'Enter' });
  await eventually(() => Boolean(at.row('Old harbour')) && !at.field());
  await eventually(() => names().length === 1);
  expect(names()).toEqual(['Old harbour']);

  for (const [value, key] of [['Something else', 'Escape'], ['   ', 'Enter'], ['Old harbour', 'Enter']] as const) {
    at.send(at.opener('Old harbour'), 'dblclick');
    await eventually(() => Boolean(at.field()));
    at.write(value);
    await eventually(() => at.field()!.value === value);
    at.send(at.field(), 'keydown', { key });
    await eventually(() => !at.field());
    expect(at.row('Old harbour')).toBeTruthy();
  }
  await rest();
  expect(names()).toHaveLength(1);

  // The menu leads to the same field, and a name that cannot be saved goes back.
  at.send(at.opener('Old harbour'), 'contextmenu');
  await eventually(() => at.entries().length > 0);
  await at.choose('Rename chat');
  await eventually(() => Boolean(at.field()));
  refuse = true;
  at.write('Refused');
  await eventually(() => at.field()!.value === 'Refused');
  at.send(at.field(), 'keydown', { key: 'Enter' });
  await eventually(() => calls.length === 2);
  await eventually(() => Boolean(at.row('Old harbour')));
  expect(at.row('Refused')).toBeUndefined();
});

test('a chat is deleted from the list only after a question that names it', async () => {
  const at = await list([chat('one', 'Harbour', now), chat('two', 'Lantern', now - 1)]);
  at.send(at.opener('Lantern'), 'contextmenu');
  await eventually(() => at.entries().length > 0);
  await at.choose('Delete');
  const dialog = () => page.document.querySelector('[role="dialog"]');
  await eventually(() => Boolean(dialog()));
  expect(dialog()!.textContent).toContain('Lantern');
  await rest(100);
  expect(dialog()!.textContent).not.toContain('still being written');
  expect(calls).toEqual([]);
  at.send([...dialog()!.querySelectorAll('button')].find((button) => button.textContent === 'Delete'), 'click');
  await eventually(() => !at.row('Lantern'));
  expect(calls).toEqual([{ method: 'DELETE', path: '/api/chat/two' }]);
  expect(at.groups()).toEqual([['Today', 'Harbour']]);
});

test('a new title is offered only while a model may be asked', async () => {
  askProvider = 'off';
  try {
    const at = await list([chat('one', 'Harbour', now)]);
    at.send(at.opener('Harbour'), 'contextmenu');
    await eventually(() => at.entries().length > 0);
    await rest(100);
    expect(at.entries().map((entry) => entry.textContent)).toEqual(['Rename chat', 'Pin chat', 'Archive', 'Export JSON', 'Delete']);
  } finally { askProvider = 'here'; }
});

test('a new title comes with the old one one click away, unless the chat was named by hand since', async () => {
  const at = await list([chat('one', 'Harbour', now)]);
  const shown = () => at.notices().find(({ title }) => title === 'The chat has a new title');
  const again = async (name: string) => {
    at.send(at.opener(name), 'contextmenu');
    await eventually(() => at.entries().length > 4);
    await at.choose('New title');
    await eventually(() => Boolean(at.row('Beds and hours') && shown()));
  };
  await again('Harbour');
  expect(calls).toEqual([{ method: 'POST', path: '/api/chat/one/title', body: { locale: 'en', provider: 'fixture', model: 'small' } }]);
  expect(shown()).toMatchObject({ description: 'Beds and hours', action: { label: 'Undo' } });
  shown()!.action!.onClick();
  await eventually(() => Boolean(at.row('Harbour')));
  expect(calls.at(-1)).toEqual({ method: 'PATCH', path: '/api/chat/one', body: { title: 'Harbour' } });

  await again('Harbour');
  at.send(at.opener('Beds and hours'), 'dblclick');
  await eventually(() => Boolean(at.field()));
  at.write('My own name');
  await eventually(() => at.field()!.value === 'My own name');
  at.send(at.field(), 'keydown', { key: 'Enter' });
  await eventually(() => Boolean(at.row('My own name')) && calls.length === 4);
  shown()!.action!.onClick();
  await rest();
  expect(calls).toHaveLength(4);
  expect(at.row('My own name')).toBeTruthy();

  // Typed while the model reads: that name stays, and no notice offers to undo it.
  let release = () => {};
  held = new Promise((done) => { release = done; });
  at.send(at.opener('My own name'), 'contextmenu');
  await eventually(() => at.entries().length > 4);
  await at.choose('New title');
  await eventually(() => calls.length === 5);
  at.send(at.opener('My own name'), 'dblclick');
  await eventually(() => Boolean(at.field()));
  at.write('Typed meanwhile');
  await eventually(() => at.field()!.value === 'Typed meanwhile');
  at.send(at.field(), 'keydown', { key: 'Enter' });
  await eventually(() => Boolean(at.row('Typed meanwhile')) && calls.length === 6);
  release();
  held = undefined;
  await eventually(() => !at.notices().some(({ title }) => title === 'Reading the chat for a new title'));
  expect(shown()).toBeUndefined();
  expect(at.row('Typed meanwhile')).toBeTruthy();

  // The same in another window, which this one has not heard of: its name shows, and nothing here can undo it.
  held = new Promise((done) => { release = done; });
  at.send(at.opener('Typed meanwhile'), 'contextmenu');
  await eventually(() => at.entries().length > 4);
  await at.choose('New title');
  await eventually(() => calls.length === 7);
  stored[0]!.title = 'Typed elsewhere';
  release();
  held = undefined;
  await eventually(() => Boolean(at.row('Typed elsewhere')) && !at.notices().some(({ title }) => title === 'Reading the chat for a new title'));
  expect(shown()).toBeUndefined();
});

test('the question before a chat is deleted says that an answer is being written, also one that no window watches', async () => {
  writing = ['two'];
  try {
    const at = await list([chat('one', 'Harbour', now), chat('two', 'Lantern', now - 1)]);
    at.send(at.opener('Lantern'), 'contextmenu');
    await eventually(() => at.entries().length > 0);
    await at.choose('Delete');
    await eventually(() => page.document.querySelector('[role="dialog"]')?.textContent?.includes('An answer is still being written in this chat.') === true);
    expect(calls).toEqual([]);
  } finally { writing = []; }
});

test('an archived chat with an answer nobody has read can be found from the list, and its mark goes with it', async () => {
  const { chatSession, forgetUnread, unreadNow } = await import('../src/ui/components/conversation-session');
  const at = await list([chat('one', 'Harbour', now), { ...chat('two', 'Lantern', now - 1), archived: true }]);
  const archive = () => [...at.root.querySelectorAll('button')].find((button) => button.textContent!.startsWith('Archived chats'))!;
  try {
    expect(archive().textContent).toBe('Archived chats1');
    chatSession('two').foundUnread();
    await eventually(() => archive().textContent!.includes('New reply') && Boolean(archive().querySelector('.bg-info')));
    at.send(archive(), 'click');
    await eventually(() => Boolean(at.row('Lantern · New reply')));
    at.send(at.opener('Lantern · New reply'), 'contextmenu');
    await eventually(() => at.entries().length > 0);
    await at.choose('Delete');
    await eventually(() => Boolean(page.document.querySelector('[role="dialog"]')));
    at.send([...page.document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent === 'Delete'), 'click');
    await eventually(() => !unreadNow().has('two'));
  } finally { forgetUnread(['two']); chatSession('two').drop(); }
});

test('an archived chat leaves the list at once, waits in a view of its own and is one press away from coming back', async () => {
  const at = await list([chat('one', 'Harbour', now), chat('two', 'Lantern', now - 1, true)]);
  const press = (name: string) => at.send([...at.root.querySelectorAll('button')].find((button) => (button.getAttribute('aria-label') ?? button.textContent)!.startsWith(name)), 'click');
  const told = () => at.notices().find(({ title }) => title === 'Chat archived');
  const archive = async () => {
    at.send(at.opener('Lantern'), 'contextmenu');
    await eventually(() => at.entries().length > 4);
    await at.choose('Archive');
    await eventually(() => !at.row('Lantern') && Boolean(told()));
  };
  await archive();
  expect(calls).toEqual([{ method: 'PATCH', path: '/api/chat/two', body: { archived: true } }]);
  expect(at.groups()).toEqual([['Today', 'Harbour']]);
  expect(told()).toMatchObject({ description: 'Lantern', action: { label: 'Undo' } });
  told()!.action!.onClick();
  await eventually(() => at.groups().length === 2);
  expect(at.groups()).toEqual([['Pinned', 'Lantern'], ['Today', 'Harbour']]);

  await archive();
  press('Archived chats');
  await eventually(() => Boolean(at.row('Lantern')));
  expect(at.groups()).toEqual([['Today', 'Lantern']]);
  at.send(at.row('Lantern'), 'focusin');
  await eventually(() => Boolean(at.row('Lantern').querySelector('.chat-row-back')));
  press('Bring back to the list: Lantern');
  await eventually(() => at.groups().length === 2);
  expect(at.groups()).toEqual([['Pinned', 'Lantern'], ['Today', 'Harbour']]);
  expect(calls.map(({ body }) => body)).toEqual([{ archived: true }, { archived: false }, { archived: true }, { archived: false }]);
  // The next one leaves the list as the first did, and the view stays closed.
  await archive();
  expect(at.groups()).toEqual([['Today', 'Harbour']]);
});

test('a search shows archived chats among the others and says so', async () => {
  const at = await list([chat('one', 'Harbour', now), { ...chat('two', 'Harbour beds', now - 1), archived: true }], 'harbour');
  expect(at.groups()).toEqual([['Today', 'Harbour', 'Harbour bedsArchived']]);
});
