import assert from 'node:assert/strict';
import test from 'node:test';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { aChatApp, CHAT, CLOUD } from './chat-help.ts';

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
