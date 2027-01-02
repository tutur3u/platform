import assert from 'node:assert/strict';
import test from 'node:test';
import type { Preferred } from '../src/main/chat/preferred.ts';
import { aChatApp, detail, thread } from './chat-help.ts';

const off = { values: { 'default.ask.provider': 'off' }, dataDir: 'x' };
const on = { values: { 'default.ask.provider': null }, dataDir: 'x' };
const CLOUD = { provider: 'google', model: 'large', place: 'cloud' };

async function start(t: test.TestContext, settings: object = on) {
  const now = { chosen: null as Preferred | null, settings };
  const app = await aChatApp(t, { preferred: () => now.chosen });
  app.say.other.set('GET /api/settings', (to) => {
    to.end(JSON.stringify(now.settings));
  });
  const usual = async () => {
    const { value } = (await app.call('modelsWithClick')) as any;
    return value.usual;
  };
  return { ...app, choice: now, usual };
}

test('without the hook all is as it was, and nothing more is asked', async (t) => {
  const { call, heard, say } = await aChatApp(t);
  say.usual = CLOUD;
  const { value } = (await call('modelsWithClick')) as any;
  assert.deepEqual(value.usual, CLOUD);
  assert.ok(!heard.some(({ url }) => url === '/api/settings'));
});

test('Chat begins with what the person chose, where it runs now', async (t) => {
  const { choice, say, usual } = await start(t);
  choice.chosen = { provider: 'google', model: 'large' };
  assert.deepEqual(await usual(), CLOUD);
  // The same name at another service is another model.
  say.models.push({ ...say.models[2]!, provider: 'openai' });
  choice.chosen = { provider: 'openai', model: 'large' };
  assert.deepEqual(await usual(), { ...CLOUD, provider: 'openai' });
  // It moved, so a page is told the place of now.
  say.models[0] = { ...say.models[0]!, place: 'network' };
  choice.chosen = { provider: 'ollama', model: 'small' };
  assert.equal((await usual()).place, 'network');
});

test('a program that may not work alone is told as unsure', async (t) => {
  const { choice, say, usual } = await start(t);
  say.models[1] = { ...say.models[1]!, place: 'device' };
  choice.chosen = { provider: 'lmstudio', model: 'mid' };
  assert.equal((await usual()).place, 'unsure');
  say.link = 'off';
  assert.equal((await usual()).place, 'device');
});

test('without a choice, or once it is gone, no model elsewhere is offered', async (t) => {
  const { choice, say, usual } = await start(t);
  // Lumen's own choice is for its own work.
  say.usual = CLOUD;
  assert.equal(await usual(), null);
  choice.chosen = { provider: 'google', model: 'large' };
  say.models.splice(2);
  assert.equal(await usual(), null);
});

test('off in Lumen wins: no model is offered and no question is sent', async (t) => {
  const { ask, call, choice, sent } = await start(t, off);
  choice.chosen = { provider: 'google', model: 'large' };
  const { value } = (await call('modelsWithClick')) as any;
  assert.deepEqual([value.models, value.usual], [[], null]);
  const { place, provider, model } = CLOUD;
  const answer = await ask({ provider, model, place });
  assert.deepEqual(answer, { code: 'place_changed' });
  assert.deepEqual(await ask(), { code: 'place_changed' });
  assert.deepEqual(sent(), []);
  // Unreadable is not on.
  choice.settings = {};
  assert.deepEqual(await ask(), { code: 'bad_answer' });
  assert.deepEqual(sent(), []);
});

test('the choice is no yes: Chat still asks, and again at another place', async (t) => {
  const { ask, choice, now, say, sent } = await start(t);
  choice.chosen = { provider: 'google', model: 'large' };
  const { place, provider, model } = CLOUD;
  now.button = 0;
  assert.deepEqual(await ask({ provider, model, place }), {
    code: 'cancelled',
  });
  assert.equal(now.asked.length, 1);
  assert.deepEqual(sent(), []);
  // A model that was on this Mac when it was chosen.
  choice.chosen = { provider: 'ollama', model: 'small' };
  say.models[0] = { ...say.models[0]!, place: 'network' };
  say.address.ollama = 'http://10.0.0.7:11434/v1';
  assert.deepEqual(await ask(), { code: 'place_changed' });
  assert.deepEqual(await ask({ place: 'network' }), { code: 'cancelled' });
  assert.equal(now.asked.length, 2);
  assert.deepEqual(sent(), []);
});

test('first Send resolves the current local choice without opening the menu', async (t) => {
  const app = await start(t);
  app.choice.chosen = { provider: 'google', model: 'large' };
  assert.deepEqual(await app.call('preferred'), { value: app.choice.chosen });
  assert.equal(app.heard.length, 0);
  app.choice.chosen = { provider: 'ollama', model: 'small' };
  const { chat, question, locale, seen } = await app.question();
  app.now.clicks = 1;
  assert.ok(
    (
      await app.call('ask', {
        chat,
        question,
        locale,
        seen,
        resolve: true,
        picked: null,
      })
    )?.value
  );
  assert.equal(app.sent().length, 1);
  assert.equal(JSON.parse(app.sent()[0]!.body).provider, 'ollama');
  assert.equal(app.now.asked.length, 0);
});

test('missing or disabled defaults never fall back to an online model', async (t) => {
  const app = await start(t);
  app.choice.chosen = { provider: 'ollama', model: 'gone' };
  const { chat, question, locale, seen } = await app.question();
  for (const settings of [on, off]) {
    app.choice.settings = settings;
    app.heard.length = 0;
    app.now.clicks = 1;
    assert.deepEqual(
      await app.call('ask', {
        chat,
        question,
        locale,
        seen,
        resolve: true,
        picked: null,
      }),
      { code: 'place_changed' }
    );
    if (settings === off)
      assert.ok(!app.heard.some(({ url }) => url === '/api/models/choices'));
  }
  assert.deepEqual(app.sent(), []);
});

test('without any model, Send says so, and one that comes later answers', async (t) => {
  const app = await start(t);
  const all = app.say.models.splice(0);
  const { chat, question, locale, seen } = await app.question();
  const values = { chat, question, locale, seen, resolve: true, picked: null };
  app.now.clicks = 1;
  assert.deepEqual(await app.call('ask', values), { code: 'no_model' });
  assert.deepEqual(app.sent(), []);
  // Nothing was started again in between.
  app.say.models.push(all[0]!);
  app.now.clicks = 1;
  assert.ok((await app.call('ask', values))?.value);
  assert.equal(app.sent().length, 1);
  // Off is another matter: it is no reason to get a model.
  app.say.models.splice(0);
  app.choice.settings = off;
  app.now.clicks = 1;
  assert.deepEqual(await app.call('ask', values), { code: 'place_changed' });
});

test('a default changed during confirmation cancels the pending send', async (t) => {
  const app = await start(t);
  app.choice.chosen = { provider: 'google', model: 'large' };
  app.now.onAsk = async () => {
    app.choice.chosen = { provider: 'ollama', model: 'small' };
  };
  const { chat, question, locale, seen } = await app.question();
  app.now.clicks = 1;
  assert.deepEqual(
    await app.call('ask', {
      chat,
      question,
      locale,
      seen,
      resolve: true,
      picked: null,
    }),
    { code: 'place_changed' }
  );
  assert.equal(app.now.asked.length, 1);
  assert.deepEqual(app.sent(), []);
});

test('one click covers a slow new chat and the first question', async (t) => {
  const app = await start(t);
  app.choice.chosen = { provider: 'ollama', model: 'small' };
  app.say.detail = { ...detail(), turns: [] };
  app.say.other.set('POST /api/chat', (to) => {
    setTimeout(() => to.end(JSON.stringify(thread())), 1100);
  });
  const input = { first: true, picked: null, question: 'Bread?', locale: 'en' };
  assert.equal(await app.call('ask', input), null);
  assert.equal(app.heard.length, 0);
  app.now.clicks = 1;
  const answer = await app.call('ask', input);
  assert.ok((answer?.value as { run?: string })?.run);
  assert.equal(app.now.clicks, 0);
  assert.equal(app.sent().length, 1);
});

test('resolved questions remember consent only for the same destination', async (t) => {
  const app = await start(t);
  const send = async () => {
    const { chat, question, locale, seen } = await app.question();
    app.now.clicks = 1;
    assert.ok(
      (
        await app.call('ask', {
          chat,
          question,
          locale,
          seen,
          resolve: true,
          picked: null,
        })
      )?.value
    );
  };
  app.choice.chosen = { provider: 'google', model: 'large' };
  await send();
  await send();
  assert.equal(app.sent().length, 2);
  assert.equal(app.now.asked.length, 1);
  app.choice.chosen = { provider: 'lmstudio', model: 'mid' };
  await send();
  assert.equal(app.now.asked.length, 2);
});
