import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { isWritingOwn } from '../src/main/engine/answers.ts';
import type { ValReply } from '../src/shared/val/actions.ts';
import type { ValChat } from '../src/main/val/actions.ts';
import { aChatApp, CHAT, CLOUD, detail, until } from './chat-help.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';

const LATER = '66666666-6666-4666-8666-666666666666';
const VAL = { provider: 'rmit-val', model: 'one', place: 'cloud' };
const turn = (more: object) => ({ ...detail().turns[0], sources: [], ...more });
/** A chat in which two services have answered. */
const mixed = () => ({
  ...detail(),
  turns: [
    turn({ question: 'Secret of the bakery?', answer: 'Rye.' }),
    turn({
      ...{ id: LATER, question: 'Hello Val', answer: 'Hello.', createdAt: 6 },
      ...{ provider: VAL.provider, model: VAL.model },
    }),
  ],
});

type Asked = Parameters<ValChat['ask']>;
/** RMIT Val that is not one. Each question waits for what the test says. */
async function withVal(t: TestContext) {
  const asked: {
    question: Asked[0];
    current: Asked[1];
    stop: AbortSignal;
    write: Asked[3];
    reply(answer: ValReply): void;
  }[] = [];
  const val: ValChat & { ids: string[] } = {
    ids: ['one', 'two'],
    models: () => val.ids,
    ask: (question, current, stop, write) =>
      new Promise((reply) => {
        asked.push({ question, current, stop, write, reply });
        stop.addEventListener('abort', () => reply({ kind: 'uncertain' }));
      }),
  };
  const app = await aChatApp(t, {
    val,
    preferred: () => ({ provider: VAL.provider, model: VAL.model }),
    times: { next: 200, keep: [1, 1] },
  });
  // The person hasn't turned models off for questions.
  app.say.other.set('GET /api/settings', (to) => {
    const values = { 'default.ask.provider': null };
    to.end(JSON.stringify({ values, dataDir: 'x' }));
  });
  const send = async (more: object = {}) => {
    const seen = await app.seen();
    app.now.clicks = 1;
    return app.call('ask', {
      ...{ chat: CHAT, question: 'And the rolls?', locale: 'en', seen },
      ...{ resolve: true, picked: VAL, ...more },
    });
  };
  const start = async (more: object = {}) => {
    const answer = await send(more);
    const { run } = (answer?.value ?? {}) as { run?: string };
    assert.ok(run, JSON.stringify(answer));
    return { run, one: asked.at(-1)! };
  };
  /** What the page sees once the answer has ended. */
  const ended = async (run: string) => {
    for (let after = 0, round = 0; round < 50; round += 1) {
      const answer = await app.call('next', { run, after });
      const now = answer?.value as { change: number; state: string };
      if (now.state === 'done' || now.state === 'failed') return now;
      after = now.change;
    }
    assert.fail('It never ended');
  };
  const kept = () =>
    app.heard
      .filter(({ url }) => url === `/api/chat/${CHAT}/kept`)
      .map(({ body }) => JSON.parse(body));
  /** The account of the app is another one now. */
  const switched = () => app.kept.person();
  return { ...app, val, asked, send, start, ended, kept, switched };
}

test('Val gets the question and only what was asked of Val before', async (t) => {
  const app = await withVal(t);
  app.say.detail = mixed();
  const { run, one } = await app.start();
  assert.deepEqual(one.question, {
    model: 'one',
    text: 'And the rolls?',
    history: [{ question: 'Hello Val', answer: 'Hello.' }],
  });
  assert.ok(!JSON.stringify(one.question).includes('Rye'));
  one.write('At');
  one.reply({ kind: 'text', text: 'At six.' });
  assert.equal((await app.ended(run)).state, 'done');
  assert.deepEqual(app.kept(), [
    {
      question: 'And the rolls?',
      answer: 'At six.',
      model: 'one',
      latest: { id: LATER, createdAt: 6 },
    },
  ]);
  // The engine is asked for no answer, and nobody is asked a second time.
  assert.equal(app.sent().length, 0);
  assert.equal(app.now.asked.length, 0);
});

test('after a press that only the page heard, a box names Val each time', async (t) => {
  const app = await withVal(t);
  app.say.detail = mixed();
  const own = createOwnCalls([app.table], () => app.now.isOpen);
  const report = async () => {
    const seen = await app.seen();
    const answer = await own(
      'chat.ask',
      {
        ...{ chat: CHAT, question: 'And the rolls?', locale: 'en', seen },
        ...{ resolve: true, picked: VAL },
      },
      {
        wasClicked: () => false,
        wasReported: () => () => true,
        page: app.page,
      }
    );
    return answer.ok
      ? (answer.value as { value?: { run: string }; code?: string })
      : {};
  };
  app.now.button = 0;
  assert.deepEqual(await report(), { code: 'cancelled' });
  assert.equal(app.asked.length, 0);
  assert.match(JSON.stringify(app.now.asked[0]), /RMIT Val/);

  app.now.button = 1;
  const run = (await report()).value?.run;
  assert.ok(run);
  assert.equal(app.asked.length, 1);
  app.asked[0]?.reply({ kind: 'text', text: 'At six.' });
  await app.ended(run);

  // The yes from before is not enough.
  const again = (await report()).value?.run;
  assert.ok(again);
  assert.equal(app.now.asked.length, 3);
  assert.equal(app.asked.length, 2);
  app.asked[1]?.reply({ kind: 'not sent' });
  await app.ended(again);
});

test('a message asked again gives Val only what stands before it', async (t) => {
  const app = await withVal(t);
  app.say.detail = mixed();
  const { run, one } = await app.start({ replace: LATER });
  assert.deepEqual(one.question.history, []);
  one.reply({ kind: 'text', text: 'At six.' });
  await app.ended(run);
  assert.equal(app.kept()[0].replace, LATER);
});

test('the page sees the words as they come', async (t) => {
  const app = await withVal(t);
  const { run, one } = await app.start();
  one.write('At');
  one.write('At six');
  const now = (await app.call('next', { run, after: 0 }))?.value as {
    text: string;
  };
  assert.match(now.text, /^At/);
  one.reply({ kind: 'text', text: 'At six.' });
  await app.ended(run);
});

test('nothing is sent to Val that it may not get or could not keep', async (t) => {
  const app = await withVal(t);
  const code = async (more?: object) => (await app.send(more))?.code;
  // The usual model is Val, but the page didn't say so yet.
  assert.equal(await code({ picked: null }), 'place_changed');
  assert.equal(await code({ question: 'Hidden\u200bwords' }), 'val_text');
  assert.equal(
    await code({ picked: { ...VAL, model: 'three' } }),
    'place_changed'
  );
  app.say.answers = [{ chat: CHAT, run: LATER, state: 'writing' }];
  assert.equal(await code(), 'busy');
  app.say.answers = [];
  app.now.files = false;
  assert.equal(await code(), 'unprotected');
  app.now.files = true;
  app.val.ids = [];
  assert.equal(await code(), 'place_changed');
  assert.equal(app.asked.length, 0);
  assert.equal(app.kept().length, 0);
});

test('Val takes a longer question than the other models', async (t) => {
  const app = await withVal(t);
  const long = 'bread '.repeat(1_000).trim();
  const no = await app.send({ question: long, picked: CLOUD });
  assert.equal(no?.code, 'too_long');
  assert.equal(app.sent().length, 0);
  const { run, one } = await app.start({ question: long });
  assert.equal(one.question.text, long);
  one.reply({ kind: 'text', text: 'At six.' });
  await app.ended(run);
  assert.equal(app.kept()[0].question, long);
});

test('while Val answers the app counts as writing', async (t) => {
  const app = await withVal(t);
  const { run, one } = await app.start();
  assert.equal(isWritingOwn(), true);
  one.reply({ kind: 'not sent' });
  await app.ended(run);
  await until(() => !isWritingOwn());
});

test('without a click Val hears nothing', async (t) => {
  const app = await withVal(t);
  const seen = await app.seen();
  const question = 'And the rolls?';
  const answer = await app.call('ask', {
    ...{ chat: CHAT, question, locale: 'en', seen },
    ...{ resolve: true, picked: VAL },
  });
  assert.ok(!(answer?.value as { run?: string } | undefined)?.run);
  assert.equal(app.asked.length, 0);
});

test('Val answers one question at a time, and no other model in its chat meanwhile', async (t) => {
  const app = await withVal(t);
  const { run, one } = await app.start();
  assert.equal((await app.send())?.code, 'val_busy');
  assert.equal((await app.ask())?.code, 'busy');
  assert.equal(app.sent().length, 0);
  one.reply({ kind: 'text', text: 'At six.' });
  await app.ended(run);
  await app.start();
});

test('Stop ends the answer at Val, and nothing of it is kept', async (t) => {
  const app = await withVal(t);
  const { run, one } = await app.start();
  one.write('At');
  assert.equal((await app.call('stop', { chat: CHAT, run }))?.code, undefined);
  assert.ok(one.stop.aborted);
  const end = await app.ended(run);
  assert.deepEqual(
    [end.state, (end as { code?: string }).code],
    ['failed', 'cancelled']
  );
  assert.equal(app.kept().length, 0);
  assert.equal(app.heard.filter(({ url }) => url.endsWith('/stop')).length, 0);
});

test('an answer goes on when its page closes, and another page finds it', async (t) => {
  const app = await withVal(t);
  const { run, one } = await app.start();
  one.write('At');
  app.page.there = false;
  const next = app.aPage();
  const running = await app.call('running', {}, next);
  // The question isn't in the chat yet, and that page doesn't know it.
  assert.deepEqual(running?.value, [
    { chat: CHAT, run, state: 'writing', question: 'And the rolls?' },
  ]);
  assert.ok(!one.stop.aborted && one.current());
  await app.call('join', { chat: CHAT, run }, next);
  one.reply({ kind: 'text', text: 'At six.' });
  await until(() => app.kept().length === 1);
});

test('another account or the lock ends the right to go on', async (t) => {
  const app = await withVal(t);
  app.now.person = 'one@example.com';
  const { one } = await app.start();
  assert.equal(one.current(), true);
  app.now.isOpen = false;
  assert.equal(one.current(), false);
  app.now.isOpen = true;
  app.now.person = 'two@example.com';
  app.switched();
  assert.equal(one.current(), false);
  // Whoever is here now doesn't get to see what was asked.
  const running = await app.call('running');
  assert.ok(!JSON.stringify(running).includes('rolls'));
  one.reply({ kind: 'text', text: 'At six.' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(app.kept().length, 0);
});

test('an answer that could not be kept is given again, to the engine of now', async (t) => {
  const app = await withVal(t);
  const { run, one } = await app.start();
  let turns = 0;
  app.say.other.set(`POST /api/chat/${CHAT}/kept`, (to) => {
    turns += 1;
    if (turns === 1) to.writeHead(500);
    to.end(JSON.stringify({ ok: true }));
  });
  // The engine started again in between.
  app.now.engine = { ...app.now.engine! };
  one.reply({ kind: 'text', text: 'At six.' });
  assert.equal((await app.ended(run)).state, 'done');
  assert.equal(turns, 2);
  assert.deepEqual(app.kept()[0], app.kept()[1]);
});

test('each way Val can refuse has words of its own', async (t) => {
  const app = await withVal(t);
  const cases: [ValReply, string][] = [
    [{ kind: 'refused', code: 'access' }, 'val_access'],
    [{ kind: 'refused', code: 'filtered' }, 'val_filtered'],
    [{ kind: 'refused', code: 'limited' }, 'val_limited'],
    [{ kind: 'not sent' }, 'val_not_sent'],
    [{ kind: 'key-error' }, 'val_key'],
    [{ kind: 'uncertain' }, 'val_uncertain'],
  ];
  for (const [reply, code] of cases) {
    const { run, one } = await app.start();
    one.reply(reply);
    assert.equal(((await app.ended(run)) as { code?: string }).code, code);
  }
  app.say.other.set(`POST /api/chat/${CHAT}/kept`, (to) => {
    to.writeHead(500);
    to.end('{}');
  });
  const { run, one } = await app.start();
  one.reply({ kind: 'text', text: 'At six.' });
  assert.equal(
    ((await app.ended(run)) as { code?: string }).code,
    'val_not_kept'
  );
});

test('a deleted chat gets no answer any more', async (t) => {
  const app = await withVal(t);
  const { one } = await app.start();
  app.now.clicks = 1;
  await app.call('deleteChat', { chat: CHAT });
  assert.ok(one.stop.aborted);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(app.kept().length, 0);
  assert.deepEqual((await app.call('running'))?.value, []);
});

test('other models are asked as before', async (t) => {
  const app = await withVal(t);
  void app.ask(CLOUD);
  await until(() => app.sent().length === 1);
  assert.equal(app.asked.length, 0);
});
