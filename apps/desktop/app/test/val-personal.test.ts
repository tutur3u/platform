import { setLocked } from '../src/main/lock/state.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { personalVal } from '../src/main/val/personal.ts';
import { startVal } from '../src/main/val/start.ts';
import { valActions } from '../src/main/val/actions.ts';
import { enrollment } from '../src/main/val/enroll.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import type { Turn } from '../src/shared/val/conversation.ts';
import { NOTICE_VERSION } from '../src/shared/val/notice.ts';

test('explicit model load, streamed reply, restart, withdrawal and session renewal stay in the personal app', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'private-val-'));
  const slot = join(root, 'slot');
  const model = randomUUID();
  const marker = randomUUID();
  const requests: string[] = [];
  let entries = 0;
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  let finish = () => {};
  t.mock.method(https, 'request', (options: https.RequestOptions) => {
    assert.equal(options.hostname, 'val.rmit.edu.au');
    assert.equal(
      Reflect.get(options.headers!, 'Authorization'),
      'Bearer ' + marker
    );
    const request = Object.assign(new EventEmitter(), {
      destroy() {},
      end(body?: string) {
        requests.push(options.method!);
        const list = options.method === 'GET';
        const response = Object.assign(new EventEmitter(), {
          destroy() {},
          statusCode: 200,
          headers: {
            'content-type': list ? 'application/json' : 'text/event-stream',
          },
        });
        request.emit('response', response);
        if (list) {
          assert.equal(body, undefined);
          response.emit(
            'data',
            Buffer.from(
              JSON.stringify({
                data: [{ id: model, info: { base_model_id: null } }],
              })
            )
          );
          response.emit('end');
        } else {
          assert.deepEqual(JSON.parse(body!), {
            model,
            messages:
              requests.length === 2
                ? [{ role: 'user', content: 'example' }]
                : [
                    { role: 'user', content: 'example' },
                    { role: 'assistant', content: 'first second' },
                    { role: 'user', content: 'continue' },
                  ],
            stream: true,
          });
          const part = (content: string, reason: string | null) =>
            response.emit(
              'data',
              Buffer.from(
                'data: ' +
                  JSON.stringify({
                    choices: [{ delta: { content }, finish_reason: reason }],
                  }) +
                  '\n\n'
              )
            );
          part('first ', null);
          finish = () => {
            part('second', 'stop');
            response.emit('data', Buffer.from('data: [DONE]\n\n'));
          };
          if (requests.length === 2) first.resolve();
          else second.resolve();
        }
      },
    });
    return request;
  });
  let decryptions = 0;
  let online = true;
  const start = (initial: string | null = 'one') => {
    const backend = personalVal(slot, {
      prepare: async () => true,
      allowed: () => online,
      admit: async () => true,
      enter: async () => {
        entries++;
        return Buffer.from(marker);
      },
      encryption: {
        isEncryptionAvailable: () => true,
        encryptStringAsync: async (text) => Buffer.from(text).reverse(),
        decryptStringAsync: async (data) => {
          decryptions++;
          return { result: Buffer.from(data).reverse().toString() };
        },
      },
    });
    const gate = startVal(join(root, 'decision'), () => {}, backend.api);
    const follow = (
      owner: string | null | undefined,
      until = Date.now() + 60000
    ) => {
      gate.follow(backend.follow(owner, until));
    };
    follow(initial);
    const table = valActions(gate, () => {}, {
      ...backend.api,
      confirm: async () => true,
      enroll: enrollment(() => ({}) as never, backend.api),
    });
    const calls = createOwnCalls([gate.table, table], () => true);
    const route = new AbortController();
    const ask = (name: string, extra: object = {}) =>
      calls(
        'val.' + name,
        { round: gate.context()!.round, ...extra },
        {
          wasClicked: () => true,
          page: { project: null, route: route.signal, isCurrent: () => true },
        }
      );
    return {
      ask,
      chat: table.chat,
      changing: backend.changing,
      follow,
      canUse: gate.mayUse,
      signal: () => gate.context()!.session.signal,
      close() {
        gate.dispose();
        backend.stop();
      },
    };
  };
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const one = start();
  assert.equal(
    (await one.ask('accept', { agreed: true, version: '2026-12-27.3' })).ok,
    false
  );
  assert.ok(
    (await one.ask('accept', { agreed: true, version: NOTICE_VERSION })).ok
  );
  assert.deepEqual(await one.ask('enroll'), {
    ok: true,
    value: { kind: 'done', answer: 'accepted', connected: true },
  });
  assert.deepEqual(requests.splice(0), ['GET']);
  one.close();
  assert.equal(existsSync(slot), true);
  const savedReads = decryptions;
  online = false;
  const offline = start(null);
  assert.equal(offline.canUse(), false);
  assert.ok(existsSync(slot));
  offline.close();
  const next = start();
  // A signed-out launch clears consent even though the encrypted slot remains.
  assert.equal(next.canUse(), false);
  const acceptAgain = async () => {
    const reply = await next.ask('accept', {
      agreed: true,
      version: NOTICE_VERSION,
    });
    assert.ok(reply.ok);
    assert.ok(next.canUse());
  };
  await acceptAgain();
  const beforeShortening = next.signal();
  next.changing();
  next.follow('one', Date.now() + 30000);
  assert.ok(beforeShortening.aborted);
  const clock = Date.now();
  const time = t.mock.method(Date, 'now', () => clock);
  try {
    next.follow('one', clock + 1000);
    assert.ok(next.canUse());
    time.mock.mockImplementation(() => clock + 999);
    assert.ok(next.canUse());
    time.mock.mockImplementation(() => clock + 1000);
    assert.equal(next.canUse(), false);
    time.mock.mockImplementation(() => clock + 1001);
    assert.equal(next.canUse(), false);
    assert.ok(existsSync(slot));
  } finally {
    time.mock.restore();
  }
  next.follow('two', Date.now() - 1);
  assert.equal(next.canUse(), false);
  assert.ok(existsSync(slot));
  next.follow('one', Date.now() - 1);
  assert.equal(next.canUse(), false);
  assert.ok(existsSync(slot));
  next.follow('one');
  assert.ok(next.canUse());
  for (const missing of [undefined, null, undefined]) {
    next.follow(missing);
    assert.equal(next.canUse(), false);
    assert.ok(existsSync(slot));
    next.follow('one');
    if (missing === null) {
      assert.equal(next.canUse(), false);
      await acceptAgain();
    }
    assert.ok(next.canUse());
  }
  try {
    setLocked(true);
    assert.equal(next.canUse(), false);
    assert.ok(existsSync(slot));
  } finally {
    setLocked(false);
  }
  assert.ok(next.canUse());
  assert.equal(decryptions, savedReads);
  assert.deepEqual(await next.ask('verify'), {
    ok: true,
    value: { kind: 'done' },
  });
  assert.equal(decryptions, savedReads + 1);
  online = true;
  assert.equal(requests.length, 0);
  assert.deepEqual(await next.ask('list'), {
    ok: true,
    value: { kind: 'done' },
  });
  const words: string[] = [];
  const put = (text: string, history: Turn[] = []) =>
    next.chat.ask(
      { model, text, history },
      () => true,
      new AbortController().signal,
      (soFar) => words.push(soFar)
    );
  const answer = put('example');
  await first.promise;
  assert.deepEqual(words, ['first ']);
  const later = Date.now() + 120000;
  next.changing();
  assert.equal(next.canUse(), false);
  let delivered = false;
  void answer.then(() => {
    delivered = true;
  });
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(delivered, false);
  next.follow('one', later);
  assert.deepEqual(await answer, { kind: 'text', text: 'first second' });
  assert.equal(entries, 1);
  const before = [{ question: 'example', answer: 'first second' }];
  next.changing();
  next.follow('one', later + 60000);
  const continued = put('continue', before);
  await second.promise;
  finish();
  assert.equal((await continued).kind, 'text');
  const beforeSwitch = next.signal();
  next.changing();
  next.follow('two', later + 120000);
  assert.ok(beforeSwitch.aborted);
  assert.deepEqual(await put('continue', before), { kind: 'not sent' });
  assert.equal(existsSync(slot), false);
  assert.ok(
    (await next.ask('accept', { agreed: true, version: NOTICE_VERSION })).ok
  );
  assert.deepEqual(await next.ask('enroll'), {
    ok: true,
    value: { kind: 'done', answer: 'accepted', connected: true },
  });
  assert.deepEqual(requests, ['GET', 'POST', 'POST', 'GET']);
  assert.deepEqual(await next.ask('withdraw', { withKey: true }), {
    ok: true,
    value: 'done',
  });
  assert.equal(existsSync(slot), false);
  assert.ok(
    (await next.ask('accept', { agreed: true, version: NOTICE_VERSION })).ok
  );
  assert.deepEqual(await next.ask('enroll'), {
    ok: true,
    value: { kind: 'done', answer: 'accepted', connected: true },
  });
  next.follow(null);
  assert.ok(existsSync(slot));
  next.follow('two');
  next.changing();
  next.follow('one');
  assert.equal(existsSync(slot), false);
  next.close();
});

test('retained cookie names a person but only renewal restores a valid deadline', async () => {
  const { watchSignIn } = await import('../src/main/sign-in-watch.ts');
  const now = Date.now();
  for (const exp of [
    Math.floor(now / 1000) - 5,
    undefined,
    Math.floor(now / 1000) + 300,
  ]) {
    const claims = Buffer.from(
      JSON.stringify({ sub: 'one', session_id: 'fixture', exp })
    ).toString('base64url');
    let until = -1;
    const settled = Promise.withResolvers<string | undefined>();
    watchSignIn({
      read: async () => [
        {
          name: 'sb-test-auth-token',
          value: JSON.stringify({ access_token: 'x.' + claims + '.x' }),
        },
      ],
      onExpiry: (end) => {
        until = end;
      },
      onChanging() {},
      onSettled: (identity) => settled.resolve(identity?.person),
    });
    assert.equal(await settled.promise, 'one');
    assert.equal(until > Date.now(), !!exp && exp * 1000 > now);
  }
});
