import assert from 'node:assert/strict';
import test from 'node:test';
import { knownIdle, nativeSession } from '../src/main/engine/answers.ts';
import { aChatApp, CHAT, line, RUN, until } from './chat-help.ts';

type Far = {
  change: number;
  state: string;
  text: string;
  code?: string;
  read?: true;
};

async function asked(t: test.TestContext, given = {}) {
  const app = await aChatApp(t, given);
  const start = async () => {
    const answer = await app.ask();
    assert.ok(answer?.value);
    const { run } = answer.value as { run: string };
    const stream = app.streams.at(-1);
    assert.ok(stream);
    const next = async (after = 0, from = app.page) =>
      app.call('next', { run, after }, from) as Promise<{
        value?: Far;
        code?: string;
      }>;
    /** The state once it says this. */
    const state = async (wanted: (far: Far) => boolean) => {
      let far: Far = { change: 0, state: '', text: '' };
      for (let round = 0; round < 40 && !wanted(far); round += 1) {
        const { value } = await next(far.change);
        assert.ok(value);
        far = value;
      }
      assert.ok(wanted(far), JSON.stringify(far).slice(0, 200));
      return far;
    };
    return { run, stream, next, state };
  };
  return { ...app, start };
}

test('the page gets all words so far, also when some are taken back', async (t) => {
  const { start } = await asked(t);
  const { stream, state } = await start();
  stream.write(line({ type: 'waiting', waiting: true }));
  stream.write(line({ type: 'step', step: { kind: 'search', elapsedMs: 1 } }));
  stream.write(line({ type: 'delta', text: 'Let me look, dear' }));
  const before = await state(({ text }) => text === 'Let me look, dear');
  stream.write(line({ type: 'again' }));
  stream.write(line({ type: 'delta', text: 'At ăn' }));
  const after = await state(({ text }) => text === 'At ăn');
  assert.ok(after.change > before.change);
  stream.end(line({ type: 'done', detail: { turns: [] } }));
  const end = await state(({ state: now }) => now === 'done');
  assert.deepEqual(Object.keys(end), ['change', 'state', 'text']);
});

test('that the model began is said once the engine says so', async (t) => {
  const { start } = await asked(t);
  const { stream, state } = await start();
  stream.write(line({ type: 'step', step: { kind: 'answer', elapsedMs: 1 } }));
  const before = await state(({ change }) => change > 0);
  assert.equal(before.read, undefined);
  stream.write(line({ type: 'read' }));
  await state(({ read }) => read === true);
  stream.write(line({ type: 'delta', text: 'Hi' }));
  assert.equal((await state(({ text }) => text === 'Hi')).read, true);
  stream.end(line({ type: 'done', detail: { turns: [] } }));
  await state(({ state: now }) => now === 'done');
});

test('a line arrives whole, however it is cut', async (t) => {
  const { start } = await asked(t);
  const { stream, state } = await start();
  const bytes = Buffer.from(
    line({ type: 'delta', text: 'Bánh mì ' }) +
      line({ type: 'delta', text: 'nóng' })
  );
  for (const byte of bytes) {
    stream.write(Buffer.from([byte]));
    await new Promise((resolve) => setImmediate(resolve));
  }
  await state(({ text }) => text === 'Bánh mì nóng');
});

test('an answer with something deleted for good leaves no word', async (t) => {
  const { start } = await asked(t);
  const { stream, state } = await start();
  stream.write(line({ type: 'delta', text: 'The secret recipe' }));
  await state(({ text }) => text !== '');
  stream.end(line({ type: 'error', code: 'answer_erased' }));
  const end = await state(({ state: now }) => now === 'failed');
  assert.deepEqual([end.text, end.code], ['', 'answer_erased']);
});

test('a long chat in the last line is no failure, and is asked once', async (t) => {
  const { start, sent } = await asked(t);
  const { stream, state } = await start();
  stream.write(line({ type: 'delta', text: 'Yes.' }));
  stream.end(line({ type: 'done', detail: 'x'.repeat(1_100_000) }));
  const end = await state(
    ({ state: now }) => now === 'done' || now === 'failed'
  );
  assert.deepEqual([end.state, end.text, sent().length], ['done', 'Yes.', 1]);
});

for (const [what, end] of [
  ['a broken line', '{"type":\n'],
  ['a line without a type', '7\n'],
  [
    'a line that is too long',
    line({ type: 'delta', text: 'x'.repeat(1_100_000) }),
  ],
  ['an end without a word', ''],
] as const)
  test(`${what} ends as not known`, async (t) => {
    const { start, call } = await asked(t);
    const { stream, state } = await start();
    stream.end(end);
    const far = await state(({ state: now }) => now === 'failed');
    assert.deepEqual([far.code, far.text], ['unknown', '']);
    assert.ok((await call('chats'))?.value);
  });

test('silence and an engine that dies end as not known', async (t) => {
  const quiet = await asked(t, { times: { silence: 60, next: 20 } });
  const one = await quiet.start();
  assert.equal(
    (await one.state(({ state }) => state === 'failed')).code,
    'unknown'
  );
  const dying = await asked(t);
  const two = await dying.start();
  dying.server.closeAllConnections();
  assert.equal(
    (await two.state(({ state }) => state === 'failed')).code,
    'unknown'
  );
});

test('very many words are cut, and the end is still seen', async (t) => {
  const { start } = await asked(t);
  const { stream, state } = await start();
  for (let turn = 0; turn < 5; turn += 1)
    stream.write(line({ type: 'delta', text: 'x'.repeat(5_000) }));
  assert.equal(
    (await state(({ text }) => text.length >= 20_000)).text.length,
    20_000
  );
  stream.end(line({ type: 'done' }));
  await state(({ state: now }) => now === 'done');
});

test('a page that left hears nothing more, and the engine goes on', async (t) => {
  const { start, page, aPage, call, streams, say, heard } = await asked(t);
  const { run, stream, next } = await start();
  stream.write(line({ type: 'delta', text: 'At' }));
  const later = aPage();
  assert.deepEqual(await next(0, later), { code: 'not_found' });
  assert.deepEqual(await call('stop', { chat: CHAT, run }, later), {
    code: 'not_found',
  });
  let isClosed = false;
  stream.on('close', () => {
    isClosed = true;
  });
  page.there = false;
  assert.equal(await next(), null);
  await call('chats', {}, later);
  await until(() => isClosed);
  assert.ok(!heard.some(({ url }) => url.endsWith('/stop')));
  assert.deepEqual(await call('join', { chat: CHAT, run }, later), {
    code: 'not_found',
  });
  say.answers = [{ chat: CHAT, run, state: 'writing', question: 'private' }];
  assert.deepEqual(await call('running', {}, later), {
    value: [{ chat: CHAT, run, state: 'writing' }],
  });
  assert.deepEqual(await call('join', { chat: CHAT, run }, later), {
    value: { run },
  });
  streams
    .at(-1)
    ?.write(
      line({ type: 'joined', waiting: false, far: { text: 'At noon', age: 1 } })
    );
  await until(
    () => heard.at(-1)?.url === `/api/chat/${CHAT}/answer?run=${run}`
  );
  let far = (await next(0, later)).value;
  if (!far?.text) far = (await next(far?.change ?? 0, later)).value;
  assert.deepEqual([far?.state, far?.text], ['writing', 'At noon']);
});

test('stop names the answer', async (t) => {
  const { start, call, heard } = await asked(t);
  const { run } = await start();
  assert.deepEqual(await call('stop', { chat: CHAT, run }), { value: null });
  assert.deepEqual(JSON.parse(heard.at(-1)?.body ?? ''), { run });
  assert.deepEqual(await call('stop', { chat: CHAT, run: RUN }), {
    code: 'not_found',
  });
});

test('four answers are read at once, and two rounds wait', async (t) => {
  const { start, ask, call, sent } = await asked(t, { times: { next: 80 } });
  const runs = [await start(), await start(), await start(), await start()];
  assert.deepEqual(await ask(), { code: 'busy' });
  assert.equal(sent().length, 4);
  const waiting = runs.slice(0, 3).map(({ next }) => next());
  const [one, two, three] = await Promise.all(waiting);
  assert.ok(one?.value && two?.value);
  assert.deepEqual(three, { code: 'busy' });
  runs[0]?.stream.end(line({ type: 'done' }));
  await runs[0]?.state(({ state }) => state === 'done');
  assert.ok((await call('seenAnswer', { chat: CHAT }))?.value === null);
  assert.ok((await ask())?.value);
});

test('an engine that refuses the question is told apart from silence', async (t) => {
  const { ask, say } = await asked(t);
  const at = `POST /api/chat/${CHAT}/send`;
  say.other.set(at, (to) => {
    to.statusCode = 409;
    to.end('{"error":"chat_stale"}');
  });
  assert.deepEqual(await ask(), { code: 'stale' });
  say.other.set(at, (to) => void to.destroy());
  assert.deepEqual(await ask(), { code: 'unknown' });
  say.other.set(at, (to) => {
    to.statusCode = 500;
    to.end('{"error":"internal_error"}');
  });
  assert.deepEqual(await ask(), { code: 'unknown' });
});

test('a web refusal after a delta clears the partial answer and keeps the reason', async (t) => {
  const { start, sent } = await asked(t);
  const { stream, state } = await start();
  stream.write(line({ type: 'delta', text: 'Unfinished' }));
  await state(({ text }) => text === 'Unfinished');
  stream.end(line({ type: 'error', code: 'web_ours' }));
  const end = await state(({ state: now }) => now === 'failed');
  assert.equal(end.code, 'web_ours');
  assert.equal(end.text, '');
  assert.equal(sent().length, 1);
});

test('streamed progress exposes stage names without tool payloads or model text', async (t) => {
  const { start } = await asked(t);
  const { stream, state } = await start();
  stream.write(line({ type: 'thinking', text: 'private', kind: 'full' }));
  stream.write(
    line({ type: 'step', step: { kind: 'search', lookup: 'private' } })
  );
  stream.write(line({ type: 'delta', text: 'Bread' }));
  const far = await state(({ text }) => text === 'Bread');
  assert.deepEqual(Reflect.get(far, 'stages'), ['thinking', 'search']);
  assert.equal(JSON.stringify(far).includes('private'), false);
  stream.end(line({ type: 'error', code: 'answer_erased' }));
  const failed = await state(({ state }) => state === 'failed');
  assert.equal('stages' in failed, false);
});

test('only the engine finishing a native answer proves it idle', async (t) => {
  let closing = true;
  const chat = await asked(t, { canAsk: () => !closing });
  const engine = chat.now.engine;
  assert.ok(engine);
  assert.equal(knownIdle(engine), false);
  nativeSession(engine);
  assert.equal(knownIdle(engine), true);
  await chat.ask();
  assert.equal(chat.sent().length, 0);
  closing = false;
  const first = await chat.start();
  assert.equal(knownIdle(engine), false);
  first.stream.end(line({ type: 'done', detail: { turns: [] } }));
  await first.state((far) => far.state === 'done');
  assert.equal(knownIdle(engine), true);
  const second = await chat.start();
  second.stream.end();
  await second.state((far) => far.state === 'failed');
  assert.equal(knownIdle(engine), false);
});
