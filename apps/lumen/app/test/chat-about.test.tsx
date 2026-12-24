import { afterEach, expect, test } from 'bun:test';
import type { AskPick } from '../src/chat-asks/types';
import type { ChatDetail, ChatScope } from '../src/chat/types';
import { browserPage, clearWindow, eventually, rest } from './browser-page';

const CHAT = '7f0c6f0e-0000-4000-8000-0000000000e1';
const LIMITED = '7f0c6f0e-0000-4000-8000-0000000000e2';
const provider = { id: 'anthropic', label: 'Anthropic', defaultModel: 'first', ready: true, local: false, canAnswer: true, checking: false };
const plants = { id: 'plants', name: 'Plants', kind: 'dataset', count: 2, fields: [{ key: 'name', label: 'Name', type: 'text' }] };
const values: Record<string, unknown> = { 'default.ask.provider': 'anthropic', 'default.ask.model': 'first' };
let sent: { chat: string; question: string; page?: object; tagged?: boolean; tags?: object[]; answers?: object[] }[] = [];
let captured: string[] = [];
let made = 0;
/** The next question waits this long for its answer. */
let answering: Promise<void> | undefined;
const erased = new Set<string>();
/** Who gets what goes with a question, and the earlier chats. */
let goes: { receivers: object[]; files: object[]; reads: boolean } | null = null;
let listed: object[] = [];
const chat = (id: string, scope: ChatScope): ChatDetail => ({ studio: [], usage: { requests: 0 } as ChatDetail['usage'], turns: [],
  thread: { id, title: '', pinned: false, scope, provider: null, model: null, createdAt: 1, updatedAt: 1 } });
const chats: Record<string, ChatDetail> = {};

const page = browserPage(async (url, init) => {
  const path = String(url).split('?')[0]!;
  const body = () => JSON.parse(String(init!.body));
  if (path === '/api/meta') return Response.json({ providers: [provider] });
  if (path === '/api/settings') return Response.json({ values });
  if (path === '/api/collections') return Response.json([plants]);
  if (path === '/api/chat-files/goes') return Response.json(goes);
  if (path === '/api/chat' && !init?.method?.startsWith('P') && listed.length) return Response.json(listed);
  if (['/api/records/fern', '/api/records/moss', '/api/records/oak'].includes(path) && !erased.has(path.slice(13))) { const id = path.slice(13); return Response.json({ id, collectionId: 'plants', data: { name: { fern: 'Tall fern', moss: 'Moss', oak: 'Old oak' }[id] }, createdAt: 1, updatedAt: 1 }); }
  if (path === '/api/mind/capture') { captured.push(body().text); return Response.json({ kind: 'note', record: { id: 'n1', collectionId: 'default-notes', title: body().text } }); }
  if (path === '/api/chat' && init?.method === 'POST') { made++; return Response.json((chats[CHAT] = chat(CHAT, body().scope ?? { kind: 'all' })).thread); }
  if (path === '/api/chat') return Response.json([]);
  const [, id = '', send] = /^\/api\/chat\/([^/]+)(\/send)?$/.exec(path) ?? [];
  if (send) { sent.push({ chat: id, question: body().question, page: body().page, tagged: body().tagged, tags: body().tags, answers: body().answers }); await answering; return Response.json({ error: 'provider_down' }, { status: 503 }); }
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
  goes = { receivers: [], files: [], reads: false }; listed = []; sent = []; captured = []; made = 0; answering = undefined; erased.clear(); values['chat.page'] = true;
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
  expect([sent[0]!.question, sent[0]!.page, sent[0]!.tagged, sent[0]!.tags, captured, o.bubble.bubbleTags()]).toEqual(['It is 30 cm tall', { kind: 'record', id: 'fern' }, true, [], [], []]);
  // Below the question that failed.
  expect([...root().querySelectorAll('.chat-sent-tags li')].map((row) => row.textContent)).toEqual(['Tall fern']);
  o.window.newWindowChat();
  await eventually(() => o.bubble.bubbleDraft() === 'It is 30 cm tall' && Boolean(named('Remove Tall fern')));
  // Words that wait keep what they were about.
  o.window.chatAbout({ type: 'record', id: 'moss' });
  await eventually(() => Boolean(named('Remove Moss')) && Boolean(named('Remove Tall fern')));
  fire(named('Remove Tall fern'), 'click');
  await eventually(() => !named('Remove Tall fern'));
  // Deleted for good: the words do not go without it unnoticed.
  await o.erase('moss');
  await eventually(() => words().includes('Something here was deleted.') && !words().includes('Moss'));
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
  await eventually(() => Boolean(named('Try again')) && !words().includes('Tall fern'));
  fire(named('Try again'), 'click');
  await eventually(() => sent.length === 2);
  // Lumen refuses this one. The words alone are never sent.
  expect(sent[1]).toMatchObject({ question: 'How tall is it?', page: { kind: 'record', id: 'fern' }, tagged: true });
  await eventually(() => Boolean(named('Edit')));
  fire(named('Edit'), 'click');
  await eventually(() => o.bubble.bubbleDraft() === 'How tall is it?' && Boolean(named('Remove Deleted item')));
  expect(sendable()).toBe(false);
}, 30_000);

test('a tag that was taken out of a question on the Chat page stays out when it is tried again here', async () => {
  const o = await open();
  const { chatSession } = await import('../src/ui/components/conversation-session');
  const turn = { id: '7f0c6f0e-0000-4000-8000-0000000000e9', question: 'How tall is it?', answer: 'Very.', sources: [], provider: 'anthropic', model: 'first', usage: null, createdAt: 5, learnOnSend: false, hasLearningReceipt: false,
    tags: [{ type: 'record', id: 'fern', title: 'Tall fern' }] };
  chats[LIMITED] = { ...chat(LIMITED, { kind: 'all' }), turns: [turn as never] };
  const { client } = o;
  const session = chatSession(LIMITED);
  // Edited, without its tag. Lumen would use the kept ones if nothing was said about them.
  await session.send(client, { question: turn.question, replace: turn.id, tags: [], provider: 'anthropic', model: 'first', thinking: 'standard', locale: 'en',
    observed: { scope: { kind: 'all' }, studio: [], latest: null } as never, from: { kind: 'draft' } });
  o.bubble.openSmall();
  o.window.showChat(LIMITED);
  for (const times of [2, 3]) {
    const button = () => [...root().querySelectorAll('[data-chat-failed] button')].find((each) => each.textContent === 'Try again' && !each.hasAttribute('disabled'));
    await eventually(() => Boolean(button()));
    fire(button(), 'click');
    await eventually(() => sent.length === times);
  }
  expect(sent.map(({ question, page, tagged, tags }) => [question, page, tagged, tags])).toEqual([1, 2, 3].map(() => ['How tall is it?', undefined, false, []]));
}, 30_000);

/** An answer to a card, asked on the Chat page and failed there. */
async function failedThere(o: Awaited<ReturnType<typeof open>>, message: { question: string; answers: AskPick[] }) {
  const { chatSession } = await import('../src/ui/components/conversation-session');
  chats[LIMITED] = chat(LIMITED, { kind: 'all' });
  chatSession(LIMITED).compose((state) => ({ ...state, failures: [{ id: 'x1', provider: 'anthropic', model: 'first', phase: 'sending', text: '', error: undefined, ...message }] }));
  o.bubble.openSmall();
  o.window.showChat(LIMITED);
  return async (label: string) => {
    const button = () => [...root().querySelectorAll('[data-chat-failed] button')].find((each) => each.textContent === label && !each.hasAttribute('disabled'));
    await eventually(() => Boolean(button()));
    fire(button(), 'click');
  };
}

test('an answer to a card that failed on the Chat page keeps its choices here, and only the own words are ever edited', async () => {
  const words = 'Mai Tran works at Harbour Clinic.';
  const failed = () => [...root().querySelectorAll('[data-chat-failed] button')].map((each) => each.textContent);
  const o = await open();
  const answers: AskPick[] = [{ picked: [0], text: words }], question = `> Who is meant?\n> - Mai Tran\n\n${words}`;
  const press = await failedThere(o, { question, answers });
  // It fails once more, and still has them.
  for (const times of [1, 2]) {
    await press('Try again');
    await eventually(() => sent.length === times);
  }
  expect(sent).toMatchObject([1, 2].map(() => ({ question, answers })));
  await eventually(() => failed().includes('Edit'));
  expect(root().textContent).not.toContain('Save it instead');
  await press('Edit');
  await eventually(() => o.bubble.bubbleDraft() !== '');
  expect([o.bubble.bubbleDraft(), captured]).toEqual([words, []]);
  await eventually(sendable);
  fire(form(), 'submit');
  await eventually(() => sent.length === 3);
  expect([sent[2]!.question, sent[2]!.answers, captured]).toEqual([words, undefined, []]);
}, 30_000);

test('an answer to a card without own words offers no edit here', async () => {
  const o = await open();
  const question = '> Who is meant?\n> - Mai Tran', answers: AskPick[] = [{ picked: [0] }];
  await failedThere(o, { question, answers });
  const failed = () => [...root().querySelectorAll('[data-chat-failed] button')].map((each) => each.textContent);
  await eventually(() => failed().includes('Try again'));
  expect(failed()).not.toContain('Edit');
  expect(root().textContent).not.toContain('Save it instead');
}, 30_000);

test('without a model, only the own words of an answer to a card go into the box', async () => {
  const o = await open();
  const words = 'Mai Tran works at Harbour Clinic.';
  chats[LIMITED] = { ...chat(LIMITED, { kind: 'all' }), turns: [{ id: 'c1', question: 'Help me', answer: 'Of course.', sources: [], provider: 'anthropic', model: 'first', createdAt: 5,
    activity: { mode: 'standard', steps: [], ask: { questions: [{ kind: 'text', question: 'What should I know?' }], tail: 0 } } }] as never };
  o.bubble.openSmall();
  o.window.showChat(LIMITED);
  const field = () => root().querySelector('.ask-card textarea') as unknown as Record<string, { onChange(event: object): void }> | null;
  await eventually(() => Boolean(field()));
  // A press that comes too early was meant for what stood there before.
  await rest(600);
  field()![Object.keys(field()!).find((key) => key.startsWith('__reactProps'))!]!.onChange({ target: { value: words }, currentTarget: { value: words } });
  await eventually(() => Boolean(named('Send answer')));
  try {
    // Turned off elsewhere a moment ago.
    values['default.ask.provider'] = 'off';
    fire(named('Send answer'), 'click');
    const choose = () => [...root().querySelectorAll('.chat-turn [role="alert"] button')].find((each) => each.textContent === 'Choose a model');
    await eventually(() => Boolean(choose()));
    fire(choose(), 'click');
    await eventually(() => o.bubble.bubbleDraft() !== '');
    expect([o.bubble.bubbleDraft(), sent]).toEqual([words, []]);
    // They were meant for the chat, so they go there and never become a note, also when that fails once more.
    values['default.ask.provider'] = 'anthropic';
    await o.client.invalidateQueries({ queryKey: ['settings'] });
    for (const times of [1, 2]) {
      await eventually(sendable);
      fire(form(), 'submit');
      await eventually(() => sent.length === times && [...root().querySelectorAll('[data-chat-failed] button')].some((each) => each.textContent === 'Edit' && !each.hasAttribute('disabled')));
      expect([sent.at(-1)!.question, sent.at(-1)!.answers, captured]).toEqual([words, undefined, []]);
      fire([...root().querySelectorAll('[data-chat-failed] button')].find((each) => each.textContent === 'Edit'), 'click');
      await eventually(() => o.bubble.bubbleDraft() === words);
    }
    // With an empty box it ends: what is typed next is sorted as ever.
    const box = () => form()?.querySelector('textarea')?.value;
    o.bubble.setBubbleDraft('');
    await eventually(() => box() === '');
    o.bubble.setBubbleDraft('Water the moss');
    await eventually(() => box() === 'Water the moss' && sendable());
    fire(form(), 'submit');
    await eventually(() => captured.length === 1);
    expect([captured, sent.length]).toEqual([['Water the moss'], 2]);
  } finally { values['default.ask.provider'] = 'anthropic'; }
}, 30_000);

test('what stops a tagged question is said before it is sent, and a tag of @ goes along by its own rules', async () => {
  const o = await open();
  values['chat.page'] = false;
  await o.client.invalidateQueries();
  o.window.chatAbout({ type: 'record', id: 'fern' });
  await eventually(() => words().includes('is off.') && Boolean(named('Open settings')));
  await o.write('How tall?');
  await rest();
  expect(sendable()).toBe(false);
  expect(words()).not.toContain('It goes to the model with your question');
  // Chosen by hand with @, so the setting for the page behind the window says nothing about it.
  o.bubble.setBubbleTags([{ type: 'record', id: 'fern', label: 'Tall fern', dataset: 'plants' }]);
  await o.write('How tall is @Tall fern?');
  await eventually(() => sendable() && !words().includes('is off.'));
  o.bubble.setBubbleTags([]);
  await o.write('How tall?');
  values['chat.page'] = true;
  await o.client.invalidateQueries();
  o.window.chatAbout({ type: 'record', id: 'gone' });
  await eventually(() => words().includes('Something here was deleted.') && Boolean(named('Remove Deleted item')));
  expect(sendable()).toBe(false);
  fire(named('Remove Deleted item'), 'click');
  await eventually(sendable);
  chats[LIMITED] = chat(LIMITED, { kind: 'collections', ids: ['other'] });
  o.window.showChat(LIMITED);
  o.bubble.setBubbleTags([{ type: 'record', id: 'fern' }]);
  await eventually(() => words().includes('This chat is limited to other records. Ask about this one in a new chat.') && !sendable());
  o.bubble.setBubbleTags([{ type: 'record', id: 'fern', label: 'Tall fern', dataset: 'plants' }, { type: 'chat', id: CHAT, label: 'Old', }]);
  await o.write('How tall is @Tall fern?');
  await eventually(() => words().includes('“Tall fern” is not in the datasets of this chat. It goes along because you chose it') && sendable());
  await o.write('How tall is @Tall fern in @Old?');
  chats[CHAT] = chat(CHAT, { kind: 'all' });
  await eventually(() => !sendable() && root().querySelector('.chat-tag-row [role=alert]') !== null);
  expect(sent).toEqual([]);
  // Without its words a tag is not sent.
  await o.say('How tall is @Tall fern?');
  await eventually(() => sent.length === 1);
  expect(sent[0]!.tags).toEqual([{ type: 'record', id: 'fern', at: [12, 22], outside: true }]);
}, 30_000);

test('a question that failed goes back into the box when the chat was limited since, and the box names what is outside', async () => {
  const o = await open();
  o.bubble.openSmall();
  await eventually(() => Boolean(form()));
  o.bubble.setBubbleTags([{ type: 'record', id: 'oak', label: 'Old oak', dataset: 'plants' }]);
  await o.say('How tall is @Old oak?');
  await eventually(() => sent.length === 1 && Boolean(named('Try again')));
  expect(sent[0]!.tags).toEqual([{ type: 'record', id: 'oak', at: [12, 20] }]);
  // With the same limits it goes again at once.
  fire(named('Try again'), 'click');
  await eventually(() => sent.length === 2 && Boolean(named('Try again')) && !named('Try again')!.hasAttribute('disabled'));
  chats[CHAT]!.thread.scope = { kind: 'collections', ids: ['other'] };
  await o.client.invalidateQueries({ queryKey: ['chat', CHAT] });
  await eventually(() => (o.client.getQueryData(['chat', CHAT]) as ChatDetail).thread.scope.kind === 'collections');
  await rest();
  fire(named('Try again'), 'click');
  await eventually(() => o.bubble.bubbleDraft() === 'How tall is @Old oak?' && words().includes('“Old oak” is not in the datasets of this chat'));
  expect(sent).toHaveLength(2);
  await eventually(sendable);
  fire(form(), 'submit');
  await eventually(() => sent.length === 3 && Boolean(named('Try again')) && !named('Try again')!.hasAttribute('disabled'));
  expect(sent[2]!.tags).toEqual([{ type: 'record', id: 'oak', at: [12, 20], outside: true }]);
  // The person has read it for these limits, so trying again does not ask twice.
  fire(named('Try again'), 'click');
  await eventually(() => sent.length === 4);
  expect(sent[3]!.tags).toEqual(sent[2]!.tags);
}, 30_000);

test('the box says who gets the messages of a tagged chat, and waits until it knows', async () => {
  const o = await open();
  listed = [{ ...chat(LIMITED, { kind: 'all' }).thread, title: 'Heron talk' }];
  goes = null;
  o.bubble.openSmall();
  await eventually(() => Boolean(form()));
  o.bubble.setBubbleTags([{ type: 'chat', id: LIMITED, label: 'Heron talk' }]);
  await o.write('Go on with @Heron talk.');
  await eventually(() => Boolean(named('Remove Heron talk')));
  await rest();
  expect([sendable(), words().includes('The messages in')]).toEqual([false, false]);
  const now = async (receivers: object[]) => { goes = { receivers, files: [], reads: false }; await o.client.invalidateQueries({ queryKey: ['settings', 'files-go'] }); };
  await now([{ label: 'Anthropic', place: 'cloud', uses: ['answer'] }]);
  await eventually(() => sendable() && words().includes('The messages in “Heron talk” go to Anthropic.'));
  await now([{ label: 'Workshop Mac', place: 'network', uses: ['answer'] }]);
  await eventually(() => words().includes('The messages in “Heron talk” go to Workshop Mac on your network.'));
  // The index for search gets files, and never the messages of a chat.
  await now([{ label: 'OpenAI', place: 'cloud', uses: ['search'] }]);
  await eventually(() => sendable() && words().includes('The messages in “Heron talk” stay on this computer.'));
  expect(sent).toEqual([]);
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
