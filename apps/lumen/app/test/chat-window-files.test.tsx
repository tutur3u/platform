import { afterEach, expect, test } from 'bun:test';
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
let sent: { chat: string; question: string; model: string; pictures?: object }[] = [];
/** What the row says of who looks at pictures. */
let looks: object | undefined;
let settings = asks('first');
/** What the server does with each kind of request, and what keeps it waiting. */
let capture = () => Response.json({ kind: 'ask' });
let wait: { path: string; ready: Promise<void> } | undefined;
const hold = (path: string) => {
  let release!: () => void;
  wait = { path, ready: new Promise<void>((resolve) => { release = resolve; }) };
  return () => { wait = undefined; release(); };
};
/** A model that never answers, one that fails, or none of both: the question stays on its way. */
let model = () => no('provider_down');
let offline = false;

const page = browserPage(async (url, init) => {
  const path = String(url).split('?')[0]!;
  if (wait && path.endsWith(wait.path)) await wait.ready;
  if (path === '/api/meta') return Response.json({ providers: [provider, { ...provider, id: 'openai', label: 'OpenAI', defaultModel: 'gpt' }] });
  if (path === '/api/settings') return Response.json(settings);
  if (path === '/api/mind/capture') return capture();
  if (path === '/api/chat-files') { if (offline) return no('offline'); const { name } = JSON.parse(String(init!.body)); return Response.json({ cut: false, existed: false, original: { id: `raw-${name}`, record: `rec-${name}`, title: name, name, collectionId: 'mind-library', bytes: 5, mime: 'text/plain', text: true, kind: 'text' } }); }
  if (path === '/api/chat-files/goes') return Response.json({ ...(looks && { pictures: looks }), receivers: [{ label: /provider=(\w+)/.exec(String(url))?.[1] ?? 'none', place: 'cloud', uses: ['answer'] }], files: [{ picture: false, part: 'text', ...(looks && { native: { kind: 'pdf', goes: true } }), ...(/asked=\d/.test(String(url)) && { changed: true }) }], reads: false });
  if (path.endsWith('/undo-new')) return Response.json({ kept: false });
  if (path === '/api/records/delete') return Response.json({ deleted: 1, undo: [] });
  if (path === '/api/chat' && init?.method === 'POST') { chats[NEW] = chatOf(NEW, []); return Response.json(chats[NEW].thread); }
  if (path === '/api/chat') return Response.json(Object.values(chats).filter(({ turns }) => turns.length).map(({ thread }) => thread));
  const [, id = '', send] = /^\/api\/chat\/([^/]+)(\/send)?$/.exec(path) ?? [];
  if (send) { sent.push({ chat: id, ...JSON.parse(String(init!.body)) }); return model(); }
  return chats[id] ? Response.json(chats[id]) : Response.json({ error: 'not_found' }, { status: 404 });
});
const doc = page.document as unknown as Document;
const root = () => doc.getElementById('root')!;
const find = (query: string) => root().querySelector(query);
const words = () => find('.chat-log')?.textContent ?? '';
const fire = (target: Element | null | undefined, name: string, more: object = {}) => target!.dispatchEvent(Object.assign(new page.Event(name, { bubbles: true, cancelable: true }), more) as unknown as Event);
const press = (target: Element | null | undefined) => fire(target, 'click');
const named = (label: string) => [...doc.querySelectorAll('button')].find((each) => (each.getAttribute('aria-label') ?? each.textContent) === label);
const row = (title: string) => find(`.chat-large-side button[title="${title}"]`);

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
    offline = false; looks = undefined; bubble.setBubbleFiles([]); bubble.setBubbleDraft('');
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

type Window = Awaited<ReturnType<typeof open>>;
const file = (name: string) => ({ id: name, name, kind: 'text' as const, bytes: 5, file: new File(['hello'], name) });
const note = () => find('.chat-files-note')?.textContent ?? null;
const canSend = () => find('button.chat-submit')?.hasAttribute('disabled') === false;
const names = ({ bubble }: Window) => bubble.bubbleFiles().map(({ name }) => name);
const said = async () => JSON.stringify((await import('@tuturuuu/ui/sonner')).toast.getHistory().map((each) => [(each as { title?: unknown }).title, (each as { description?: unknown }).description]));
async function askWith(o: Window, text: string, ...files: string[]) {
  o.bubble.setBubbleFiles(files.map(file));
  await eventually(() => { o.bubble.setBubbleDraft(text); return canSend(); });
  await o.ask(text);
}

test('a question whose file could not be saved comes back into the box with it, also once another chat is open', async () => {
  const o = await open(); offline = true;
  const release = hold('/api/chat-files');
  await askWith(o, 'What about the elm tree?', 'elm.txt');
  await eventually(() => Boolean(find('.chat-turn-pending')));
  await o.earlier(); release();
  await eventually(() => o.bubble.bubbleDraft() !== '');
  expect([o.bubble.bubbleDraft(), names(o)]).toEqual(['What about the elm tree?', ['elm.txt']]);
}, 30_000);

test('/new after a chat with a model of its own waits in the box, because the line above Send named that one', async () => {
  const o = await open();
  await o.earlier();
  o.bubble.setBubbleFiles([file('elm.txt')]);
  await eventually(() => { o.bubble.setBubbleDraft('/new What about the elm tree?'); return canSend(); });
  await o.ask('/new What about the elm tree?');
  await eventually(() => o.bubble.bubbleDraft() === 'What about the elm tree?');
  await rest(200);
  expect([sent, names(o), Boolean(chats[NEW])]).toEqual([[], ['elm.txt'], false]);
  expect(await said()).toContain('Not sent yet');
  // Now the header and the line name the one that answers.
  await eventually(() => Boolean(named('Model: First, Cloud. Change')) && canSend());
  fire(find('form'), 'submit');
  await eventually(() => sent.length === 1);
  expect(sent[0]).toMatchObject({ chat: NEW, model: 'first' });
}, 30_000);

test('/new after a chat with the same model as Ask is asked at once', async () => {
  const o = await open();
  settings = asks('other');
  await o.client.invalidateQueries({ queryKey: ['settings'] });
  await o.earlier();
  await askWith(o, '/new What about the elm tree?', 'elm.txt');
  await eventually(() => sent.length === 1);
  expect(sent[0]).toMatchObject({ chat: NEW, question: 'What about the elm tree?', model: 'other' });
}, 30_000);

test('a file without a question comes back into the box when it could not be saved and another chat is open', async () => {
  const o = await open(); offline = true;
  const release = hold('/api/chat-files');
  o.bubble.setBubbleFiles([file('oak.txt')]); await eventually(canSend); fire(find('form'), 'submit');
  await eventually(() => words().includes('oak.txt'));
  await o.earlier(); release();
  await eventually(() => names(o).length > 0);
  // Its name is no question, and why it is back is said.
  expect([o.bubble.bubbleDraft(), names(o)]).toEqual(['', ['oak.txt']]);
  expect(await said()).toContain('oak.txt');
}, 30_000);

test('files that come back beside others all stay, and nothing is sent until they fit', async () => {
  const o = await open();
  await askWith(o, 'Compare', 'a.txt', 'b.txt', 'c.txt');
  await eventually(() => Boolean(named('Check and send again')));
  o.bubble.setBubbleFiles(['p.txt', 'q.txt', 'r.txt'].map(file)); await rest(50);
  const before = sent.length;
  press(named('Check and send again')); await rest(150);
  expect(names(o)).toEqual(['p.txt', 'q.txt', 'r.txt', 'a.txt', 'b.txt', 'c.txt']);
  expect([note(), canSend()]).toEqual(['One question takes up to 5 files. Remove some of them.', false]);
  fire(find('form'), 'submit'); await rest(50);
  expect(sent.length).toBe(before);
  press(named('Remove p.txt'));
  await eventually(canSend);
  expect(note()).toContain('goes to anthropic');
}, 30_000);

test('a file of an earlier question that has changed since is named above Send', async () => {
  const o = await open();
  const changed = () => [...root().querySelectorAll('.chat-files-note')].map((each) => each.textContent).filter((each) => each?.includes('has changed'));
  o.bubble.setBubbleFiles([{ id: 'rec-1', record: 'rec-1', name: 'offer.pdf' }]);
  await eventually(() => Boolean(note()?.includes('goes to')));
  expect(changed()).toEqual([]);
  o.bubble.setBubbleFiles([{ id: 'rec-1', record: 'rec-1', name: 'offer.pdf', asked: 1_700_000_000_000 }]);
  await eventually(() => changed().length === 1);
  expect(changed()).toEqual(['“offer.pdf” has changed since you asked this. Lumen uses it as it is now.']);
  o.bubble.setBubbleFiles([]);
}, 30_000);

test('what the row said goes with the question: who looks at the pictures, and which files go themselves', async () => {
  const o = await open();
  for (const said of [{ provider: 'anthropic', model: 'first', place: 'cloud' }, undefined]) {
    looks = said;
    await askWith(o, `What is on it, ${said ? 'please' : 'then'}?`, 'elm.txt');
    const count = said ? 1 : 2;
    await eventually(() => sent.length === count);
    expect(sent.at(-1)!.pictures).toEqual({ ...(said && { ...said, whole: ['rec-elm.txt'] }), originals: { 'rec-elm.txt': 'raw-elm.txt' } } as never);
    await eventually(() => Boolean(named('Check and send again')));
  }
}, 30_000);
