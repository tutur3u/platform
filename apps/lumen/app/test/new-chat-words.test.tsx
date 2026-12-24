import { expect, test } from 'bun:test';
import type { ChatDetail } from '../src/chat/types';
import { browserPage, eventually, rest } from './browser-page';
import { pageKeyboard } from './page-keyboard';

let sent: { question: string; page?: object; tagged?: boolean }[] = [];
const provider = { id: 'anthropic', label: 'Anthropic', defaultModel: 'first', ready: true, local: false, canAnswer: true, checking: false };
const settings = { values: { 'default.ask.provider': 'anthropic', 'default.ask.model': 'first', 'chat.page': true } };
const plants = { id: 'plants', name: 'Plants', kind: 'dataset', count: 1, fields: [{ key: 'name', label: 'Name', type: 'text' }] };
const page = browserPage(async (url, init) => {
  const path = String(url).split('?')[0]!;
  if (path.endsWith('/send')) { const { question, page, tagged } = JSON.parse(String(init!.body)); sent.push({ question, page, tagged }); return Response.json({ error: 'provider_down' }, { status: 503 }); }
  if (path === '/api/meta') return Response.json({ providers: [provider] });
  if (path === '/api/settings') return Response.json(settings);
  if (path === '/api/collections') return Response.json([plants]);
  if (path === '/api/records/fern') return Response.json({ id: 'fern', collectionId: 'plants', data: { name: 'Tall fern' }, createdAt: 1, updatedAt: 1 });
  return Response.json({ error: 'not_found' }, { status: 404 });
});
const { use } = pageKeyboard(page);
const chat = (id: string): ChatDetail => ({ studio: [], usage: { requests: 0 } as ChatDetail['usage'], turns: [],
  thread: { id, title: '', pinned: false, scope: { kind: 'all' }, provider: null, model: null, createdAt: 1, updatedAt: 1 } });
Object.defineProperty(globalThis, 'CSS', { value: { escape: (text: string) => text }, configurable: true });
const ID = (n: string) => `7f0c6f0e-0000-4000-8000-0000000000${n}`;
const load = async () => ({ ...await import('../src/ui/components/conversation-session'), ...await import('../src/ui/lib/new-chat'), early: await import('../src/ui/chat-early') });

async function show(detail: ChatDetail) {
  const [{ createRoot }, query, router, { ChatThreadView }, { chatSession }, { I18nProvider }, { TooltipProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/chat-thread'),
    import('../src/ui/components/conversation-session'), import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(['collections'], [plants]);
  client.setQueryData(['meta'], { providers: [provider] });
  client.setQueryData(['settings'], settings);
  const root = router.createRootRoute({ component: () => <ChatThreadView detail={detail} /> });
  const routes = router.createRouter({ routeTree: root, history: router.createMemoryHistory() });
  const element = page.document.body.appendChild(page.document.createElement('div')) as unknown as HTMLElement;
  const app = createRoot(element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  await eventually(() => Boolean(element.querySelector('.chat-composer')));
  const session = chatSession(detail.thread.id);
  const press = (label: string) => [...element.querySelectorAll('button')].find((each) => each.textContent === label)!
    .dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }) as unknown as Event);
  return { session, element, press, draft: () => session.read().composer.draft, close: async () => { session.drop(); app.unmount(); await rest(); client.clear(); element.remove(); } };
}
const failure = { id: 'x', question: 'Which tree is oldest?', provider: 'anthropic', model: 'first', phase: 'sending' as const, text: '', error: undefined };

for (const [more, asked, left] of [['', ['How tall is the fern?'], ''], ['and the moss', [], 'How tall is the fern? and the moss']] as const)
  test(`the question of /new ${more ? 'waits with words that were typed while its chat loaded' : 'goes out by itself'}`, async () => {
    const restore = use();
    const { chatSession, startChatWith, early } = await load();
    sent = [];
    const id = ID(more ? 'f1' : 'f2');
    const words = 'How tall is the fern?';
    const arrived = early.expectChat();
    chatSession(id, words);
    startChatWith(id, { words, provider: 'anthropic', model: 'first', scope: { kind: 'all' } });
    early.chatLoads(id);
    const field = page.document.querySelector('.chat-early') as unknown as HTMLTextAreaElement;
    if (more) {
      field.value = more;
      field.dispatchEvent(Object.assign(new page.Event('input', { bubbles: true }), { inputType: 'insertText' }) as never);
    }
    arrived();
    const o = await show(chat(id));
    await eventually(() => more ? o.draft().text.includes(more) : sent.length > 0);
    await rest(200);
    expect([sent.map(({ question }) => question), o.draft().text]).toEqual([[...asked], left]);
    await o.close();
    restore();
  }, 30_000);

for (const how of ['the button', '/new'] as const) test(`a first question that failed comes along to a new chat by ${how}`, async () => {
  const { chatSession, clearUnsent, keepUnsent, unsentWords, unsentFiles } = await load();
  clearUnsent();
  const [before, id] = [chatSession(ID(how === '/new' ? 'a1' : 'a2')), ID(how === '/new' ? 'b1' : 'b2')];
  const [old, own] = ['old', 'own'].map((name) => ({ id: name, name: `${name}.txt`, record: name }));
  before.compose((state) => ({ ...state, aside: { text: 'Set aside' }, failures: [{ ...failure, files: [old!] }] }));
  // `/new` makes the box of the next chat before the old one is left, with the files that were in it.
  if (how === '/new') chatSession(id, '', [own!]);
  keepUnsent(before.words(), before.files());
  before.drop();
  const o = await show(chat(id));
  await eventually(() => Boolean(o.draft().text));
  expect(o.draft()).toEqual({ text: 'Set aside\n\nWhich tree is oldest?', files: how === '/new' ? [own!, old!] : [old!] });
  expect([unsentWords(), unsentFiles()]).toEqual(['', []]);
  await o.close();
}, 30_000);

test('a box with words of its own leaves what waits for the next new chat', async () => {
  const { ChatSession, clearUnsent, keepUnsent, takeUnsent, unsentWords } = await load();
  keepUnsent('Waiting');
  const session = new ChatSession(ID('c1'), 'Mine');
  takeUnsent(session);
  expect([session.read().composer.draft.text, unsentWords()]).toEqual(['Mine', 'Waiting']);
  const empty = new ChatSession(ID('c2'));
  takeUnsent(empty);
  takeUnsent(empty);
  expect([empty.read().composer.draft.text, unsentWords()]).toEqual(['Waiting', '']);
  clearUnsent();
});

/** What was said beside the page meanwhile. */
async function hearing() {
  const { toast } = await import('@tuturuuu/ui/sonner');
  const [before, said] = [toast.info, [] as string[]];
  toast.info = ((text: string) => said.push(text)) as never;
  return { said, stop: () => { toast.info = before; } };
}
const ALONE = 'The record doesn’t go along from this box. To ask about it, choose “Chat about this” at the record.';

for (const tagged of [true, false]) test(`words that move to a new chat ${tagged ? 'say that their record stays behind' : 'and were about nothing else say nothing'}`, async () => {
  const { chatSession, clearUnsent, keepUnsent, unsentAlone } = await load();
  clearUnsent();
  const [before, id] = [chatSession(ID(tagged ? 'a3' : 'a4')), ID(tagged ? 'b3' : 'b4')];
  before.compose((state) => ({ ...state, failures: [{ ...failure, ...(tagged ? { tags: [{ type: 'record' as const, id: 'fern' }] } : {}) }] }));
  keepUnsent(before.words(), before.files(), before.tagged);
  before.drop();
  const heard = await hearing();
  const o = await show(chat(id));
  await eventually(() => o.draft().text === failure.question);
  await rest();
  expect([heard.said, unsentAlone()]).toEqual([tagged ? [ALONE] : [], false]);
  heard.stop();
  await o.close();
}, 30_000);

test('editing an answered question about a record says that the record stays behind, and sends it so', async () => {
  sent = [];
  const id = ID('d2');
  const turn = { id: ID('e2'), question: 'How tall is it?', answer: 'Very.', sources: [], provider: 'anthropic', model: 'first', usage: null, createdAt: 5, learnOnSend: false, hasLearningReceipt: false,
    activity: { mode: 'standard', steps: [], page: { kind: 'record', records: ['fern'], total: 1, asked: { kind: 'record', id: 'fern' }, tagged: true } } };
  const heard = await hearing();
  const o = await show({ ...chat(id), turns: [turn as never] });
  await eventually(() => Boolean(o.element.querySelector('[data-turn], .chat-turn')));
  o.session.compose((state) => ({ ...state, failures: [{ ...failure, question: turn.question, replace: turn.id }] }));
  const press = async (label: string) => {
    const button = () => [...o.element.querySelectorAll('[data-chat-failed] button')].find((each) => each.textContent === label && !each.hasAttribute('disabled'));
    await eventually(() => Boolean(button()));
    button()!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }) as unknown as Event);
  };
  // Asked as before. Lumen still knows what it was about.
  await press('Try again');
  await eventually(() => sent.length === 1 && o.session.read().composer.failures.length === 1);
  expect(sent[0]).toEqual({ question: turn.question });
  await press('Edit');
  await eventually(() => o.draft().editing === turn.id);
  expect(heard.said).toEqual([ALONE]);
  o.element.querySelector('.chat-composer form, form')!.dispatchEvent(new page.Event('submit', { bubbles: true, cancelable: true }) as unknown as Event);
  await eventually(() => sent.length === 2 && o.session.read().composer.failures.length === 1);
  await press('Try again');
  await eventually(() => sent.length === 3);
  expect(sent.slice(1)).toEqual([{ question: turn.question, tagged: false }, { question: turn.question, tagged: false }]);
  heard.stop();
  await o.close();
}, 30_000);

test('a failed question about a record shows it on the Chat page and takes it along again', async () => {
  const { chatSession } = await load();
  sent = [];
  const id = ID('d1');
  chatSession(id).compose((state) => ({ ...state, failures: [{ ...failure, question: 'How tall is it?', tags: [{ type: 'record', id: 'fern' }] }] }));
  const o = await show(chat(id));
  await eventually(() => (o.element.textContent ?? '').includes('Asked about:Tall fern'));
  o.press('Try again');
  await eventually(() => sent.length === 1 && o.session.read().composer.failures.length === 1);
  expect(sent[0]).toEqual({ question: 'How tall is it?', page: { kind: 'record', id: 'fern' }, tagged: true });
  await eventually(() => (o.element.textContent ?? '').includes('Asked about:Tall fern'));
  const { withStored } = await import('../src/ui/lib/stored-items');
  expect(withStored([], [], o.session.read())[0]).toMatchObject({ text: 'How tall is it?', tags: [{ type: 'record', id: 'fern' }] });
  // Only the words go into the box, so nothing there says that the record goes along.
  o.press('Edit');
  await eventually(() => o.draft().text === 'How tall is it?');
  expect(o.session.read().composer.failures).toEqual([]);
  await o.close();
}, 30_000);
