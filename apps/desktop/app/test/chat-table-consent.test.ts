import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aChatApp,
  CLOUD,
  detail,
  FAR,
  HERE,
  NEAR,
  NETWORK,
  NOT_ALONE,
  OTHER,
  UNSURE,
} from './chat-help.ts';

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
