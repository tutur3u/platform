import assert from 'node:assert/strict';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import * as chat from '../src/main/chat/engine.ts';
import {
  Declined,
  type EngineNow,
  Failed,
  open,
  send,
} from '../src/main/engine/calls.ts';

const SECRET = 'made-up-secret-that-nobody-may-see-00000000';
const LIMITS = { sends: 100, takes: 100 };
const ASKED = { method: 'POST', path: '/api/x', body: {} } as const;

/** An engine that gives one answer to everything, and counts. */
async function anEngine(t: test.TestContext, answer: RequestListener) {
  const heard: { url?: string; secret?: unknown; project?: unknown }[] = [];
  const server = createServer((request, response) => {
    const { 'x-lumen-token': secret, 'x-lumen-project': project } =
      request.headers;
    heard.push({ url: request.url, secret, project });
    answer(request, response);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  const engine: EngineNow = { origin, secret: SECRET, version: '0.7.0' };
  return { engine, heard };
}
const saying =
  (status: number, body: unknown): RequestListener =>
  (_request, response) =>
    response.writeHead(status).end(JSON.stringify(body));
const never = () => new AbortController().signal;
/** What went wrong, and whether the engine said no itself. */
const failure = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => assert.fail('it went well'),
    (cause: unknown) => cause
  );
  assert.ok(error instanceof Failed, String(error));
  assert.ok(!`${error.stack}${JSON.stringify(error)}`.includes(SECRET));
  return [error.message, error.status, error instanceof Declined];
};

test('the secret and the project go to the engine only', async (t) => {
  const { engine, heard } = await anEngine(t, saying(200, { ok: 1 }));
  const answer = await send(engine, ASKED, 'one', LIMITS, never());
  assert.deepEqual(answer, { ok: 1 });
  await send(engine, ASKED, null, LIMITS, never());
  assert.deepEqual(heard, [
    { url: '/api/x', secret: SECRET, project: 'one' },
    { url: '/api/x', secret: SECRET, project: undefined },
  ]);
});

test('only a no of the engine itself says that nothing was changed', async (t) => {
  const no = await anEngine(t, saying(409, { error: 'chat_stale' }));
  const { engine: refusing } = no;
  assert.deepEqual(
    await failure(send(refusing, ASKED, null, LIMITS, never())),
    ['chat_stale', 409, true]
  );
  const broken = await anEngine(t, saying(500, { error: 'Not / a code' }));
  assert.deepEqual(
    await failure(send(broken.engine, ASKED, null, LIMITS, never())),
    ['internal_error', 500, false]
  );
});

test('Chat keeps its two own ways', async (t) => {
  const { engine, heard } = await anEngine(
    t,
    saying(409, { error: 'chat_studio_stale' })
  );
  assert.deepEqual(
    await failure(chat.send(engine, ASKED, null, LIMITS, never())),
    ['stale', 409, true]
  );
  assert.equal(heard.length, 1);
  const large = { ...ASKED, body: 'x'.repeat(200) };
  assert.deepEqual(
    await failure(chat.send(engine, large, null, LIMITS, never())),
    ['request_too_large', 0, true]
  );
  assert.deepEqual(await failure(send(engine, large, null, LIMITS, never())), [
    'request_too_large',
    0,
    false,
  ]);
  assert.equal(heard.length, 1, 'too large, and it was sent');
});

test('it says when the engine may have done something', async (t) => {
  const { engine, heard } = await anEngine(t, saying(200, {}));
  let told = 0;
  const sent = () => {
    told += 1;
    assert.equal(heard.length, told - 1);
  };
  const stopped = AbortSignal.abort();
  await assert.rejects(send(engine, ASKED, null, LIMITS, stopped, { sent }));
  const large = { ...ASKED, body: 'x'.repeat(200) };
  await failure(send(engine, large, null, LIMITS, never(), { sent }));
  assert.equal(told, 0);
  await send(engine, ASKED, null, LIMITS, never(), { sent });
  assert.equal(told, 1);
});

test('an answer that is too long or no answer at all is a fault', async (t) => {
  const long = await anEngine(t, saying(200, 'x'.repeat(200)));
  assert.deepEqual(
    await failure(send(long.engine, ASKED, null, LIMITS, never())),
    ['too_large', 0, false]
  );
  // The one who reads it bit by bit counts for itself.
  const response = await open(long.engine, ASKED, null, 100, never());
  assert.equal((await response.text()).length, 202);
  const odd = await anEngine(t, (_request, answer) => answer.end('{'));
  assert.deepEqual(
    await failure(send(odd.engine, ASKED, null, LIMITS, never())),
    ['bad_answer', 0, false]
  );
});
