import { expect, test } from 'bun:test';
import type { ChatDetail } from '../src/chat/types';
import { browserPage, eventually, rest } from './browser-page';
import { pageKeyboard } from './page-keyboard';

let sent: { question: string; page?: object; tagged?: boolean; tags?: object[] }[] = [];
const provider = { id: 'anthropic', label: 'Anthropic', defaultModel: 'first', ready: true, local: false, canAnswer: true, checking: false };
const settings = { values: { 'default.ask.provider': 'anthropic', 'default.ask.model': 'first', 'chat.page': true } };
const plants = { id: 'plants', name: 'Plants', kind: 'dataset', count: 1, fields: [{ key: 'name', label: 'Name', type: 'text' }] };
const page = browserPage(async (url, init) => {
  const path = String(url).split('?')[0]!;
  if (path.endsWith('/send')) { const { question, page, tagged, tags } = JSON.parse(String(init!.body)); sent.push({ question, page, tagged, tags }); return Response.json({ error: 'provider_down' }, { status: 503 }); }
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
  const tags = [{ type: 'record' as const, id: 'fern' }];
  before.compose((state) => ({ ...state, aside: { text: 'Set aside' }, failures: [{ ...failure, files: [old!], tags }] }));
  // `/new` makes the box of the next chat before the old one is left, with the files that were in it.
  if (how === '/new') chatSession(id, '', [own!]);
  keepUnsent(before.words(), before.files(), before.tags());
  before.drop();
  const o = await show(chat(id));
  await eventually(() => Boolean(o.draft().text));
  expect(o.draft()).toEqual({ text: 'Set aside\n\nWhich tree is oldest?', files: how === '/new' ? [own!, old!] : [old!], tags });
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

test('on the Chat page a failed question with something outside of the limits goes back into the box, as does a tagged chat for another model', async () => {
  const { chatSession } = await load();
  const at = { type: 'record', id: 'fern', label: 'Tall fern', dataset: 'plants' } as const;
  const scope = { kind: 'collections' as const, ids: ['other'] };
  const limits = JSON.stringify(['collections', 'other']);
  for (const [n, tag, goesNow] of [['e1', at, false], ['e2', { ...at, told: limits }, true], ['e3', { ...at, told: '["collections","before"]' }, false]] as const) {
    sent = [];
    const id = ID(n);
    chatSession(id).compose((state) => ({ ...state, failures: [{ ...failure, question: 'How tall is @Tall fern?', tags: [tag] }] }));
    const detail = chat(id);
    const o = await show({ ...detail, thread: { ...detail.thread, scope } });
    o.press('Try again');
    if (goesNow) {
      await eventually(() => sent.length === 1);
      expect(sent[0]!.tags).toEqual([{ type: 'record', id: 'fern', at: [12, 22], outside: true }]);
    } else {
      await eventually(() => o.draft().text === 'How tall is @Tall fern?' && (o.element.textContent ?? '').includes('“Tall fern” is not in the datasets of this chat'));
      expect([sent, o.session.read().composer.failures]).toEqual([[], []]);
    }
    await o.close();
  }
  sent = [];
  chatSession(ID('e4')).compose((state) => ({ ...state, failures: [{ ...failure, provider: 'ollama', question: 'Go on with @Old.', tags: [{ type: 'chat', id: ID('e5'), label: 'Old' }] }] }));
  const o = await show(chat(ID('e4')));
  o.press('Try again');
  await eventually(() => o.draft().text === 'Go on with @Old.');
  await rest(100);
  expect(sent).toEqual([]);
  await o.close();
}, 30_000);

test('a failed question about a record shows it on the Chat page and takes it along again', async () => {
  const { chatSession } = await load();
  sent = [];
  const id = ID('d1');
  chatSession(id).compose((state) => ({ ...state, failures: [{ ...failure, question: 'How tall is it?', tags: [{ type: 'record', id: 'fern' }] }] }));
  const o = await show(chat(id));
  await eventually(() => (o.element.textContent ?? '').includes('Tall fern'));
  o.press('Try again');
  await eventually(() => sent.length === 1 && o.session.read().composer.failures.length === 1);
  expect(sent[0]).toEqual({ question: 'How tall is it?', page: { kind: 'record', id: 'fern' }, tagged: true, tags: [] });
  await eventually(() => (o.element.textContent ?? '').includes('Tall fern'));
  const { withStored } = await import('../src/ui/lib/stored-items');
  expect(withStored([], [], o.session.read())[0]).toMatchObject({ text: 'How tall is it?', tags: [{ type: 'record', id: 'fern' }] });
  // What it was about goes back into the box with the words.
  o.press('Edit');
  await eventually(() => o.draft().text === 'How tall is it?');
  expect(o.draft().tags).toEqual([{ type: 'record', id: 'fern' }]);
  expect(o.session.read().composer.failures).toEqual([]);
  await o.close();
}, 30_000);
