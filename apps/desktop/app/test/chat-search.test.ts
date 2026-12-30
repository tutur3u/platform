import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aChatApp,
  CLOUD,
  FAR,
  HERE,
  line,
  NETWORK,
  NOT_ALONE,
  OTHER,
  PROJECT,
} from './chat-help.ts';

/** What Lumen says about its search, and what the page then says of it. */
const GOOGLE = { provider: 'google', model: 'words' };
const SERVER = { provider: 'lmstudio', model: 'words' };
const NEW = { provider: 'somebody-new', model: 'words' };
const IN_CLOUD = { search: 'cloud' };
const IN_NETWORK = { search: 'network' };
const UNKNOWN = { search: 'unknown' };
const UNSURE = { search: 'unsure' };

type App = Awaited<ReturnType<typeof aChatApp>>;
/** All that the last question over the window said. */
const said = ({ now }: App) => {
  const last = now.asked.at(-1);
  assert.ok(last);
  return `${last.message}\n${last.detail}`;
};
const counts = ({ now, sent }: App) => [now.asked.length, sent().length];

test('with everything on this Mac nobody is asked', async (t) => {
  const app = await aChatApp(t);
  for (const index of [
    { provider: 'off', model: '' },
    { provider: 'builtin', model: 'small' },
    { provider: 'ollama', model: 'words' },
  ]) {
    app.say.index = index;
    assert.ok((await app.ask())?.value);
  }
  assert.deepEqual(counts(app), [0, 3]);
});

test('a search on the internet needs a yes, also with a model on this Mac', async (t) => {
  const app = await aChatApp(t);
  app.say.index = GOOGLE;
  app.now.button = 0;
  assert.deepEqual(await app.ask(IN_CLOUD), { code: 'cancelled' });
  assert.deepEqual(counts(app), [1, 0]);
  assert.match(said(app), /^Send your question to Google\?\n/);
  assert.match(
    said(app),
    /written on this Mac by small \(ollama server\)[^]*sends your question to Google[^]*may cost money/
  );
  // Nothing else than the question goes there with this model.
  assert.doesNotMatch(said(app), /earlier messages|search words/);

  app.now.button = 1;
  assert.ok((await app.ask(IN_CLOUD))?.value);
  assert.ok((await app.ask(IN_CLOUD))?.value);
  assert.deepEqual(counts(app), [2, 2]);
});

test('a search in the network needs a yes for exactly its address', async (t) => {
  const app = await aChatApp(t);
  app.say.index = SERVER;
  app.now.button = 0;
  assert.deepEqual(await app.ask(IN_NETWORK), { code: 'cancelled' });
  assert.deepEqual(counts(app), [1, 0]);
  assert.match(
    said(app),
    /^Send your question to another computer\?\n[^]*written on this Mac[^]*http:\/\/10\.0\.0\.7:11434/
  );
  assert.doesNotMatch(said(app), /money/);

  app.now.button = 1;
  assert.ok((await app.ask(IN_NETWORK))?.value);
  assert.ok((await app.ask(IN_NETWORK))?.value);
  assert.deepEqual(counts(app), [2, 2]);
  app.say.address.lmstudio = FAR.replace('.7', '.8');
  assert.ok((await app.ask(IN_NETWORK))?.value);
  assert.deepEqual(counts(app), [3, 3]);
  assert.match(said(app), /http:\/\/10\.0\.0\.8:11434/);
});

test('a search that can’t be told needs a yes each time', async (t) => {
  const app = await aChatApp(t);
  app.say.index = NEW;
  app.now.button = 0;
  assert.deepEqual(await app.ask(UNKNOWN), { code: 'cancelled' });
  assert.deepEqual(counts(app), [1, 0]);
  assert.match(
    said(app),
    /^Send your question\? It may leave this Mac\.\n[^]*written on this Mac[^]*can’t tell where[^]*asked each time/
  );
  app.now.button = 1;
  assert.ok((await app.ask(UNKNOWN))?.value);
  assert.ok((await app.ask(UNKNOWN))?.value);
  assert.deepEqual(counts(app), [3, 2]);
  // The same when Lumen gives no answer about it.
  app.say.other.set('GET /api/embeddings/status', (to) => {
    to.statusCode = 500;
    to.end('{"error":"internal_error"}');
  });
  app.now.button = 0;
  assert.deepEqual(await app.ask(UNKNOWN), { code: 'cancelled' });
  assert.deepEqual(counts(app), [4, 2]);
});

test('beside a model elsewhere the search is named as well', async (t) => {
  const app = await aChatApp(t);
  app.now.button = 0;
  const cases: [object, object, object, RegExp][] = [
    [
      CLOUD,
      GOOGLE,
      IN_CLOUD,
      /^Send your question to large[^]*sends your question to Google[^]*Its search words go the same way/,
    ],
    [
      CLOUD,
      SERVER,
      IN_NETWORK,
      /^Send your question to large[^]*to another computer: http:\/\/10\.0\.0\.7:11434[^]*Its search words/,
    ],
    [
      CLOUD,
      NEW,
      UNKNOWN,
      /^Send your question to large[^]*can’t tell where[^]*Its search words[^]*asked each time/,
    ],
    [
      NETWORK,
      GOOGLE,
      IN_CLOUD,
      /^Send your question to mid[^]*sends your question to Google/,
    ],
  ];
  for (const [model, index, search, words] of cases) {
    app.say.index = index;
    assert.deepEqual(await app.ask({ ...model, ...search }), {
      code: 'cancelled',
    });
    assert.match(said(app), words);
  }
  // Only a model on the internet looks for more records by itself.
  assert.doesNotMatch(said(app), /search words/);
  app.say.index = { provider: 'off', model: '' };
  assert.deepEqual(await app.ask(CLOUD), { code: 'cancelled' });
  assert.doesNotMatch(said(app), /Google|find records that fit/);
  assert.deepEqual(counts(app), [5, 0]);
});

test('a yes counts for one project, one model and one search', async (t) => {
  const app = await aChatApp(t);
  /** One question that is sent, and its answer ends at once. */
  const send = async (asked: object, page = app.page) => {
    assert.ok((await app.ask(asked, page))?.value);
    app.streams.at(-1)?.end(line({ type: 'done' }));
    return app.now.asked.length;
  };
  app.say.models.push({ ...app.say.models[0], model: 'second' } as never);
  assert.equal(await send(CLOUD), 1);
  app.say.index = GOOGLE;
  // The yes for the model was given while the search ran on this Mac.
  assert.equal(await send({ ...CLOUD, ...IN_CLOUD }), 2);
  // The one for both counts for no other model, also not on this Mac.
  assert.equal(await send(IN_CLOUD), 3);
  assert.equal(await send({ ...IN_CLOUD, model: 'second' }), 4);
  app.say.index = SERVER;
  assert.equal(await send(IN_NETWORK), 5);
  app.say.index = GOOGLE;
  assert.equal(await send(IN_CLOUD), 5);
  // Another page that found another project.
  app.say.opens = OTHER;
  assert.equal(await send(IN_CLOUD, app.aPage()), 6);
  assert.deepEqual(
    app
      .sent()
      .slice(-2)
      .map(({ headers }) => headers['x-lumen-project']),
    [PROJECT, OTHER]
  );
});

test('nothing is sent when the search changes while the person reads', async (t) => {
  const app = await aChatApp(t);
  const change = (to: () => void) => {
    app.now.onAsk = async () => to();
  };
  app.say.index = GOOGLE;
  change(() => {
    app.say.index = SERVER;
  });
  assert.deepEqual(await app.ask(IN_CLOUD), { code: 'search_changed' });
  // The same place, but another computer.
  change(() => {
    app.say.address.lmstudio = FAR.replace('.7', '.9');
  });
  assert.deepEqual(await app.ask(IN_NETWORK), { code: 'search_changed' });
  // It can't be told any more.
  change(() => {
    app.say.index = NEW;
  });
  assert.deepEqual(await app.ask(IN_NETWORK), { code: 'search_changed' });
  assert.deepEqual(counts(app), [3, 0]);
});

test('the address of a search is for the window and never for the page', async (t) => {
  const app = await aChatApp(t);
  app.say.index = SERVER;
  const list = await app.call('modelsWithClick');
  const { search } = (list?.value ?? {}) as { search?: object };
  assert.deepEqual(search, { place: 'network' });
  assert.ok(!JSON.stringify(list).includes('10.0.0.7'));
  app.say.address.lmstudio = HERE;
  app.say.link = 'off';
  assert.ok((await app.ask())?.value);
  assert.deepEqual(counts(app), [0, 1]);
});

for (const [name, link] of NOT_ALONE)
  test(`${name}: no question goes to a search in LM Studio without a yes`, async (t) => {
    const app = await aChatApp(t);
    app.say.index = SERVER;
    app.say.address.lmstudio = HERE;
    app.say.link = link;
    app.now.button = 0;
    assert.deepEqual(await app.ask(), { code: 'search_changed' });
    assert.deepEqual(await app.ask(UNSURE), { code: 'cancelled' });
    assert.deepEqual(counts(app), [1, 0]);
    app.now.button = 1;
    assert.ok((await app.ask(UNSURE))?.value);
    assert.deepEqual(counts(app), [2, 1]);
  });

test('LM Link can’t be read at all: no question goes to a search in LM Studio without a yes', async (t) => {
  const app = await aChatApp(t);
  app.say.index = SERVER;
  app.say.other.set('GET /api/local-providers/lmstudio', (to) => {
    to.statusCode = 500;
    to.end('{"error":"internal_error"}');
  });
  app.now.button = 0;
  assert.deepEqual(await app.ask(), { code: 'search_changed' });
  assert.deepEqual(await app.ask(UNKNOWN), { code: 'cancelled' });
  assert.deepEqual(counts(app), [1, 0]);
});

test('a search in LM Studio needs a yes unless it works alone', async (t) => {
  const app = await aChatApp(t);
  app.say.index = SERVER;
  app.say.address.lmstudio = HERE;
  // The page was told that it stays here.
  assert.deepEqual(await app.ask(), { code: 'search_changed' });
  app.now.button = 0;
  assert.deepEqual(await app.ask(UNSURE), { code: 'cancelled' });
  assert.deepEqual(counts(app), [1, 0]);
  assert.match(
    said(app),
    /^Send your question\? It may leave this Mac\.\n[^]*may run on another computer/
  );
  assert.doesNotMatch(said(app), /money|internet/);
  app.now.button = 1;
  assert.ok((await app.ask(UNSURE))?.value);
  assert.ok((await app.ask(UNSURE))?.value);
  assert.deepEqual(counts(app), [2, 2]);
});

test('the window says it in Vietnamese as well', async (t) => {
  const app = await aChatApp(t, { language: 'vi' });
  const cases: [object, object, RegExp][] = [
    [GOOGLE, IN_CLOUD, /^Gửi câu hỏi của bạn tới Google\?[^]*máy Mac này/],
    [SERVER, IN_NETWORK, /tới một máy tính khác: http:\/\/10\.0\.0\.7:11434/],
    [NEW, UNKNOWN, /có thể rời khỏi máy Mac này[^]*không xác định được/],
    [
      GOOGLE,
      { ...CLOUD, ...IN_CLOUD },
      /tới large[^]*tới Google[^]*Các từ mà mô hình dùng để tìm/,
    ],
  ];
  app.now.button = 0;
  for (const [index, asked, words] of cases) {
    app.say.index = index;
    assert.deepEqual(await app.ask(asked), { code: 'cancelled' });
    assert.match(said(app), words);
  }
  assert.deepEqual(counts(app), [4, 0]);
});
