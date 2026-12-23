import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ChatDetail, ChatThread } from '../src/chat/types';
import { type Keychain, SecretStore } from '../src/secrets/store';
import type { ChatFile } from '../src/ui/chat-files';
import { dispatch } from '../src/server/router';
import { browserPage, eventually, rest } from './browser-page';
import { wire } from './fixtures/answer-wire';
import { canaryKey, temporaryHome } from './helpers';

const source = (id: string, local = false) => ({ id, label: id, defaultModel: `${id}-default`, ready: !local, local, canAnswer: true, checking: false });
const meta = { providers: [source('openai'), source('ollama', true)] };
const ask = (provider: string | null = null, model: string | null = null) => ({ 'default.ask.provider': provider, 'default.ask.model': model });
let values = ask();
let local = { state: 'offline', models: [] as { id: string }[] };
let sent: { provider: string; model: string; question: string; chosen?: object; pictures?: object }[] = [];
/** What the row above Send says of who looks at pictures. */
let looks: object | undefined;
/** What Lumen says to a question. */
let reply: (() => Response | Promise<Response>) | undefined;
/** Which models are ready, when that is not simply what the server has. */
let choices: (() => Response | Promise<Response>) | undefined;

const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path === '/api/meta') return Response.json(meta);
  if (path === '/api/settings') return Response.json({ values });
  if (path === '/api/models/choices') return choices ? choices() : Response.json({ models: local.models.map(({ id }) => ({ provider: 'ollama', label: 'Ollama', model: id, place: 'device' })), more: [], usual: {} });
  if (path.startsWith('/api/chat-files/goes?')) return Response.json({ receivers: [], files: [{ picture: true, part: 'name' }], reads: false, ...(looks && { pictures: looks }) });
  if (path === '/api/collections') return Response.json([]);
  if (path === '/api/local-providers/ollama') return Response.json({ id: 'ollama', label: 'Ollama', baseURL: 'http://127.0.0.1:11434', ...local });
  if (path.endsWith('/send')) {
    sent.push(JSON.parse(String(init!.body)));
    if (reply) return reply();
  } else if (init?.method === 'PATCH') return Response.json({ ...chat(path.split('/').at(-1)!), ...JSON.parse(String(init.body)) });
  return Response.json({ error: 'not_found' }, { status: 404 });
});
const chat = (id: string, provider: string | null = null, model: string | null = null): ChatThread => ({ id, title: '', pinned: false, scope: { kind: 'all' }, provider, model, createdAt: 1, updatedAt: 1 });
const posted = () => sent.map(({ provider, model }) => ({ provider, model }));

let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; reply = choices = looks = undefined; });

async function open(thread: ChatThread, answered = Boolean(thread.provider)) {
  const [{ createRoot }, query, router, { ChatThreadView }, { chatSession }, { I18nProvider }, { TooltipProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/chat-thread'),
    import('../src/ui/components/conversation-session'), import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'),
  ]);
  sent = [];
  const turns: ChatDetail['turns'] = answered ? [{ id: `${thread.id}-1`, question: 'Before?', answer: 'Yes.', provider: thread.provider!, model: thread.model!, sources: [], createdAt: 1 }] : [];
  const detail: ChatDetail = { studio: [], usage: { requests: 0 } as ChatDetail['usage'], thread, turns };
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: () => <ChatThreadView detail={detail} onRemoved={() => {}} /> }), history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  // What a chat holds would otherwise wait for a later test in the same process.
  close = async () => { app.unmount(); await rest(); client.clear(); chatSession(thread.id).drop(); };
  await eventually(() => Boolean(element.querySelector('form')));
  const press = (item: unknown) => (item as EventTarget).dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }) as unknown as Event);
  const session = () => chatSession(thread.id);
  return {
    client, session,
    saved: () => client.invalidateQueries({ queryKey: ['settings'] }),
    pick: (model: string) => press(element.querySelector(`[data-model-choice="${model}"]`)),
    press: (text: string) => press([...element.querySelectorAll('button')].filter((item) => (item.getAttribute('aria-label') ?? item.textContent) === text).at(-1)),
    failed: () => session().read().composer.failures.map((item) => item.question),
    /** Another chat is being answered, so the next question waits until this is called. */
    busy() {
      let free!: () => void;
      const gate = new Promise<void>((resolve) => { free = resolve; });
      const other = chatSession(crypto.randomUUID()).send(client, {
        question: 'Other?', provider: 'openai', model: 'x', thinking: 'standard', locale: 'en',
        observed: { scope: { kind: 'all' }, studio: [], latest: null } as never, from: { kind: 'turn' },
      }, { stream: (async () => { await gate; throw new Error('ended'); }) as never, pause: async () => {} });
      return async () => { free(); await other; await rest(300); };
    },
    text: () => element.textContent ?? '',
    model: () => element.querySelector('.chat-model > button[title*=" · "]')?.getAttribute('title')?.split(' · ')[1] ?? '',
    choice: (model: string) => element.querySelector(`[data-model-choice="${model}"]`),
    ready: () => !element.querySelector('.chat-submit')!.hasAttribute('disabled'),
    async submit(files?: ChatFile[]) {
      chatSession(thread.id).compose((state) => ({ ...state, draft: { text: 'What is due?', files } }));
      await rest(files ? 200 : undefined);
      element.querySelector('form')!.dispatchEvent(new page.Event('submit', { bubbles: true, cancelable: true }));
      await rest(200);
    },
  };
}

test('a new chat has no model until one is picked, and picking sends nothing', async () => {
  values = ask();
  local = { state: 'running', models: [{ id: 'small' }] };
  const view = await open(chat('new'));
  await eventually(() => Boolean(view.choice('openai-default') && view.choice('small')));
  expect(view.model()).toBe('');
  await view.submit();
  expect(view.ready()).toBe(false);
  expect(sent).toEqual([]);
  view.choice('small')!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
  await eventually(() => view.model() === 'small' && view.ready());
  expect(view.choice('small')).toBeNull();
  expect(sent).toEqual([]);
  await view.submit();
  await eventually(() => sent.length === 1);
  expect(posted()).toEqual([{ provider: 'ollama', model: 'small' }]);
}, 60_000);

test('an old chat keeps its model, whatever Ask is set to', async () => {
  values = ask('openai', 'cloud-model');
  local = { state: 'running', models: [{ id: 'small' }] };
  const view = await open(chat('old', 'ollama', 'small'));
  await eventually(() => view.model() === 'small');
  await rest(100);
  await view.submit();
  await eventually(() => sent.length === 1);
  expect(posted()).toEqual([{ provider: 'ollama', model: 'small' }]);
  // Lumen compares this with Ask right before sending, after any wait.
  expect(sent[0]!.chosen).toEqual({ provider: 'openai', model: 'cloud-model' });
}, 60_000);

test.each([
  ['the list of models still loads', () => new Promise<Response>(() => {}), 'small'],
  ['the list of models could not be read', () => Response.json({ error: 'internal_error' }, { status: 500 }), 'small'],
  ['the server gives it a longer name', undefined, 'small:latest'],
] as [string, typeof choices, string][])('the button names the model that gets the question when %s', async (name, answer, id) => {
  values = ask('openai', 'cloud-model');
  local = { state: 'running', models: [{ id }] };
  choices = answer;
  const view = await open(chat(`named-${name}`, 'ollama', 'small'));
  await eventually(() => view.ready() || Boolean(view.model()));
  const button = page.document.querySelector('.chat-model > button')!;
  await eventually(() => button.getAttribute('aria-label')!.includes('On this computer'));
  expect(button.getAttribute('aria-label')).toMatch(/^Model: Small.*, On this computer\. Change$/i);
  await view.submit();
  await eventually(() => sent.length === 1);
  expect(posted()).toEqual([{ provider: 'ollama', model: 'small' }]);
}, 60_000);

test('an old chat whose model is gone says so and moves to no other', async () => {
  values = ask('openai', 'cloud-model');
  for (const now of [{ state: 'offline', models: [] }, { state: 'running', models: [{ id: 'other' }] }]) {
    local = now;
    const view = await open(chat(`gone-${now.state}`, 'ollama', 'small'));
    await eventually(() => view.text().includes('“small” is not available now'));
    await view.submit();
    expect(view.ready()).toBe(false);
    expect(view.model()).not.toContain('cloud-model');
    expect(sent).toEqual([]);
    await close?.();
    close = undefined;
  }
}, 60_000);

test('a new chat checks the choice for Ask again when a question is sent', async () => {
  values = ask('openai', 'first');
  const view = await open(chat('changed'));
  await eventually(() => view.model() === 'first');
  values = ask('off');
  await view.submit();
  expect(sent).toEqual([]);
  await eventually(() => Boolean(view.choice('openai-default')));
}, 60_000);

test('a question refused before anything went out is not called sent', async () => {
  values = ask('openai', 'cloud-model');
  for (const [code, title] of [['suggest_no_model', 'Not sent'], ['key_denied', 'Not sent'], ['provider_error', 'Sent, but no reply']] as const) {
    reply = () => new Response(`${JSON.stringify({ type: 'error', code })}\n`);
    const view = await open(chat(`refused-${code}`, 'openai', 'cloud-model'));
    await eventually(() => view.ready() || view.model() === 'cloud-model');
    await view.submit();
    await eventually(() => view.text().includes(title));
    expect(view.text().includes('Sent, but no reply')).toBe(title !== 'Not sent');
    await close?.();
    close = undefined;
  }
}, 60_000);

test('a reply that ended halfway is not called no reply', async () => {
  values = ask('openai', 'cloud-model');
  reply = () => new Response([{ type: 'delta', text: 'It opens in' }, { type: 'error', code: 'reply_stopped' }].map((event) => `${JSON.stringify(event)}\n`).join(''));
  const view = await open(chat('halfway', 'openai', 'cloud-model'));
  await eventually(() => view.ready() || view.model() === 'cloud-model');
  await view.submit();
  await eventually(() => view.text().includes('Reply stopped'));
  expect(view.text()).toContain('It opens in');
  expect(view.text()).not.toContain('Sent, but no reply');
}, 60_000);

for (const [name, next, title] of [['None', ask('off'), 'Not sent'], ['another model', ask('openai', 'second'), 'Not sent'], ['the same model', ask('openai', 'first'), undefined]] as const) {
  test(`${name} chosen while the key for a streamed question is still being read: ${title ? 'nothing goes out, and the chat says so' : 'it goes out'}`, async () => {
    // Lumen itself behind the page, with a stand-in keychain that waits for an answer.
    const temporary = temporaryHome();
    const entries = new Map<string, string>();
    const asked: { stream?: boolean }[] = [];
    let asking = false;
    let allow!: () => void;
    const allowed = new Promise<void>((resolve) => { allow = resolve; });
    const keychain: Keychain = {
      get: async ({ name }) => { asking = true; await allowed; return entries.get(name) ?? null; },
      set: async ({ name, value }) => void entries.set(name, value),
      delete: async ({ name }) => entries.delete(name),
    };
    await new SecretStore(temporary.home, keychain).set('openai', canaryKey());
    const app = openApp(temporary.home, { keychain, logsPath: ':memory:', localFetch: async () => { throw new TypeError('refused'); },
      fetch: async (_input, init) => {
        asked.push(JSON.parse(String(init!.body)));
        const answer = wire('openai');
        answer.start();
        answer.say('On Friday.');
        answer.end();
        return answer.response();
      } });
    const call = (method: string, path: string, body: object) => dispatch(app.routes, new Request(`http://lumen.test${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    try {
      app.store.createRecords('default-notes', [{ title: 'Willow', body: 'Due on Friday' }]);
      values = ask('openai', 'first');
      await call('PUT', '/api/settings', { values });
      const { id } = await call('POST', '/api/chat', { scope: { kind: 'all' } }) as ChatThread;
      reply = () => call('POST', `/api/chat/${id}/send`, sent.at(-1)!) as Promise<Response>;
      const view = await open(chat(id));
      await eventually(() => view.model() === 'first');
      await view.submit();
      await eventually(() => asking && view.session().read().outgoing?.phase === 'sent');
      values = next;
      await call('PUT', '/api/settings', { values });
      allow();
      await eventually(() => !view.session().busy);
      expect(asked.map(({ stream }) => stream)).toEqual(title ? [] : [true]);
      expect(view.failed()).toEqual(title ? ['What is due?'] : []);
      if (title) await eventually(() => view.text().includes(title));
      expect(view.text()).not.toContain('Sent, but no reply');
    } finally {
      allow();
      app.close();
      temporary.cleanup();
    }
  }, 60_000);
}

const later = [
  ['None', ask('off'), 'No model is chosen any more'], ['another model', ask('openai', 'second'), 'Another model was chosen'], ['"Not chosen yet"', ask(), 'No model is chosen any more'],
] as const;

for (const [name, next, says] of later) test(`${name} saved while a new chat's question waits: it is not sent, and stays`, async () => {
  values = ask('openai', 'first');
  const view = await open(chat(`wait-${name}`));
  await eventually(() => view.model() === 'first');
  const free = view.busy();
  await view.submit();
  await eventually(() => view.session().read().waiting === true);
  values = next;
  await free();
  await eventually(() => view.failed().length === 1);
  expect(sent).toEqual([]);
  expect(view.text()).toContain('What is due?');
  await eventually(() => view.text().includes(says));
  // Another choice sends nothing by itself.
  values = ask('openai', 'third');
  await view.saved();
  await eventually(() => view.model() === 'third');
  await rest(300);
  expect(sent).toEqual([]);
  expect(view.failed()).toEqual(['What is due?']);
}, 60_000);

test('None saved between two tries stops a new chat from trying again', async () => {
  values = ask('openai', 'first');
  const view = await open(chat('tries'));
  await eventually(() => view.model() === 'first');
  reply = () => { values = ask('off'); return Response.json({ error: 'generation_busy' }, { status: 409 }); };
  await view.submit();
  await eventually(() => view.failed().length === 1);
  await rest(300);
  expect(posted()).toEqual([{ provider: 'openai', model: 'first' }]);
}, 60_000);

test('Try again and an edited question are checked after their wait too', async () => {
  values = ask('openai', 'first');
  const view = await open(chat('again'));
  await eventually(() => view.model() === 'first');
  await view.submit();
  await eventually(() => sent.length === 1 && view.failed().length === 1);
  let free = view.busy();
  view.press('Try again');
  await eventually(() => view.session().read().waiting === true);
  values = ask('openai', 'second');
  await free();
  await eventually(() => view.failed().length === 1 && view.model() === 'second');
  expect(posted()).toEqual([{ provider: 'openai', model: 'first' }]);
  // Edited: the words move to the message box and go from there.
  view.press('Edit');
  await eventually(() => view.failed().length === 0);
  expect(view.session().read().composer.draft.text).toBe('What is due?');
  free = view.busy();
  await view.submit();
  await eventually(() => view.session().read().waiting === true);
  values = ask('off');
  await free();
  await eventually(() => view.failed().length === 1);
  expect(posted()).toEqual([{ provider: 'openai', model: 'first' }]);
}, 60_000);

test('a chat with answers keeps its model through a wait, whatever is saved for Ask', async () => {
  values = ask('openai', 'first');
  const view = await open(chat('old-wait', 'openai', 'mine'));
  await eventually(() => view.model() === 'mine');
  const free = view.busy();
  await view.submit();
  await eventually(() => view.session().read().waiting === true);
  values = ask('off');
  await free();
  await eventually(() => sent.length === 1);
  expect(posted()).toEqual([{ provider: 'openai', model: 'mine' }]);
}, 60_000);

for (const [name, next] of later) test(`${name} saved after a model was picked for a new chat drops that pick`, async () => {
  values = ask('ollama', 'gone');
  local = { state: 'running', models: [{ id: 'small' }] };
  const view = await open(chat(`pick-${name}`));
  await eventually(() => Boolean(view.choice('openai-default')));
  view.pick('openai-default');
  await eventually(() => view.model() === 'openai-default');
  await rest(100);
  // Not seen here yet: refused, and the choice for Ask is shown.
  values = next;
  await view.submit();
  await eventually(() => view.model() === (next['default.ask.model'] ?? ''));
  await rest(100);
  expect(sent).toEqual([]);
  if (next['default.ask.model']) return;
  // A pick made after that counts again.
  view.pick('openai-default');
  await eventually(() => view.model() === 'openai-default');
  await view.submit();
  await eventually(() => sent.length === 1);
  expect(posted()).toEqual([{ provider: 'openai', model: 'openai-default' }]);
}, 60_000);

test('a pick for a new chat counts after Ask was changed elsewhere, though the page had not seen the change', async () => {
  values = ask('ollama', 'gone');
  local = { state: 'running', models: [{ id: 'small' }] };
  const view = await open(chat('pick-later'));
  await eventually(() => Boolean(view.choice('openai-default')));
  values = ask('ollama', 'small');
  view.pick('openai-default');
  await rest(100);
  expect(view.model()).toBe('openai-default');
  await view.submit();
  await eventually(() => sent.length === 1);
  expect(posted()).toEqual([{ provider: 'openai', model: 'openai-default' }]);
}, 60_000);

test('a chat without answers opened again does not bring back a model from before None', async () => {
  values = ask('off');
  const view = await open(chat('reopened', 'openai', 'mine'), false);
  await eventually(() => Boolean(view.choice('openai-default')));
  expect(view.model()).toBe('');
  await view.submit();
  expect(sent).toEqual([]);
}, 60_000);

test('what the row said about who looks at the pictures goes with the question', async () => {
  values = ask();
  for (const said of [{ provider: 'openai', model: 'sees', place: 'cloud' }, undefined]) {
    looks = said;
    const view = await open(chat(`pictures-${said ? 'seen' : 'not'}`, 'openai', 'sees'));
    await eventually(() => view.model() === 'sees');
    await view.submit([{ id: 'a', name: 'elm.png', kind: 'picture', record: 'rec-elm' }]);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.pictures).toEqual(said as never);
    await close?.();
  }
});
