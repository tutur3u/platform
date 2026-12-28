import assert from 'node:assert/strict';
import test from 'node:test';
import type { Preferred } from '../src/main/chat/preferred.ts';
import { aChatApp } from './chat-help.ts';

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
    const { value } = (await app.call('models')) as any;
    return value.usual;
  };
  return { ...app, choice: now, usual };
}

test('without the hook all is as it was, and nothing more is asked', async (t) => {
  const { call, heard, say } = await aChatApp(t);
  say.usual = CLOUD;
  const { value } = (await call('models')) as any;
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
  const { value } = (await call('models')) as any;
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
