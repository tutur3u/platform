import assert from 'node:assert/strict';
import test from 'node:test';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import {
  aChatApp,
  CHAT,
  CLOUD,
  detail,
  FAR,
  HERE,
  NEAR,
  NETWORK,
  NOT_ALONE,
  OTHER,
  PROJECT,
  RUN,
  SECRET,
  thread,
  TURN,
  UNSURE,
} from './chat-help.ts';

const NAMES = [
  ...[
    'chats',
    'chat',
    'models',
    'preferred',
    'running',
    'next',
    'newChat',
    'ask',
    'join',
  ],
  ...['stop', 'seenAnswer', 'label', 'deleteChat', 'unsent', 'keepUnsent'],
];

test('the table is this list, and three of them need a click', async (t) => {
  // A new name needs a security review. Then it is added here by hand.
  const { table, call, question, now, heard } = await aChatApp(t);
  assert.deepEqual(
    table.names,
    NAMES.map((name) => `chat.${name}`)
  );
  assert.deepEqual(table.afterClick, [
    'chat.ask',
    'chat.deleteChat',
    'chat.models',
  ]);
  assert.deepEqual(table.asks, ['chat.ask', 'chat.deleteChat']);
  assert.equal(await call('models'), null);
  const asked = await question();
  heard.length = 0;
  assert.equal(await call('ask', asked), null);
  assert.equal(await call('deleteChat', { chat: CHAT }), null);
  assert.deepEqual([heard, now.asked], [[], []]);
});

test('the app makes the requests, and only named fields come back', async (t) => {
  const { call, heard } = await aChatApp(t);
  const { scope: _scope, ...row } = thread();
  assert.deepEqual(await call('chats', { q: 'a&b' }), { value: [row] });
  const last = heard.at(-1);
  assert.equal(last?.url, '/api/chat?q=a%26b');
  assert.equal(last?.headers['x-lumen-token'], SECRET);
  assert.equal(last?.headers['x-lumen-project'], PROJECT);
  const open = (await call('chat', { chat: CHAT }))?.value as {
    thread: object;
    turns: object[];
  };
  assert.deepEqual(open.thread, { ...row, reads: { kind: 'all', count: 0 } });
  assert.deepEqual(Object.keys(open.turns[0] ?? {}), [
    ...[
      'id',
      'question',
      'answer',
      'sources',
      'provider',
      'model',
      'createdAt',
    ],
  ]);
  assert.deepEqual(await call('modelsWithClick'), {
    value: {
      models: [
        ['ollama', 'small', 'device'],
        ['lmstudio', 'mid', 'network'],
        ['google', 'large', 'cloud'],
      ].map(([provider, model, place]) => ({
        provider,
        label: `${provider} server`,
        model,
        place,
      })),
      more: [{ provider: 'openai', label: 'OpenAI', need: 'key' }],
      usual: null,
      search: { place: 'device' },
    },
  });
});

test('pages of the web come back with their number, title, site and address only', async (t) => {
  const { call, say } = await aChatApp(t);
  const page = {
    number: 1,
    title: 'Rye',
    address: 'https://www.example.com/rye',
    at: 7,
    read: true,
  };
  const usual = detail();
  const shown = async (...activities: unknown[]) => {
    say.detail = {
      ...usual,
      turns: activities.map((activity) => ({ ...usual.turns[0], activity })),
    };
    const open = await call('chat', { chat: CHAT });
    assert.ok(open);
    const { turns } = open.value as { turns: { web?: object[] }[] };
    return turns.map(({ web }) => web);
  };
  const from = (...pages: unknown[]) => ({
    mode: 'standard',
    steps: [],
    web: { searches: 1, pages },
  });
  const good = {
    number: 1,
    title: 'Rye',
    site: 'example.com',
    address: page.address,
  };
  // The web can lead the answers after it too, and none before it.
  assert.deepEqual(await shown({ steps: [] }, from(page), { steps: [] }), [
    undefined,
    [good],
    [],
  ]);
  const { address: _, ...closed } = good;
  const addresses: [string, object[]][] = [
    ['http://example.com/rye', [closed]],
    ['https://me:secret@example.com/rye', [closed]],
    ['javascript:alert(1)', []],
    ['file:///etc/hosts', []],
    ['no address', []],
  ];
  for (const [address, web] of addresses)
    assert.deepEqual(await shown(from({ ...page, address })), [web], address);
  assert.deepEqual(
    await shown(from({ ...page, title: ' \u202eRye\nbread ' })),
    [[{ ...good, title: 'Rye bread' }]]
  );
  // What can't be read counts as an answer from the web.
  for (const web of [null, 'x', {}, { pages: 'x' }, { pages: [null] }])
    assert.deepEqual(await shown({ web }), [[]], JSON.stringify(web));
});

test('wrong and extra values reach nobody', async (t) => {
  const { call, question, now, heard } = await aChatApp(t);
  const good = await question();
  heard.length = 0;
  const extra = [
    ...['typed', 'tags', 'page', 'tagged', 'pictures', 'answers', 'opening'],
    ...['thinking', 'record', 'chosen', 'run', 'observed', 'scope', 'linked'],
  ];
  for (const name of extra) {
    now.clicks = 1;
    const answer = await call('ask', { ...good, [name]: true });
    assert.deepEqual(answer, { code: 'invalid_request' }, name);
  }
  const wrong: [string, unknown][] = [
    ['ask', { ...good, question: 'x'.repeat(2_001) }],
    ['ask', { ...good, question: '  ' }],
    ['ask', { ...good, provider: '../x' }],
    ['ask', { ...good, place: 'here' }],
    ['ask', { ...good, seen: 'x' }],
    ['chat', { chat: '../../keys' }],
    ['chat', {}],
    ['chats', { q: 'x'.repeat(121) }],
    ['next', { run: RUN, after: -1 }],
    ['newChat', { scope: { kind: 'all' } }],
    ['label', { chat: CHAT }],
    ['label', { chat: CHAT, pinned: true, archived: true }],
    ['label', { chat: CHAT, scope: { kind: 'all' } }],
    ['stop', { chat: CHAT }],
    ['models', null],
  ];
  for (const [name, values] of wrong) {
    now.clicks = 1;
    assert.deepEqual(
      await call(name, values),
      { code: 'invalid_request' },
      name
    );
  }
  assert.deepEqual(heard, []);
});

test('a question carries what the app read, never what a page says', async (t) => {
  const { ask, sent } = await aChatApp(t);
  const answer = await ask({ replace: TURN });
  assert.ok(answer);
  const { run } = answer.value as { run: string };
  assert.equal(sent().length, 1);
  assert.deepEqual(JSON.parse(sent()[0]?.body ?? ''), {
    question: 'And the rolls?',
    provider: 'ollama',
    model: 'small',
    locale: 'en',
    replace: TURN,
    observed: {
      scope: { kind: 'all' },
      studio: [],
      latest: { id: TURN, createdAt: 5 },
    },
    run,
  });
});

test('nothing is asked of a chat that changed', async (t) => {
  const { call, question, now, say, sent } = await aChatApp(t);
  const asked = await question();
  say.detail = { ...detail(), studio: [{ id: OTHER, updatedAt: 9 }] };
  now.clicks = 1;
  assert.deepEqual(await call('ask', asked), { code: 'stale' });
  assert.equal(sent().length, 0);
  say.detail = detail();
  now.clicks = 1;
  assert.ok((await call('ask', asked))?.value);
});

test('nothing is asked when the model or the search runs elsewhere now', async (t) => {
  const { ask, now, say, sent } = await aChatApp(t);
  const { models } = say;
  say.models = models.map((one) => ({ ...one, place: 'network' }));
  assert.deepEqual(await ask(), { code: 'place_changed' });
  say.models = [];
  assert.deepEqual(await ask(), { code: 'place_changed' });
  say.models = models;
  say.index = { provider: 'google', model: 'words' };
  assert.deepEqual(await ask(), { code: 'search_changed' });
  assert.deepEqual([sent().length, now.asked.length], [0, 0]);
  // The page knows it now, and the person is asked before anything is sent.
  now.button = 0;
  assert.deepEqual(await ask({ search: 'cloud' }), { code: 'cancelled' });
  assert.deepEqual([sent().length, now.asked.length], [0, 1]);
});

test('the page learns who searches', async (t) => {
  const { call, say } = await aChatApp(t);
  const search = async () => {
    const answer = await call('modelsWithClick');
    assert.ok(answer);
    return (answer.value as { search: object }).search;
  };
  say.index = { provider: 'builtin', model: 'small' };
  assert.deepEqual(await search(), { place: 'device' });
  say.index = { provider: 'google', model: 'words' };
  assert.deepEqual(await search(), { place: 'cloud', who: 'Google' });
  say.index = { provider: 'ollama', model: 'words' };
  assert.deepEqual(await search(), { place: 'device' });
  say.index = { provider: 'lmstudio', model: 'words' };
  assert.deepEqual(await search(), { place: 'network' });
  say.index = { provider: 'somebody-new', model: 'words' };
  assert.deepEqual(await search(), { place: 'unknown' });
  say.other.set('GET /api/embeddings/status', (to) => {
    to.statusCode = 500;
    to.end('{"error":"internal_error"}');
  });
  assert.deepEqual(await search(), { place: 'unknown' });
});

test('a model somewhere else needs a yes, once until a restart', async (t) => {
  const { ask, now, sent, say, streams } = await aChatApp(t);
  now.button = 0;
  assert.deepEqual(await ask(CLOUD), { code: 'cancelled' });
  assert.equal(sent().length, 0);
  assert.match(now.asked[0]?.message ?? '', /large \(google server\)/);
  assert.match(
    now.asked[0]?.detail ?? '',
    /may cost money[^]*several requests/
  );
  now.button = 1;
  assert.ok((await ask(CLOUD))?.value);
  assert.ok((await ask(CLOUD))?.value);
  assert.deepEqual([now.asked.length, sent().length], [2, 2]);
  assert.ok((await ask(NETWORK))?.value);
  assert.match(now.asked[2]?.detail ?? '', /http:\/\/10\.0\.0\.7:11434/);
  for (const stream of streams) stream.end('{"type":"done"}\n');
  say.address.lmstudio = FAR.replace('.7', '.8');
  assert.ok((await ask(NETWORK))?.value);
  assert.equal(now.asked.length, 4);
  const again = await aChatApp(t);
  assert.ok((await again.ask(CLOUD))?.value);
  assert.equal(again.now.asked.length, 1);
});

test('LM Studio is on this Mac only when it says that it works alone', async (t) => {
  const { call, now, say } = await aChatApp(t);
  say.models = [NEAR];
  say.usual = { provider: 'lmstudio', model: 'mid', place: 'device' };
  say.address.lmstudio = HERE;
  say.index = { provider: 'lmstudio', model: 'words' };
  const places = async () => {
    const answer = await call('modelsWithClick');
    assert.ok(answer);
    const { models, usual, search } = answer.value as {
      [name in 'usual' | 'search']: { place: string };
    } & { models: { place: string }[] };
    return [models[0]?.place, usual.place, search.place];
  };
  const unsure = ['unsure', 'unsure', 'unsure'];
  for (const link of [undefined, 'on', 'unknown', 'something new']) {
    say.link = link;
    assert.deepEqual(await places(), unsure, String(link));
  }
  say.link = 'off';
  assert.deepEqual(await places(), ['device', 'device', 'device']);
  assert.ok(now.engine);
  now.engine = { ...now.engine, version: '0.6.5' };
  say.link = undefined;
  assert.deepEqual(await places(), unsure);
  say.other.set('GET /api/local-providers/lmstudio', (to) => {
    to.statusCode = 500;
    to.end('{"error":"internal_error"}');
  });
  assert.deepEqual((await places()).slice(0, 2), ['unsure', 'unsure']);
});

for (const [name, link] of NOT_ALONE)
  test(`${name}: no question goes to a model in LM Studio without a yes`, async (t) => {
    const { ask, now, say, sent } = await aChatApp(t);
    say.models = [NEAR];
    say.address.lmstudio = HERE;
    say.link = link;
    now.button = 0;
    assert.deepEqual(await ask({ ...UNSURE, place: 'device' }), {
      code: 'place_changed',
    });
    assert.deepEqual(await ask(UNSURE), { code: 'cancelled' });
    assert.deepEqual([now.asked.length, sent().length], [1, 0]);
    now.button = 1;
    assert.ok((await ask(UNSURE))?.value);
    assert.deepEqual([now.asked.length, sent().length], [2, 1]);
  });

test('LM Link can’t be read at all: no question goes to a model in LM Studio without a yes', async (t) => {
  const { ask, now, say, sent } = await aChatApp(t);
  say.models = [NEAR];
  say.address.lmstudio = HERE;
  say.other.set('GET /api/local-providers/lmstudio', (to) => {
    to.statusCode = 500;
    to.end('{"error":"internal_error"}');
  });
  now.button = 0;
  assert.deepEqual(await ask({ ...UNSURE, place: 'device' }), {
    code: 'place_changed',
  });
  assert.deepEqual(await ask(UNSURE), { code: 'cancelled' });
  assert.deepEqual([now.asked.length, sent().length], [1, 0]);
});

test('LM Link turned on after a question: the next one is not sent as if on this Mac', async (t) => {
  const { ask, now, say, sent } = await aChatApp(t);
  say.models = [NEAR];
  say.address.lmstudio = HERE;
  say.link = 'off';
  assert.ok((await ask({ ...UNSURE, place: 'device' }))?.value);
  assert.deepEqual([now.asked.length, sent().length], [0, 1]);
  say.link = 'on';
  assert.deepEqual(await ask({ ...UNSURE, place: 'device' }), {
    code: 'place_changed',
  });
  assert.deepEqual([now.asked.length, sent().length], [0, 1]);
});

test('LM Studio needs a yes unless it says that it works alone', async (t) => {
  const { ask, now, say, sent } = await aChatApp(t);
  say.models = [NEAR];
  say.address.lmstudio = HERE;
  // A page that was told something else before asks nothing.
  assert.deepEqual(await ask({ ...UNSURE, place: 'device' }), {
    code: 'place_changed',
  });
  assert.equal(now.asked.length, 0);
  now.button = 0;
  assert.deepEqual(await ask(UNSURE), { code: 'cancelled' });
  assert.equal(sent().length, 0);
  const { detail: words = '' } = now.asked[0] ?? {};
  assert.match(words, /may run on another computer/);
  assert.doesNotMatch(words, /cost money/);
  now.button = 1;
  assert.ok((await ask(UNSURE))?.value);
  assert.ok((await ask(UNSURE))?.value);
  assert.deepEqual([now.asked.length, sent().length], [2, 2]);
  say.link = 'off';
  assert.deepEqual(await ask(UNSURE), { code: 'place_changed' });
  assert.ok((await ask({ ...UNSURE, place: 'device' }))?.value);
  assert.deepEqual([now.asked.length, sent().length], [2, 3]);
});

test('one click is one question, also after a yes', async (t) => {
  const { ask, call, question, now, sent } = await aChatApp(t);
  assert.ok((await ask(CLOUD))?.value);
  const asked = await question(CLOUD);
  now.clicks = 1;
  const both = await Promise.all([call('ask', asked), call('ask', asked)]);
  assert.deepEqual([both[1], sent().length], [null, 2]);
});

test('a yes counts for what the dialog said', async (t) => {
  const { ask, now, page, say, sent } = await aChatApp(t);
  now.onAsk = async () => {
    say.address.lmstudio = FAR.replace('.7', '.9');
  };
  assert.deepEqual(await ask(NETWORK), { code: 'place_changed' });
  now.onAsk = async () => {
    say.detail = { ...detail(), studio: [{ id: OTHER, updatedAt: 9 }] };
  };
  assert.deepEqual(await ask(CLOUD), { code: 'stale' });
  now.onAsk = async () => {
    now.files = false;
  };
  assert.deepEqual(await ask(CLOUD), { code: 'unprotected' });
  // That yes is remembered, so the next question needs an app of its own.
  const again = await aChatApp(t);
  again.now.onAsk = async () => {
    const { engine } = again.now;
    again.now.engine = engine && { ...engine, secret: 'after-a-restart' };
  };
  assert.deepEqual(await again.ask(CLOUD), { code: 'offline' });
  assert.equal(again.now.asked.length, 1);
  const other = await aChatApp(t);
  let before = 0;
  other.now.onAsk = async () => {
    other.page.there = false;
    before = other.heard.length;
  };
  assert.equal(await other.ask(CLOUD), null);
  // Not even a look at the chat, for a page that is gone.
  assert.ok(before > 0);
  assert.equal(other.heard.length, before);
  page.there = false;
  for (const app of [again, other]) assert.equal(app.sent().length, 0);
  assert.equal(sent().length, 0);
});

test('one question of the app at a time', async (t) => {
  const { ask, call, now } = await aChatApp(t);
  let second: unknown;
  now.onAsk = async () => {
    now.clicks = 1;
    second = await call('deleteChat', { chat: CHAT });
  };
  assert.ok((await ask(CLOUD))?.value);
  assert.deepEqual([second, now.asked.length], [{ code: 'busy' }, 1]);
});

test('deleting asks first, with a plain title', async (t) => {
  const { call, now, say, heard } = await aChatApp(t);
  const deleted = () =>
    heard.filter(({ method }) => method === 'DELETE').length;
  const hidden = '\u202e\u200b\n\u0007';
  say.detail = detail(`Bread${hidden}daerB ${'x'.repeat(200)}`);
  now.button = 0;
  now.clicks = 1;
  assert.deepEqual(await call('deleteChat', { chat: CHAT }), {
    code: 'cancelled',
  });
  assert.equal(deleted(), 0);
  const message = now.asked[0]?.message ?? '';
  assert.match(message, /^Delete “Bread daerB x{67}…”\?$/);
  now.button = 1;
  now.clicks = 1;
  assert.deepEqual(await call('deleteChat', { chat: CHAT }), { value: null });
  assert.equal(deleted(), 1);
});

test('a page keeps the project that it found', async (t) => {
  const { call, say, heard, aPage } = await aChatApp(t);
  await call('chats');
  say.opens = OTHER;
  await call('chats');
  assert.equal(heard.at(-1)?.headers['x-lumen-project'], PROJECT);
  await call('chats', {}, aPage());
  assert.equal(heard.at(-1)?.headers['x-lumen-project'], OTHER);
});

test('while web search is on, no question goes to a model on the internet', async (t) => {
  const { ask, say, now, heard, sent } = await aChatApp(t);
  const looks = () => heard.filter(({ url }) => url === '/api/web').length;
  // Off: as before, and a yes is remembered.
  assert.ok((await ask(CLOUD))?.value);
  assert.deepEqual([sent().length, now.asked.length], [1, 1]);
  assert.ok(looks() > 0);

  say.web = { on: true, here: false };
  assert.deepEqual(await ask(CLOUD), { code: 'web_on' });
  const other = await aChatApp(t);
  other.say.web = { on: true, here: false };
  assert.deepEqual(await other.ask(CLOUD), { code: 'web_on' });
  assert.equal(other.now.asked.length, 0);
  // Turned on while the person reads the question.
  other.say.web = { on: false };
  other.now.onAsk = async () => {
    other.say.web = { on: true };
  };
  assert.deepEqual(await other.ask(CLOUD), { code: 'web_on' });
  assert.equal(other.sent().length, 0);
  // An answer that says nothing about it is no "off".
  for (const odd of [{}, { on: 'no' }, []]) {
    say.web = odd;
    assert.deepEqual(await ask(CLOUD), { code: 'bad_answer' });
  }
  assert.equal(sent().length, 1);

  // Models elsewhere never search the web, so nothing changes for them.
  say.web = { on: true };
  const before = looks();
  assert.ok((await ask())?.value);
  assert.ok((await ask(NETWORK))?.value);
  assert.deepEqual([sent().length, looks()], [3, before]);
});

test('the person hears that Lumen asks again to look for changes', async (t) => {
  const { ask, say, now, heard, sent } = await aChatApp(t);
  const looks = () =>
    heard.filter(({ url }) => url === '/api/chat-changes/settings').length;
  const told =
    /up to four more requests[^]*cost money with your own key[^]*parts of this chat and some of your records[^]*turn this off/;
  say.changes = { on: false, atOnce: false };
  assert.ok((await ask(CLOUD))?.value);
  assert.doesNotMatch(now.asked[0]?.detail ?? '', told);

  // A yes from while it was off doesn't count for more requests.
  say.changes = { on: true, atOnce: false };
  now.button = 0;
  assert.deepEqual(await ask(CLOUD), { code: 'cancelled' });
  assert.match(now.asked[1]?.detail ?? '', told);
  assert.equal(sent().length, 1);
  now.button = 1;
  assert.ok((await ask(CLOUD))?.value);
  assert.ok((await ask(CLOUD))?.value);
  assert.ok((await ask(NETWORK))?.value);
  assert.match(now.asked[3]?.detail ?? '', /one more request[^]*turn this off/);
  assert.doesNotMatch(now.asked[3]?.detail ?? '', /money/);
  assert.deepEqual([now.asked.length, sent().length], [4, 4]);

  // A model on this Mac costs nothing and sends nothing away.
  const before = looks();
  const free = await aChatApp(t);
  assert.ok((await free.ask())?.value);
  assert.equal(free.now.asked.length, 0);
  assert.ok(
    !free.heard.some(({ url }) => url === '/api/chat-changes/settings')
  );
  assert.equal(looks(), before);

  // Turned on while the person reads the question.
  const other = await aChatApp(t);
  other.say.changes = { on: false };
  other.now.onAsk = async () => {
    other.say.changes = { on: true };
  };
  assert.deepEqual(await other.ask(CLOUD), { code: 'place_changed' });
  // An answer that says nothing about it is no "off".
  for (const odd of [{}, { on: 'no' }, []]) {
    other.say.changes = odd;
    assert.deepEqual(await other.ask(CLOUD), { code: 'bad_answer' });
  }
  assert.equal(other.sent().length, 0);
});

test('the question says it in Vietnamese as well', async (t) => {
  const { ask, now } = await aChatApp(t, { language: 'vi' });
  assert.ok((await ask(CLOUD))?.value);
  assert.match(now.asked[0]?.detail ?? '', /tối đa bốn lượt nữa[^]*tốn tiền/);
});

test('the question is in the language that was chosen last', async (t) => {
  let language: 'en' | 'vi' = 'en';
  const { ask, now } = await aChatApp(t, {
    get language() {
      return language;
    },
  });
  now.button = 0;
  await ask(CLOUD);
  language = 'vi';
  await ask(CLOUD);
  const [english, vietnamese] = now.asked.map(({ detail }) => detail);
  assert.doesNotMatch(english ?? '', /tốn tiền/);
  assert.match(vietnamese ?? '', /tối đa bốn lượt nữa[^]*tốn tiền/);
});

test('only the services that Chat knows are in the list and get a question', async (t) => {
  const { ask, call, say, now, sent } = await aChatApp(t);
  const added = [
    // Servers that the person added, and services that nobody has heard of.
    ...['own-mac-0123456789', 'own-net-0123456789', 'own-web-0123456789'],
    ...['mine', 'openai-2', 'OpenAI', 'ollama '],
  ].map((provider, at) => ({
    ...say.models[at % 3],
    provider,
    // Any name can be given to it, also that of a service.
    label: 'OpenAI',
    model: 'large',
    address: 'https://models.example.com/v1',
  }));
  for (const provider of ['openai', 'anthropic', 'tuturuuu-ai'])
    say.models.push({ ...say.models[2], provider } as (typeof say.models)[0]);
  const usual = say.models.map(({ provider }) => provider);
  say.models.push(...(added as typeof say.models));
  say.usual = added[2] ?? null;
  const { value } = (await call('modelsWithClick')) as {
    value: { models: { provider: string }[]; usual: unknown };
  };
  assert.deepEqual(
    value.models.map(({ provider }) => provider),
    usual
  );
  assert.equal(value.usual, null);
  for (const { provider, model, place } of added)
    assert.equal((await ask({ provider, model, place }))?.value, undefined);
  for (const { provider, model, place } of added.slice(0, 5))
    assert.deepEqual(await ask({ provider, model, place }), {
      code: 'place_changed',
    });
  assert.deepEqual([sent().length, now.asked.length], [0, 0]);
});

test('the engine without a web is not asked about it', async (t) => {
  const { ask, say, now, heard, sent } = await aChatApp(t);
  say.web = { on: true };
  now.engine = now.engine && { ...now.engine, version: '0.6.5' };
  assert.ok((await ask(CLOUD))?.value);
  assert.equal(sent().length, 1);
  assert.ok(!heard.some(({ url }) => url === '/api/web'));
});

test('no engine, another engine, a lock and samples say so', async (t) => {
  const { call, now, heard } = await aChatApp(t);
  const engine = now.engine;
  now.engine = null;
  assert.deepEqual(await call('running'), { code: 'offline' });
  assert.equal(now.starts, 0);
  assert.deepEqual(await call('chats'), { code: 'offline' });
  assert.equal(now.starts, 1);
  for (const version of ['0.6.4', '0.6.50', '0.7.1', '0.8.0', '10.7.0']) {
    now.engine = engine && { ...engine, version };
    assert.deepEqual(await call('chats'), { code: 'other_version' });
  }
  assert.deepEqual(heard, []);
  for (const version of ['0.6.5', '0.7.0']) {
    now.engine = engine && { ...engine, version };
    assert.ok((await call('chats'))?.value, version);
  }
  heard.length = 0;
  now.engine = engine;
  now.isOpen = false;
  assert.equal(await call('chats'), null);
  assert.deepEqual(heard, []);
  const samples = await aChatApp(t, { samples: true });
  assert.ok((await samples.call('chats'))?.value);
  assert.deepEqual(await samples.call('newChat'), { code: 'not_with_samples' });
  assert.deepEqual(await samples.call('modelsWithClick'), {
    code: 'not_with_samples',
  });
});

test('the first call waits for an engine that starts', async (t) => {
  const started = Promise.withResolvers<boolean>();
  const { call, now } = await aChatApp(t, { start: () => started.promise });
  const engine = now.engine;
  now.engine = null;
  const all = Promise.all([
    call('chats'),
    call('modelsWithClick'),
    call('running'),
  ]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  now.engine = engine;
  started.resolve(true);
  for (const answer of await all) assert.ok(answer?.value);
});

test('changes need the app’s own files, and an unclear end is said', async (t) => {
  const { call, now, say, heard } = await aChatApp(t);
  now.files = false;
  assert.deepEqual(await call('newChat'), { code: 'unprotected' });
  assert.ok(!heard.some(({ method }) => method === 'POST'));
  now.files = true;
  const change = { chat: CHAT, pinned: true };
  say.other.set(`PATCH /api/chat/${CHAT}`, (to) => void to.destroy());
  assert.deepEqual(await call('label', change), { code: 'unknown' });
  say.other.set(`PATCH /api/chat/${CHAT}`, (to) => {
    to.statusCode = 404;
    to.end('{"error":"not_found","text":"/a/path"}');
  });
  assert.deepEqual(await call('label', change), { code: 'not_found' });
});

test('what opens a question of the app is known to the other parts of it', async (t) => {
  const { table, now, question } = await aChatApp(t);
  const own = createOwnCalls([table], () => true);
  const page = { project: null, isCurrent: () => true };
  const asking = { wasClicked: () => true, page };
  const values = await question(CLOUD);
  let second: unknown;
  now.onAsk = async () => {
    second = await own('chat.deleteChat', { chat: CHAT }, asking);
  };
  await own('chat.ask', values, asking);
  assert.deepEqual(second, { ok: false, why: 'failed' });
  assert.equal(now.asked.length, 1);
});
