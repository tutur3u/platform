import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { set } from '../src/main/offline/gate.ts';
import { exchangeVal } from '../src/main/val/transport.ts';

const token = 'synthetic.fixture.only';
const chat = {
  kind: 'text',
  model: randomUUID(),
  text: 'one line\nsecond',
} as const;
const list = { kind: 'models' } as const;
const frame = (content: string, finish_reason: string | null = null) =>
  'data: ' +
  JSON.stringify({ choices: [{ delta: { content }, finish_reason }] }) +
  '\r\n\r\n';
const done = 'data: [DONE]\n\n';

function fixture(t: TestContext) {
  const controller = new AbortController();
  const progress: string[] = [];
  const sent: { options: https.RequestOptions; body?: string }[] = [];
  const request = Object.assign(new EventEmitter(), { destroy: t.mock.fn() });
  const response = Object.assign(new EventEmitter(), { destroy: t.mock.fn() });
  t.mock.method(https, 'request', (options: https.RequestOptions) =>
    Object.assign(request, {
      end(body?: string) {
        sent.push({ options, body });
      },
    })
  );
  function start(action: typeof chat | typeof list = chat) {
    return exchangeVal(
      Buffer.from(token),
      action,
      controller.signal,
      (text) => progress.push(text),
      () => true
    );
  }
  function headers(
    statusCode = 200,
    type = 'text/event-stream',
    wait?: string
  ) {
    request.emit(
      'response',
      Object.assign(response, {
        statusCode,
        headers: {
          'content-type': type,
          'retry-after': wait,
          location: 'https://example.invalid',
        },
      })
    );
  }
  function data(value: string | Buffer) {
    response.emit('data', Buffer.from(value));
  }
  return {
    start,
    controller,
    progress,
    sent,
    request,
    response,
    headers,
    data,
  };
}

test('one pinned direct request streams cumulative UTF-8 across byte boundaries', async (t) => {
  const f = fixture(t);
  const result = f.start();
  assert.equal(f.sent.length, 1);
  const { options, body } = f.sent[0]!;
  assert.equal(options.protocol, 'https:');
  assert.equal(options.hostname, 'val.rmit.edu.au');
  assert.equal(options.port, 443);
  assert.equal(options.agent, false);
  assert.equal(options.rejectUnauthorized, true);
  assert.equal(options.method, 'POST');
  assert.equal(options.path, '/api/chat/completions');
  assert.deepEqual(JSON.parse(body!), {
    model: chat.model,
    messages: [{ role: 'user', content: chat.text }],
    stream: true,
  });
  assert.equal(
    Reflect.get(options.headers!, 'Authorization'),
    'Bearer ' + token
  );
  f.headers(200, 'text/event-stream; charset=utf-8');
  for (const byte of Buffer.from(
    ': heartbeat\r\n\r\n' + frame('Hồ') + frame(' sơ', 'stop') + done
  ))
    f.data(Buffer.from([byte]));
  assert.deepEqual(await result, { kind: 'text', text: 'Hồ sơ' });
  assert.deepEqual(f.progress, ['Hồ', 'Hồ sơ']);
});

test('only sorted unambiguous base IDs survive', async (t) => {
  const f = fixture(t);
  const result = f.start(list);
  const { options, body } = f.sent[0]!;
  assert.equal(options.method, 'GET');
  assert.equal(options.path, '/api/models');
  assert.equal(body, undefined);
  f.headers(200, 'application/json');
  const base = (id: string) => ({ id, info: { base_model_id: null } });
  f.data(
    JSON.stringify({
      data: [
        base('z'),
        base('a'),
        base('z'),
        base('bad/id'),
        base('mixed'),
        { id: 'mixed' },
        { id: 'missing' },
      ],
    })
  );
  f.response.emit('end');
  assert.deepEqual(await result, { kind: 'models', ids: ['a', 'z'] });
  assert.deepEqual(f.progress, []);
});

test('a credential split across events never reaches progress or the result', async (t) => {
  const f = fixture(t);
  const result = f.start();
  f.headers();
  f.data(frame('safe ' + token.slice(0, 8)));
  assert.deepEqual(f.progress, ['safe ']);
  f.data(frame(token.slice(8), 'stop') + done);
  assert.deepEqual(await result, { kind: 'uncertain' });
  assert.deepEqual(f.progress, ['safe ']);
});

test('escaped echoes in unused catalogue fields invalidate the list', async (t) => {
  const f = fixture(t);
  const result = f.start(list);
  f.headers(200, 'application/json');
  f.data(
    JSON.stringify({
      data: [{ id: 'a', info: { base_model_id: null } }],
      extra: token,
    }).replace('synthetic', '\\u0073ynthetic')
  );
  f.response.emit('end');
  assert.deepEqual(await result, { kind: 'failed', why: 'unclear' });
});

test('preflight abort sends nothing', async (t) => {
  const f = fixture(t);
  f.controller.abort();
  assert.deepEqual(await f.start(), { kind: 'not sent' });
  assert.equal(f.sent.length, 0);
});

test('in Offline mode nothing is sent, and what is under way ends', async (t) => {
  t.after(() => set(false));
  for (const [action, ended] of [
    [chat, 'uncertain'],
    [list, 'failed'],
  ] as const) {
    set(false);
    const f = fixture(t);
    const result = f.start(action);
    assert.equal(f.sent.length, 1);
    f.headers(200, action === list ? 'application/json' : undefined);
    set(true);
    assert.equal(f.request.destroy.mock.callCount(), 1);
    assert.equal(f.response.destroy.mock.callCount(), 1);
    f.data(frame('late', 'stop') + done);
    assert.equal((await result).kind, ended);
    assert.deepEqual(f.progress, []);

    const next = fixture(t);
    assert.deepEqual(await next.start(action), { kind: 'not sent' });
    assert.equal(next.sent.length, 0);
    // Off again, it works as before.
    set(false);
    void next.start(action);
    assert.equal(next.sent.length, 1);
    next.controller.abort();
  }
});

test('cancellation destroys both streams and fences late callbacks', async (t) => {
  const f = fixture(t);
  const result = f.start();
  f.headers();
  f.controller.abort();
  f.data(frame('late', 'stop') + done);
  assert.deepEqual(await result, { kind: 'uncertain' });
  assert.equal(f.request.destroy.mock.callCount(), 1);
  assert.equal(f.response.destroy.mock.callCount(), 1);
  assert.deepEqual(f.progress, []);
});

test('absolute deadline covers a request stalled before headers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t);
  const result = f.start(list);
  t.mock.timers.tick(30_000);
  assert.deepEqual(await result, { kind: 'failed', why: 'no_answer' });
  assert.equal(f.request.destroy.mock.callCount(), 1);
});

for (const [status, expected] of [
  [302, { kind: 'uncertain' }],
  [403, { kind: 'refused', code: 'access' }],
  [429, { kind: 'refused', code: 'limited', seconds: 12 }],
  [503, { kind: 'uncertain' }],
] as const) {
  test('no follow-up or error body for status ' + status, async (t) => {
    const f = fixture(t);
    const result = f.start();
    f.headers(status, 'text/plain', '12');
    f.data(token);
    assert.deepEqual(await result, expected);
    assert.equal(f.sent.length, 1);
    assert.deepEqual(f.progress, []);
  });
}

test('a list that does not come says why, and passes on nothing else', async (t) => {
  const failing = (code: string) => (f: ReturnType<typeof fixture>) =>
    f.request.emit('error', Object.assign(new Error(token), { code }));
  const saying = (status: number) => (f: ReturnType<typeof fixture>) =>
    f.headers(status, 'text/plain');
  for (const [happens, why] of [
    [failing('ENOTFOUND'), 'no_connection'],
    [failing('ENETUNREACH'), 'no_connection'],
    [failing('ECONNRESET'), 'no_answer'],
    [saying(503), 'service_down'],
    [saying(404), 'unclear'],
  ] as const) {
    const f = fixture(t);
    const result = f.start(list);
    happens(f);
    assert.deepEqual(await result, { kind: 'failed', why });
  }
});

for (const [name, raw] of [
  ['truncated', frame('partial', 'stop')],
  ['missing stop', frame('partial') + done],
  ['invalid JSON', 'data: {\n\n'],
  ['oversized', 'x'.repeat(512_001)],
  ['unsupported finish', frame('partial', 'tool_calls') + done],
] as const) {
  test(name + ' stream gives no final answer', async (t) => {
    const f = fixture(t);
    const result = f.start();
    f.headers();
    f.data(raw);
    f.response.emit('end');
    assert.deepEqual(await result, { kind: 'uncertain' });
  });
}
