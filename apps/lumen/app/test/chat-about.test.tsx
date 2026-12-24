import { afterEach, expect, test } from 'bun:test';
import type { ChatDetail, ChatScope } from '../src/chat/types';
import { browserPage, clearWindow, eventually, rest } from './browser-page';

const CHAT = '7f0c6f0e-0000-4000-8000-0000000000e1';
const LIMITED = '7f0c6f0e-0000-4000-8000-0000000000e2';
const provider = { id: 'anthropic', label: 'Anthropic', defaultModel: 'first', ready: true, local: false, canAnswer: true, checking: false };
const plants = { id: 'plants', name: 'Plants', kind: 'dataset', count: 2, fields: [{ key: 'name', label: 'Name', type: 'text' }] };
const values: Record<string, unknown> = { 'default.ask.provider': 'anthropic', 'default.ask.model': 'first' };
let sent: { chat: string; question: string; page?: object; tagged?: boolean }[] = [];
let captured: string[] = [];
let made = 0;
/** The next question waits this long for its answer. */
let answering: Promise<void> | undefined;
const erased = new Set<string>();
const chat = (id: string, scope: ChatScope): ChatDetail => ({ studio: [], usage: { requests: 0 } as ChatDetail['usage'], turns: [],
  thread: { id, title: '', pinned: false, scope, provider: null, model: null, createdAt: 1, updatedAt: 1 } });
const chats: Record<string, ChatDetail> = {};

const page = browserPage(async (url, init) => {
  const path = String(url).split('?')[0]!;
  const body = () => JSON.parse(String(init!.body));
  if (path === '/api/meta') return Response.json({ providers: [provider] });
  if (path === '/api/settings') return Response.json({ values });
  if (path === '/api/collections') return Response.json([plants]);
  if ((path === '/api/records/fern' || path === '/api/records/moss') && !erased.has(path.slice(13))) { const id = path.slice(13); return Response.json({ id, collectionId: 'plants', data: { name: id === 'fern' ? 'Tall fern' : 'Moss' }, createdAt: 1, updatedAt: 1 }); }
  if (path === '/api/mind/capture') { captured.push(body().text); return Response.json({ kind: 'note', record: { id: 'n1', collectionId: 'default-notes', title: body().text } }); }
  if (path === '/api/chat' && init?.method === 'POST') { made++; return Response.json((chats[CHAT] = chat(CHAT, body().scope ?? { kind: 'all' })).thread); }
  if (path === '/api/chat') return Response.json([]);
  const [, id = '', send] = /^\/api\/chat\/([^/]+)(\/send)?$/.exec(path) ?? [];
  if (send) { sent.push({ chat: id, question: body().question, page: body().page, tagged: body().tagged }); await answering; return Response.json({ error: 'provider_down' }, { status: 503 }); }
  return chats[id] ? Response.json(chats[id]) : Response.json({ error: 'not_found' }, { status: 404 });
});
const doc = page.document as unknown as Document;
const root = () => doc.getElementById('root')!;
const words = () => root().textContent ?? '';
const fire = (target: Element | null | undefined, name: string, more: object = {}) => target!.dispatchEvent(Object.assign(new page.Event(name, { bubbles: true, cancelable: true }), more) as unknown as Event);
const named = (label: string) => [...doc.querySelectorAll('button')].find((each) => (each.getAttribute('aria-label') ?? each.textContent) === label);
const form = () => root().querySelector('.chat-window-write form');
const sendable = () => root().querySelector('button.chat-submit')?.hasAttribute('disabled') === false;

let stop: (() => Promise<void>) | undefined;
afterEach(async () => { await stop?.(); stop = undefined; });

async function open() {
  const [{ createRoot }, query, router, { CaptureBubble }, { I18nProvider }, { TooltipProvider }, bubble, window] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/capture-bubble'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'), import('../src/ui/window-chat'),
  ]);
  const proto = (page as unknown as { HTMLElement: { prototype: Record<string, unknown> } }).HTMLElement.prototype;
  const before = { getBoundingClientRect: proto.getBoundingClientRect, focus: proto.focus };
  Object.assign(proto, { getBoundingClientRect: () => ({ top: 100, bottom: 150, left: 0, right: 0, width: 0, height: 50 }), focus() {} });
  Object.assign(page, { innerHeight: 900, innerWidth: 1440 });
  sent = []; captured = []; made = 0; answering = undefined; erased.clear(); values['chat.page'] = true;
  for (const id of Object.keys(chats)) delete chats[id];
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: CaptureBubble }), history: router.createMemoryHistory() });
  const app = createRoot(root());
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  stop = async () => {
    window.newWindowChat();
    bubble.setBubbleTags([]);
    app.unmount();
    await rest();
    await clearWindow(CHAT);
    await clearWindow(LIMITED);
    client.clear();
    Object.assign(proto, before);
  };
  // A window that is drawn for the first time starts small, so it has to be there before.
  await eventually(() => Boolean(root().querySelector('button[data-stays]')));
  await rest();
  const write = async (text: string) => { bubble.setBubbleDraft(text); await eventually(() => root().querySelector('textarea')?.value === text); };
  const say = async (text: string) => { await write(text); await eventually(sendable); fire(form(), 'submit'); };
  /** Deletes a record for good, the way a window hears of it. Nothing that was read of it stays, on screen or in memory. */
  const erase = async (id: string) => {
    const { data: { name } } = await (await fetch(`/api/records/${id}`)).json();
    erased.add(id);
    const { forgetErased } = await import('../src/ui/lib/forget-erased');
    await forgetErased(client, { stamp: crypto.randomUUID(), records: [id], chats: [] });
    expect(JSON.stringify(client.getQueryCache().getAll().map(({ state }) => state.data ?? null))).not.toContain(name);
  };
  return { bubble, window, client, write, say, erase };
}

test('/new alone or with a question, and nothing else', async () => {
  const { newChatKeys, newCommand, sameTerms } = await import('../src/ui/lib/new-chat');
  expect(['/new', '  /NEW  ', '/new What grows here?', '/new\nTwo\nlines'].map(newCommand)).toEqual(['', '', 'What grows here?', 'Two\nlines']);
  expect(['/newer', 'What is /new?', '/ne', 'new', ''].map(newCommand)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  const { commandsFor } = await import('../src/ui/components/chat-commands');
  expect(['/', '/n', '/new'].map((text) => commandsFor(text).map(({ name }) => name))).toEqual([['/new'], ['/new'], ['/new']]);
  expect(['', '/new ', '/x', 'a /'].map((text) => commandsFor(text).length)).toEqual([0, 0, 0, 0]);
  // In a browser the shorter one opens a window.
  expect(newChatKeys().hotkey).toBe('Mod+Shift+O');
  Object.assign(globalThis.window, { lumenWindow: {} });
  expect(newChatKeys().hotkey).toBe('Mod+N');
  Reflect.deleteProperty(globalThis.window, 'lumenWindow');
  const terms = { words: 'a', provider: 'x', model: 'm', scope: { kind: 'all' as const } };
  expect(sameTerms(terms, { provider: 'x', model: 'm' })).toBe(true);
  expect(sameTerms(terms, { provider: 'x', model: 'other' })).toBe(false);
  expect(sameTerms({ ...terms, scope: { kind: 'collections', ids: ['plants'] } }, { provider: 'x', model: 'm' })).toBe(false);
});

test('one tagged record goes with what is linked to it, several go alone', async () => {
  const { tagsPage } = await import('../src/ui/lib/tags-page');
  expect(tagsPage([])).toBeUndefined();
  expect(tagsPage([{ type: 'record', id: 'fern' }])).toEqual({ kind: 'record', id: 'fern' });
  expect(tagsPage([{ type: 'record', id: 'fern' }, { type: 'record', id: 'moss' }, { type: 'record', id: 'fern', field: 'name' }])).toEqual({ kind: 'selected', ids: ['fern', 'moss'] });
});

test('/new begins a chat, and its words are asked there and never kept as a note', async () => {
  const o = await open();
  o.bubble.openSmall();
  await eventually(() => Boolean(form()));
  await o.write('/');
  await eventually(() => Boolean(root().querySelector('[role=listbox] [role=option]')) && words().includes('/new'));
  await o.say('/new The fern is 30 cm tall');
  await eventually(() => sent.length === 1);
  expect([sent[0]!.question, captured, made, o.bubble.bubbleDraft()]).toEqual(['The fern is 30 cm tall', [], 1, '']);
  // It failed, so its words come back when the next chat begins.
  await eventually(() => words().includes('Try again'));
  await o.say('/new');
  await eventually(() => o.bubble.bubbleDraft() === 'The fern is 30 cm tall' && !words().includes('Try again'));
  expect(sent.length).toBe(1);
}, 30_000);

test('after a limited chat the question waits for the person', async () => {
  const o = await open();
  chats[LIMITED] = chat(LIMITED, { kind: 'collections', ids: ['plants'] });
  o.bubble.openSmall();
  o.window.showChat(LIMITED);
  await eventually(() => Boolean(o.client.getQueryData(['chat', LIMITED])));
  await rest();
  await o.write('/new Who waters the moss?');
  fire(form(), 'submit');
  await eventually(() => o.bubble.bubbleDraft() === 'Who waters the moss?');
  await rest();
  expect([sent, made]).toEqual([[], 0]);
}, 30_000);

test('a chat about a record shows it, asks about it, and gives it back when that failed', async () => {
  const o = await open();
  o.window.chatAbout({ type: 'record', id: 'fern' });
  await eventually(() => Boolean(root().querySelector('.chat-large')) && words().includes('Ask about “Tall fern”') && words().includes('up to 6 records linked to it'));
  expect(sent).toEqual([]);
  await o.say('It is 30 cm tall');
  await eventually(() => sent.length === 1 && words().includes('Try again'));
  expect([sent[0]!.question, sent[0]!.page, sent[0]!.tagged, captured, o.bubble.bubbleTags()]).toEqual(['It is 30 cm tall', { kind: 'record', id: 'fern' }, true, [], []]);
  expect(words()).toContain('Asked about:Tall fern');
  o.window.newWindowChat();
  await eventually(() => o.bubble.bubbleDraft() === 'It is 30 cm tall' && Boolean(named('Remove Tall fern')));
  // Words that wait keep what they were about.
  o.window.chatAbout({ type: 'record', id: 'moss' });
  await eventually(() => Boolean(named('Remove Moss')) && Boolean(named('Remove Tall fern')));
  fire(named('Remove Tall fern'), 'click');
  await eventually(() => !named('Remove Tall fern'));
  // Deleted for good: the words do not go without it unnoticed.
  await o.erase('moss');
  await eventually(() => words().includes('This record was deleted. Remove it to send your question.') && !words().includes('Moss'));
  expect(sendable()).toBe(false);
  // Without words there is nothing to keep it for.
  o.bubble.setBubbleDraft('');
  o.bubble.forgetBubbleFiles(['moss']);
  await eventually(() => !root().querySelector('.chat-tag-row'));
}, 30_000);

test('a question whose record is deleted for good meanwhile is not asked again without it', async () => {
  const o = await open();
  let answer = () => {};
  answering = new Promise((resolve) => { answer = resolve; });
  o.window.chatAbout({ type: 'record', id: 'fern' });
  await eventually(() => Boolean(named('Remove Tall fern')));
  await o.say('How tall is it?');
  await eventually(() => sent.length === 1);
  await o.erase('fern');
  answer(); answering = undefined;
  await eventually(() => words().includes('Asked about:Deleted record') && Boolean(named('Try again')));
  expect(words()).not.toContain('Tall fern');
  fire(named('Try again'), 'click');
  await eventually(() => sent.length === 2);
  // Lumen refuses this one. The words alone are never sent.
  expect(sent[1]).toMatchObject({ question: 'How tall is it?', page: { kind: 'record', id: 'fern' }, tagged: true });
  await eventually(() => Boolean(named('Edit')));
  fire(named('Edit'), 'click');
  await eventually(() => o.bubble.bubbleDraft() === 'How tall is it?' && Boolean(named('Remove Deleted record')));
  expect(sendable()).toBe(false);
}, 30_000);

/** A chat with an answer about a record, whose question was asked again on the Chat page and failed there. */
async function failedThere(o: Awaited<ReturnType<typeof open>>, more: { untagged?: true }) {
  const { chatSession } = await import('../src/ui/components/conversation-session');
  const turn = { id: '7f0c6f0e-0000-4000-8000-0000000000e9', question: 'How tall is it?', answer: 'Very.', sources: [], provider: 'anthropic', model: 'first', usage: null, createdAt: 5, learnOnSend: false, hasLearningReceipt: false,
    activity: { mode: 'standard', steps: [], page: { kind: 'record', records: ['fern'], total: 1, asked: { kind: 'record', id: 'fern' }, tagged: true } } };
  chats[LIMITED] = { ...chat(LIMITED, { kind: 'all' }), turns: [turn as never] };
  chatSession(LIMITED).compose((state) => ({ ...state, failures: [{ id: 'x1', question: turn.question, replace: turn.id, provider: 'anthropic', model: 'first', phase: 'sending', text: '', error: undefined, ...more }] }));
  o.bubble.openSmall();
  o.window.showChat(LIMITED);
  return async (label: string) => {
    const button = () => [...root().querySelectorAll('[data-chat-failed] button')].find((each) => each.textContent === label && !each.hasAttribute('disabled'));
    await eventually(() => Boolean(button()));
    fire(button(), 'click');
  };
}
test('a question that is asked without its record on the Chat page stays without it here', async () => {
  const o = await open();
  const press = await failedThere(o, { untagged: true });
  // It fails once more, and stays without the record.
  for (const times of [1, 2]) {
    await press('Try again');
    await eventually(() => sent.length === times);
  }
  expect(sent.map(({ question, page, tagged }) => [question, page, tagged])).toEqual([1, 2].map(() => ['How tall is it?', undefined, false]));
}, 30_000);

for (const untagged of [undefined, true] as const) test(`editing it here ${untagged ? 'says nothing when it was asked without its record already' : 'says that its record stays behind'}`, async () => {
  const { toast } = await import('@tuturuuu/ui/sonner');
  const [before, said] = [toast.info, [] as string[]];
  toast.info = ((text: string) => said.push(text)) as never;
  try {
    const o = await open();
    const press = await failedThere(o, untagged ? { untagged } : {});
    await press('Edit');
    await eventually(() => o.bubble.bubbleDraft() === 'How tall is it?');
    expect([o.bubble.bubbleTags(), said]).toEqual([[], untagged ? [] : ['The record doesn’t go along from this box. To ask about it, choose “Chat about this” at the record.']]);
  } finally { toast.info = before; }
}, 30_000);

test('what stops a tagged question is said before it is sent', async () => {
  const o = await open();
  values['chat.page'] = false;
  await o.client.invalidateQueries();
  o.window.chatAbout({ type: 'record', id: 'fern' });
  await eventually(() => words().includes('is off.') && Boolean(named('Open settings')));
  await o.write('How tall?');
  await rest();
  expect(sendable()).toBe(false);
  expect(words()).not.toContain('It goes to the model with your question');
  values['chat.page'] = true;
  await o.client.invalidateQueries();
  await eventually(sendable);
  o.window.chatAbout({ type: 'record', id: 'gone' });
  await eventually(() => words().includes('This record was deleted.') && Boolean(named('Remove Deleted record')));
  expect(sendable()).toBe(false);
  fire(named('Remove Deleted record'), 'click');
  await eventually(sendable);
  chats[LIMITED] = chat(LIMITED, { kind: 'collections', ids: ['other'] });
  o.window.showChat(LIMITED);
  await eventually(() => words().includes('This chat is limited to other records. Ask about this one in a new chat.'));
  expect([sendable(), sent]).toEqual([false, []]);
}, 30_000);

test('a tag that waited is checked against the dataset that is added to', async () => {
  const o = await open();
  o.window.chatAbout({ type: 'record', id: 'fern' });
  await eventually(() => Boolean(named('Remove Tall fern')));
  o.bubble.closeBubble();
  await rest();
  o.window.addWithChat('other');
  await eventually(() => words().includes('This chat is limited to other records.'));
  await o.write('How tall is it?');
  await rest();
  expect([sendable(), made, words().includes('Goes with your question, with')]).toEqual([false, 0, false]);
  o.window.addWithChat('plants');
  await eventually(() => sendable() && words().includes('Goes with your question, with up to 6 records linked to it.'));
}, 30_000);

test('a row has a menu for its button and for a right-click, and leaves links and fields to the browser', async () => {
  const [{ createRoot }, { RecordMenus, RowMenuButton }, { I18nProvider }] = await Promise.all([import('react-dom/client'), import('../src/ui/components/record-menu'), import('../src/ui/i18n')]);
  // The menu sends events of its own, and they have to be of the kind this page knows.
  const native = [globalThis.CustomEvent, globalThis.Event] as const;
  [globalThis.CustomEvent, globalThis.Event] = [(page as unknown as typeof globalThis).CustomEvent, page.Event as unknown as typeof Event];
  const app = createRoot(root());
  app.render(<I18nProvider><RecordMenus onOpen={() => {}}><ul><li data-record-row="fern"><button type="button" className="row-title">Tall fern</button><a href="#x">link</a><RowMenuButton id="fern" title="Tall fern" /></li></ul></RecordMenus></I18nProvider>);
  stop = async () => { app.unmount(); await rest(); [globalThis.CustomEvent, globalThis.Event] = native; };
  await eventually(() => Boolean(named('Actions for Tall fern')));
  const link = new page.Event('contextmenu', { bubbles: true, cancelable: true });
  root().querySelector('a')!.dispatchEvent(link as unknown as Event);
  expect(link.defaultPrevented).toBe(false);
  const row = Object.assign(new page.Event('contextmenu', { bubbles: true, cancelable: true }), { clientX: 5, clientY: 9 });
  root().querySelector('.row-title')!.dispatchEvent(row as unknown as Event);
  expect(row.defaultPrevented).toBe(true);
  await eventually(() => (doc.body.textContent ?? '').includes('Chat about this'));
}, 30_000);
