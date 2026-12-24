import { afterEach, expect, test } from 'bun:test';
import type { ChatDetail } from '../src/chat/types';
import { LIBRARY } from '../src/mind/types';
import { browserPage, clearWindow, eventually, rest } from './browser-page';

const CHAT = '7f0c6f0e-0000-4000-8000-0000000000d1';
const provider = { id: 'anthropic', label: 'Anthropic', defaultModel: 'first', ready: true, local: false, canAnswer: true, checking: false };
let scopes: object[] = [];
let captured: string[] = [];
let added: string[] = [];
let sent: string[] = [];
let connected: string[] = [];
let order: string[] = [];
let thread: ChatDetail | undefined;
let release: (() => void) | undefined;
let held: Promise<void> | undefined;
/** Runs while a file is being saved. */
let whileSaving: (() => void) | undefined;
const collections = [{ id: 'plants', name: 'Plants', kind: 'dataset', count: 0, fields: [{ key: 'name', label: 'Name', type: 'text' }] }];

const page = browserPage(async (url, init) => {
  const path = String(url).split('?')[0]!;
  const body = () => JSON.parse(String(init!.body));
  if (path === '/api/meta') return Response.json({ providers: [provider] });
  if (path === '/api/settings') return Response.json({ values: { 'default.ask.provider': 'anthropic', 'default.ask.model': 'first' } });
  if (path === '/api/collections') return Response.json(collections);
  if (path === '/api/mind/capture') { captured.push(body().text); return Response.json({ kind: 'note', record: { id: 'n1', collectionId: 'default-notes', title: body().text } }); }
  if (path === '/api/mind/sources/upload') { added.push(body().name); return Response.json({ id: 'z1' }); }
  if (path === '/api/mind/files') { await held; added.push(body().name); return Response.json({}); }
  if (path === '/api/chat-files/goes') return Response.json({ receivers: [], files: [], reads: false });
  if (path === '/api/chat-files') {
    order.push('file');
    whileSaving?.();
    if (!collections.some(({ id }) => id === LIBRARY)) collections.push({ id: LIBRARY, name: 'Library', kind: 'dataset', count: 1, fields: [] });
    return Response.json({ original: { record: 'r1', title: body().name, collectionId: LIBRARY } });
  }
  if (path === '/api/mind/sources' && init?.method === 'POST') { connected.push(...body().paths); return Response.json({ added: [], refused: [], already: 0 }); }
  if (path === '/api/mind/sources') return Response.json({ sources: [], together: false });
  if (path === `/api/chat/${CHAT}` && init?.method === 'PATCH') {
    scopes.push(body().scope); order.push('scope');
    thread = { ...thread!, thread: { ...thread!.thread, scope: body().scope } };
    return Response.json(thread.thread);
  }
  if (path === '/api/chat' && init?.method === 'POST') {
    scopes.push(body().scope); order.push('chat');
    thread = { studio: [], usage: { requests: 0 } as ChatDetail['usage'], turns: [],
      thread: { id: CHAT, title: '', pinned: false, scope: body().scope, provider: null, model: null, createdAt: 1, updatedAt: 1 } };
    return Response.json(thread.thread);
  }
  if (path === '/api/chat') return Response.json([]);
  if (path === `/api/chat/${CHAT}/send`) { sent.push(body().question); return Response.json({ error: 'provider_down' }, { status: 503 }); }
  if (path === `/api/chat/${CHAT}` && thread) return Response.json(thread);
  return Response.json({ error: 'not_found' }, { status: 404 });
});
const doc = page.document as unknown as Document;
const root = () => doc.getElementById('root')!;
const words = () => root().textContent ?? '';
const fire = (target: Element | null | undefined, name: string) => target!.dispatchEvent(new page.Event(name, { bubbles: true, cancelable: true }) as unknown as Event);
const named = (label: string) => [...doc.querySelectorAll('button')].find((each) => (each.getAttribute('aria-label') ?? each.textContent) === label);

let stop: (() => Promise<void>) | undefined;
afterEach(async () => { await stop?.(); stop = undefined; });

async function open(dataset?: string) {
  const [{ createRoot }, query, router, { CaptureBubble }, { I18nProvider }, { TooltipProvider }, bubble, chat] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/capture-bubble'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'), import('../src/ui/window-chat'),
  ]);
  const proto = (page as unknown as { HTMLElement: { prototype: Record<string, unknown> } }).HTMLElement.prototype;
  const before = { getBoundingClientRect: proto.getBoundingClientRect, focus: proto.focus };
  Object.assign(proto, { getBoundingClientRect: () => ({ top: 100, bottom: 150, left: 0, right: 0, width: 0, height: 50 }), focus() {} });
  Object.assign(page, { innerHeight: 900, innerWidth: 1440 });
  scopes = []; captured = []; added = []; sent = []; connected = []; order = []; thread = undefined;
  collections.splice(1);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: CaptureBubble }), history: router.createMemoryHistory() });
  const app = createRoot(root());
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  stop = async () => {
    release?.(); held = whileSaving = undefined;
    chat.newWindowChat();
    bubble.setBubbleFiles([]);
    app.unmount();
    await rest();
    await clearWindow(CHAT);
    client.clear();
    Object.assign(proto, before);
  };
  // A window that is drawn for the first time starts small, so it has to be there before.
  await eventually(() => Boolean(root().querySelector('button[data-stays]')));
  await rest();
  chat.addWithChat(dataset);
  await eventually(() => Boolean(root().querySelector('.chat-large')) && words().includes('What do you want to add?') && Boolean(named('Model: First, Cloud. Change')));
  const say = async (text: string) => { bubble.setBubbleDraft(text); await eventually(() => root().querySelector('button.chat-submit')?.hasAttribute('disabled') === false); fire(root().querySelector('form'), 'submit'); };
  return { bubble, chat, say };
}

test('what a chat for one dataset may read, with the files that are added to it', async () => {
  const { addingScope } = await import('../src/ui/window-chat');
  expect(addingScope(undefined, true)).toEqual({ kind: 'all' });
  expect(addingScope('plants', true)).toEqual({ kind: 'collections', ids: ['plants', LIBRARY] });
  expect(addingScope('plants', false)).toEqual({ kind: 'collections', ids: ['plants'] });
  expect(addingScope(LIBRARY, true)).toEqual({ kind: 'collections', ids: [LIBRARY] });
});

test('words for a chosen dataset are a request about it, and never a note somewhere else', async () => {
  const o = await open('plants');
  await eventually(() => words().includes('Write what belongs in Plants.'));
  await o.say('The fern is 30 cm tall');
  await eventually(() => sent.length === 1);
  expect([scopes, sent, captured]).toEqual([[{ kind: 'collections', ids: ['plants'] }], ['The fern is 30 cm tall'], []]);
}, 30_000);

test('nothing that is written for a dataset is saved at once, whatever it looks like', async () => {
  const o = await open('plants');
  for (const text of ['I need to repot the tall fern', 'Remember that the fern hates sun', 'https://example.com/fern', 'Mia Moss, mia@example.com']) {
    const before = sent.length;
    await o.say(text);
    await eventually(() => sent.length > before);
    await rest(60);
  }
  expect([sent.length, captured]).toEqual([4, []]);
}, 30_000);

const care = () => ({ id: 'f1', name: 'care.txt', file: new File(['Water it on Mondays'], 'care.txt') });
test('the first file goes to Library also after words were asked, and the chat reads it', async () => {
  const o = await open('plants');
  await o.say('The fern is 30 cm tall');
  await eventually(() => sent.length === 1);
  await rest(60);
  o.bubble.setBubbleFiles([care()]);
  await o.say('Add what this says about the fern');
  await eventually(() => sent.length === 2);
  expect([order, scopes]).toEqual([['chat', 'file', 'scope'], [{ kind: 'collections', ids: ['plants'] }, { kind: 'collections', ids: ['plants', LIBRARY] }]]);
  expect(words()).not.toContain('This chat is limited to other records');
}, 30_000);

test('a chat that was limited by hand since takes no files', async () => {
  const o = await open('plants');
  await o.say('The fern is 30 cm tall');
  await eventually(() => sent.length === 1);
  await rest(60);
  thread!.thread = { ...thread!.thread, scope: { kind: 'collections', ids: ['trees'] } };
  o.bubble.setBubbleFiles([care()]);
  await o.say('Add what this says about the fern');
  await eventually(() => words().includes('This chat is limited to other records'));
  expect([order, sent.length]).toEqual([['chat'], 1]);
}, 30_000);

test('a chat that is limited by hand while its first file is saved stays so', async () => {
  const o = await open('plants');
  await o.say('The fern is 30 cm tall');
  await eventually(() => sent.length === 1);
  await rest(60);
  const trees = { kind: 'collections' as const, ids: ['trees'] };
  whileSaving = () => { thread!.thread = { ...thread!.thread, scope: trees }; };
  o.bubble.setBubbleFiles([care()]);
  await o.say('Add what this says about the fern');
  await eventually(() => words().includes('This chat is limited to other records'));
  expect([order, thread!.thread.scope, sent.length]).toEqual([['chat', 'file'], trees, 1]);
}, 30_000);

test('the first file of a project does not open a chat for one dataset to the others', async () => {
  const o = await open('plants');
  o.bubble.setBubbleFiles([{ id: 'f1', name: 'care.txt', file: new File(['Water it on Mondays'], 'care.txt') }]);
  await o.say('Add what this says about the fern');
  await eventually(() => sent.length === 1);
  expect([order, scopes]).toEqual([['file', 'chat'], [{ kind: 'collections', ids: ['plants', LIBRARY] }]]);
}, 30_000);

/** A folder of a browser, with one file in it, or one whose place the app knows. */
const folder = (name: string, files: string[]) => ({ kind: 'file', getAsFile: () => null, webkitGetAsEntry: () => ({ name, isDirectory: true, createReader() {
  let some = files.map((file) => ({ name: file, isDirectory: false, file: (done: (file: File) => void) => done(new File(['hello'], file)) }));
  return { readEntries(done: (entries: object[]) => void) { const now = some; some = []; done(now); } };
} }) });
const dropOn = (target: Element, items: object[]) => target.dispatchEvent(Object.assign(new page.Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: { types: ['Files'], items } }) as unknown as Event);
const single = (name: string) => ({ kind: 'file', getAsFile: () => new File(['hello'], name), webkitGetAsEntry: () => null });

test('a folder dropped beside a question asks before it becomes part of the data', async () => {
  const o = await open();
  o.bubble.closeBubble();
  await eventually(() => !root().querySelector('.chat-large'));
  dropOn(root().querySelector('button[data-stays]')!, [folder('Harbour', ['one.txt', 'two.txt']), single('note.txt')]);
  await eventually(() => words().includes('Add “Harbour” to your data?') && words().includes('Files: 2.'));
  // The single file waits in the box as always.
  await eventually(() => o.bubble.bubbleFiles().length === 1);
  await rest(60);
  expect(added).toEqual([]);
  fire(named('Cancel'), 'click');
  await eventually(() => !words().includes('Add “Harbour”'));
  await rest(60);
  expect(added).toEqual([]);
  dropOn(root().querySelector('[data-chat-window] section, section[data-stays]')!, [folder('Harbour', ['one.txt', 'two.txt']), single('all.zip')]);
  await eventually(() => words().includes('Add these 2 folders and zips to your data?“Harbour”, “all.zip”'));
  expect(added).toEqual([]);
  fire(named('Add to data'), 'click');
  await eventually(() => added.length === 3 && words().includes('2 added'));
}, 30_000);

test('the code in a folder that was dropped waits in the chat until the person asks for it', async () => {
  const o = await open();
  const drop = (name: string) => dropOn(root().querySelector('.chat-large')!, [folder(name, ['one.txt', 'tide.ts', 'quay.py']), single('chosen.ts')]);
  drop('Harbour');
  await eventually(() => words().includes('Read the code in “Harbour” too?') && words().includes('Files with code: 2.') && added.length === 1);
  await rest(60);
  // The other files don't wait for the answer, and a single file stands in the box, where it was chosen.
  expect([added, o.bubble.bubbleFiles().map(({ name }) => name)]).toEqual([['one.txt'], ['chosen.ts']]);
  fire(named('Leave it out'), 'click');
  await eventually(() => !words().includes('Read the code in'));
  await rest(60);
  expect(added).toEqual(['one.txt']);
  o.bubble.setBubbleFiles([]);
  drop('Quay');
  await eventually(() => words().includes('Read the code in “Quay” too?') && added.length === 2);
  fire(named('Read the code too'), 'click');
  await eventually(() => added.length === 4 && !words().includes('Read the code in'));
  expect(added).toEqual(['one.txt', 'one.txt', 'tide.ts', 'quay.py']);
}, 30_000);

test('a zip that is chosen asks like one that is dropped, and only beside the chat it was chosen for', async () => {
  const o = await open();
  const choose = (...names: string[]) => {
    const input = root().querySelector('input[type=file]')!;
    Object.defineProperty(input, 'files', { value: names.map((name) => new File(['zip'], name)), configurable: true });
    fire(input, 'change');
  };
  o.bubble.closeBubble();
  await eventually(() => !o.bubble.isAdding());
  o.bubble.openSmall();
  await eventually(() => Boolean(root().querySelector('input[type=file]')));
  choose('a.zip', 'b.zip', 'c.zip', 'd.zip', 'note.txt');
  await eventually(() => words().includes('“a.zip”, “b.zip”, “c.zip” and 1 more') && o.bubble.bubbleFiles().length === 1);
  o.chat.startChat();
  await eventually(() => !words().includes('to your data?'));
  choose('all.zip');
  await eventually(() => words().includes('Add “all.zip” to your data?'));
  await rest(60);
  expect(added).toEqual([]);
  fire(named('Add to data'), 'click');
  await eventually(() => added.length === 1);
  o.chat.addWithChat();
  await eventually(() => words().includes('What do you want to add?'));
  choose('more.zip');
  await eventually(() => added.length === 2);
  expect(words()).not.toContain('to your data?');
}, 30_000);

test('a chat for adding that was closed asks like any other', async () => {
  const o = await open();
  await o.say('The fern is 30 cm tall');
  await eventually(() => words().includes('Saved as a note'));
  o.bubble.closeBubble();
  await eventually(() => !root().querySelector('.chat-large'));
  expect(o.bubble.isAdding()).toBe(true);
  dropOn(root().querySelector('button[data-stays]')!, [folder('Harbour', ['one.txt'])]);
  await eventually(() => words().includes('Add “Harbour” to your data?'));
  dropOn(root().querySelector('section[data-stays]')!, Array.from({ length: 7 }, (_, n) => single(`leaf-${n}.txt`)));
  await eventually(() => o.bubble.bubbleFiles().length === 5);
  await rest(60);
  expect(added).toEqual([]);
  fire(named('Cancel'), 'click');
}, 30_000);

test('the app asks before it connects a folder, and a chat for adding does not', async () => {
  const o = await open();
  const known = { kind: 'file', getAsFile: () => new File([], 'Harbour'), webkitGetAsEntry: () => ({ name: 'Harbour', isDirectory: true }) };
  Object.assign(globalThis, { lumenFiles: { path: () => '/somewhere/Harbour' } });
  try {
    dropOn(root().querySelector('.chat-large')!, [known]);
    await eventually(() => connected.length === 1);
    expect(words()).not.toContain('to your data?');
    o.bubble.closeBubble();
    await eventually(() => !o.bubble.isAdding());
    o.bubble.openSmall();
    await eventually(() => Boolean(root().querySelector('.chat-window .chat-hero')));
    dropOn(root().querySelector('section[data-stays]')!, [known]);
    await eventually(() => words().includes('Add “Harbour” to your data?') && words().includes('keeps up with changes'));
    await rest(60);
    expect(connected.length).toBe(1);
    fire(named('Add to data'), 'click');
    await eventually(() => connected.length === 2);
  } finally { Reflect.deleteProperty(globalThis, 'lumenFiles'); }
}, 30_000);

test('without a dataset the words are saved as before, also after it was taken away', async () => {
  const o = await open('plants');
  await eventually(() => Boolean(named('Remove Plants')));
  fire(named('Remove Plants'), 'click');
  await eventually(() => !named('Remove Plants') && words().includes('write what to add'));
  await o.say('The fern is 30 cm tall');
  await eventually(() => words().includes('Saved as a note'));
  expect([captured, scopes]).toEqual([['The fern is 30 cm tall'], []]);
}, 30_000);

test('more files than one question takes go in one after another, and the chat goes on meanwhile', async () => {
  const o = await open();
  held = new Promise<void>((resolve) => { release = resolve; });
  const input = root().querySelector('input[type=file]')!;
  Object.defineProperty(input, 'files', { value: Array.from({ length: 7 }, (_, n) => new File(['hello'], `leaf-${n}.txt`)), configurable: true });
  fire(input, 'change');
  await eventually(() => words().includes('Adding files') && words().includes('0 of 7'));
  expect(o.bubble.bubbleFiles()).toEqual([]);
  o.bubble.setBubbleDraft('Where does the fern stand?');
  await eventually(() => root().querySelector('button.chat-submit')?.hasAttribute('disabled') === false);
  release!();
  await eventually(() => words().includes('7 added'));
  expect(added.length).toBe(7);
}, 30_000);

test('closed before anything was sent, it is the usual window again', async () => {
  const o = await open('plants');
  o.bubble.closeBubble();
  await eventually(() => !root().querySelector('.chat-large') && !o.bubble.isAdding());
  o.bubble.openSmall();
  await eventually(() => Boolean(root().querySelector('.chat-window .chat-hero')));
}, 30_000);
