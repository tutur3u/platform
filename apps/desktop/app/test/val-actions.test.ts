import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { mayAsk } from '../src/main/pages/apart.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import {
  valActions,
  type ValOperation,
  type ValService,
} from '../src/main/val/actions.ts';
import { startVal } from '../src/main/val/start.ts';
import { NOTICE_VERSION } from '../src/shared/val/notice.ts';

function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'val-actions-'));
  let controller = new AbortController();
  const state = {
    saved: false,
    permitted: true,
    yes: true,
    removed: 0,
    keep: false,
    sent: 0,
    generation: 1,
    current: true,
  };
  const session = {
    keys: 'all' as const,
    get signal() {
      return controller.signal;
    },
    current: () => !controller.signal.aborted,
    cancelVal: () => controller.abort(),
  };
  const gate = startVal(join(root, 'agreement.json'), () => {}, {
    session: () => session,
    hasKey: () => state.saved,
    removeKey: async () => {
      state.removed++;
      if (state.keep) return false;
      state.saved = false;
      return true;
    },
  });
  t.after(() => {
    gate.dispose();
    rmSync(root, { recursive: true, force: true });
  });
  const id = randomUUID();
  const asked: (ValOperation | { kind: 'remove' })[] = [];
  const service: ValService = {
    verify: async () => true,
    permitted: () => state.permitted,
    generation: () => state.generation,
    readKeyStatus: async () => (state.saved ? 'present' : 'absent'),
    async enroll(_, current) {
      if (!current()) return 'cancelled';
      state.saved = true;
      return 'saved';
    },
    async confirm(action) {
      asked.push(action);
      return state.yes;
    },
    async exchange(action, proof) {
      const request =
        action.kind === 'models'
          ? { kind: 'models', method: 'GET', path: '/api/models' }
          : {
              kind: 'text',
              method: 'POST',
              path: '/api/chat/completions',
              body: JSON.stringify({
                model: action.model,
                messages: [{ role: 'user', content: action.text }],
                stream: true,
              }),
            };
      assert.ok(proof.consume(request));
      assert.equal(proof.consume(request), false);
      state.sent++;
      return action.kind === 'models'
        ? { kind: 'models', ids: [id] }
        : { kind: 'text', text: 'example' };
    },
  };
  const table = valActions(gate, () => {}, service);
  const calls = createOwnCalls([gate.table, table], () => true);
  const route = new AbortController();
  const call = (
    name: string,
    value: object = {},
    click = true,
    lifetime = route.signal
  ) =>
    calls(name, value, {
      wasClicked: () => click,
      page: {
        project: null,
        route: lifetime,
        isCurrent: () => state.current && !lifetime.aborted,
      },
    });
  gate.follow('test');
  async function enable() {
    const info = gate.context();
    assert.ok(info);
    assert.ok(
      (
        await call('val.accept', {
          round: info.round,
          agreed: true,
          version: NOTICE_VERSION,
        })
      ).ok
    );
    const round = gate.context()!.round;
    assert.deepEqual(await call('val.enroll', { round }), {
      ok: true,
      value: { kind: 'done' },
    });
    assert.deepEqual(await call('val.list', { round }), {
      ok: true,
      value: { kind: 'done' },
    });
    return round;
  }
  return {
    gate,
    root,
    route,
    state,
    service,
    id,
    asked,
    call,
    enable,
    renew: () => {
      controller = new AbortController();
    },
  };
}

test('Settings and Chat each have only their own controls', () => {
  for (const name of [
    'val.verify',
    'val.list',
    'val.remove',
    'val.enroll',
    'val.keyState',
  ]) {
    assert.ok(mayAsk('settings', 'settings', name, {}));
    assert.equal(mayAsk('apps', 'chat', name, {}), false);
  }
  for (const name of [
    'val.review',
    'val.catalogue',
    'val.cancel',
    'val.progress',
    'val.forget',
  ]) {
    assert.ok(mayAsk('apps', 'chat', name, {}));
    assert.equal(mayAsk('settings', 'settings', name, {}), false);
    assert.equal(mayAsk('apps', 'chat', name, {}, 'notes'), false);
    assert.equal(mayAsk('apps', 'docs', name, {}, 'chat'), false);
  }
  assert.equal(mayAsk('apps', 'chat', 'val.send', {}), false);
});

test('Send requires a click and prior consent without a second prompt', async (t) => {
  const { call, enable, state, id, asked } = fixture(t);
  const round = await enable();
  const message = { round, model: id, text: '  one\nquestion  ' };
  assert.equal((await call('val.review', message, false)).ok, false);
  for (const input of [
    { ...message, history: [] },
    { ...message, text: '\u200b' },
    { ...message, model: randomUUID() },
  ])
    assert.equal((await call('val.review', input)).ok, false);
  state.permitted = false;
  assert.equal((await call('val.review', message)).ok, false);
  state.permitted = true;
  assert.equal((await call('val.list', { round }, false)).ok, false);
  assert.equal((await call('val.verify', { round }, false)).ok, false);
  assert.equal(
    (await call('val.review', { ...message, text: 'a'.repeat(20001) })).ok,
    false
  );
  const answer = await call('val.review', message);
  assert.ok(answer.ok);
  assert.equal((answer.value as { text: string }).text, 'example');
  assert.deepEqual(asked, []);
  assert.equal(state.sent, 2);
  state.generation++;
  assert.equal((await call('val.review', message)).ok, false);
});

test('a failed deletion can be retried while off, only after confirmation', async (t) => {
  const { call, enable, state, renew, gate } = fixture(t);
  const round = await enable();
  assert.equal(
    (await call('val.withdraw', { round, withKey: false })).ok,
    false
  );
  state.keep = true;
  assert.deepEqual(await call('val.withdraw', { round, withKey: true }), {
    ok: true,
    value: 'key-left',
  });
  renew();
  assert.equal(gate.mayUse(), false);
  state.keep = false;
  state.removed = 0;
  const off = gate.context()!;
  assert.ok(off.saved);
  state.yes = false;
  await call('val.remove', { round: off.round });
  assert.equal(state.removed, 0);
  state.yes = true;
  assert.deepEqual(await call('val.remove', { round: off.round }), {
    ok: true,
    value: { kind: 'done' },
  });
  assert.equal(state.removed, 1);
  assert.equal(state.saved, false);
});

test('withdrawal cancels the pending exchange before removing the key', async (t) => {
  const { call, enable, service, state, id } = fixture(t);
  const round = await enable();
  const started = Promise.withResolvers<void>();
  service.exchange = (_, __, signal) =>
    new Promise((resolve) => {
      signal.addEventListener('abort', () => {
        assert.equal(state.removed, 0);
        resolve({ kind: 'uncertain' });
      });
      started.resolve();
    });
  const pending = call('val.review', { round, model: id, text: 'one message' });
  await started.promise;
  const withdrawal = call('val.withdraw', { round, withKey: true });
  assert.deepEqual(await pending, { ok: true, value: { kind: 'uncertain' } });
  assert.deepEqual(await withdrawal, { ok: true, value: 'done' });
  assert.equal(state.removed, 1);
});

test('only the reviewing route can cancel and leaving it drops the response', async (t) => {
  const { call, enable, service, id, route } = fixture(t);
  const round = await enable();
  const sent = Promise.withResolvers<void>();
  let aborted = false;
  service.exchange = (_, __, signal) =>
    new Promise((resolve) => {
      signal.addEventListener('abort', () => {
        aborted = true;
        resolve({ kind: 'text', text: 'late answer' });
      });
      sent.resolve();
    });
  const pending = call('val.review', { round, model: id, text: 'one message' });
  await sent.promise;
  const elsewhere = new AbortController();
  assert.equal(
    (await call('val.cancel', { round }, true, elsewhere.signal)).ok,
    false
  );
  assert.equal(aborted, false);
  route.abort();
  assert.equal(aborted, true);
  assert.deepEqual(await pending, { ok: false, why: 'unknown' });
});

test('no session leaves no controls or permission to enroll', async (t) => {
  const { gate, call, state } = fixture(t);
  gate.dispose();
  assert.equal((await call('val.switch')).ok, false);
  assert.equal((await call('val.enroll', { round: 1 })).ok, false);
  assert.equal(state.saved, false);
});

test('engine failures after handover never invite an automatic retry', async (t) => {
  const { call, enable, service, id } = fixture(t);
  const round = await enable();
  let sends = 0;
  service.exchange = async () => {
    sends++;
    throw new Error('unavailable');
  };
  assert.deepEqual(
    await call('val.review', { round, model: id, text: 'one message' }),
    {
      ok: true,
      value: { kind: 'uncertain' },
    }
  );
  assert.equal(sends, 1);
});

test('deletion failure leaves consent unchanged and makes no claim about it', async (t) => {
  for (const on of [true, false]) {
    const { enable, state, call, gate, renew } = fixture(t);
    const round = await enable();
    if (!on) {
      state.keep = true;
      await call('val.withdraw', { round, withKey: true });
      renew();
    }
    state.keep = true;
    const result = await call('val.remove', { round: gate.context()!.round });
    assert.deepEqual(result, {
      ok: true,
      value: { kind: 'remove-failed' },
    });
    renew();
    assert.equal(gate.mayUse(), on);
    assert.equal(state.saved, true);
  }
});

test('consent can recover during confirmation without a misleading removal result', async (t) => {
  const { enable, call, gate, service, root, state, renew } = fixture(t);
  const round = await enable();
  const file = join(root, 'agreement.json');
  renameSync(file, file + '.aside');
  assert.equal(gate.context()?.on, false);
  service.confirm = async () => {
    renameSync(file + '.aside', file);
    assert.equal(gate.context()?.on, true);
    return true;
  };
  state.keep = true;
  assert.deepEqual(await call('val.remove', { round }), {
    ok: true,
    value: { kind: 'remove-failed' },
  });
  assert.equal(state.removed, 1);
  renew();
  assert.equal(gate.mayUse(), true);
});

test('unconfirmed enrollment cannot be repeated without fresh authenticated absence', async (t) => {
  const { call, gate, service } = fixture(t);
  const accepted = await call('val.accept', {
    round: gate.context()!.round,
    agreed: true,
    version: NOTICE_VERSION,
  });
  assert.ok(accepted.ok);
  const round = gate.context()!.round;
  const attempt = () => call('val.enroll', { round });
  let reads = 0;
  let writes = 0;
  let status: 'present' | 'unknown' | 'absent' = 'absent';
  service.readKeyStatus = async () => {
    reads++;
    return status;
  };
  service.enroll = async () => {
    writes++;
    return 'unknown';
  };
  const uncertain = { ok: true, value: { kind: 'uncertain' } };
  assert.deepEqual(await attempt(), uncertain);
  status = 'unknown';
  assert.deepEqual(await attempt(), uncertain);
  status = 'present';
  assert.deepEqual(await attempt(), uncertain);
  assert.equal(writes, 1);
  assert.deepEqual(await call('val.keyState'), {
    ok: true,
    value: { on: true, saved: true, round },
  });
  status = 'absent';
  service.enroll = async () => {
    writes++;
    throw new Error('lost acknowledgement');
  };
  assert.deepEqual(await attempt(), uncertain);
  assert.equal(writes, 2);
  assert.equal(reads, 5);
});

test('only completed Val turns in this route and conversation can accompany a Send', async (t) => {
  const { call, enable, id, service } = fixture(t);
  const round = await enable();
  const sent: ValOperation[] = [];
  service.exchange = async (action, proof) => {
    sent.push(action);
    assert.equal(action.kind, 'text');
    if (action.kind !== 'text') throw new Error();
    const messages =
      sent.length === 2
        ? [
            { role: 'user', content: 'first' },
            { role: 'assistant', content: 'answer' },
            { role: 'user', content: 'second' },
          ]
        : [{ role: 'user', content: action.text }];
    assert.ok(
      proof.consume({
        kind: 'text',
        method: 'POST',
        path: '/api/chat/completions',
        body: JSON.stringify({ model: id, messages, stream: true }),
      })
    );
    return { kind: 'text', text: 'answer' };
  };
  const first = await call('val.review', { round, model: id, text: 'first' });
  assert.ok(first.ok);
  const { continuation } = first.value as { continuation: string };
  assert.ok(continuation);
  const second = { round, model: id, text: 'second', continuation };
  assert.equal(
    (await call('val.review', second, true, new AbortController().signal)).ok,
    false
  );
  assert.equal(
    (await call('val.review', { ...second, history: [] })).ok,
    false
  );
  const next = await call('val.review', second);
  assert.ok(next.ok);
  const latest = (next.value as { continuation: string }).continuation;
  assert.ok((await call('val.forget', { round, continuation: latest })).ok);
  assert.equal(
    (await call('val.review', { ...second, continuation: latest })).ok,
    false
  );
  assert.equal((await call('val.review', second)).ok, false);
  assert.equal(
    (await call('val.review', { round, model: id, text: 'x'.repeat(20000) }))
      .ok,
    true
  );
  assert.equal(sent.length, 3);
});

test('a confirmed sign-out clears consent while an unsettled identity only pauses it', async (t) => {
  const { gate, enable, renew } = fixture(t);
  await enable();
  gate.follow(undefined);
  assert.equal(gate.mayUse(), false);
  renew();
  gate.follow('test');
  assert.equal(gate.mayUse(), true);
  gate.follow(null);
  renew();
  gate.follow('test');
  assert.equal(gate.context()?.on, false);
  assert.equal(gate.mayUse(), false);
});

test('Stop can interrupt a running review only with a click in the current round', async (t) => {
  const { call, enable, service, id } = fixture(t);
  const round = await enable();
  const started = Promise.withResolvers<AbortSignal>();
  service.exchange = (_, __, signal, progress) =>
    new Promise((resolve) => {
      progress?.('partial');
      signal.addEventListener('abort', () =>
        resolve({ kind: 'text', text: 'late' })
      );
      started.resolve(signal);
    });
  const pending = call('val.review', { round, model: id, text: 'question' });
  const signal = await started.promise;
  assert.equal((await call('val.cancel', { round }, false)).ok, false);
  assert.equal((await call('val.cancel', { round: round + 1 })).ok, false);
  assert.equal(signal.aborted, false);
  assert.deepEqual(await call('val.cancel', { round }), {
    ok: true,
    value: { kind: 'done' },
  });
  assert.equal(signal.aborted, true);
  assert.deepEqual(await pending, { ok: true, value: { kind: 'uncertain' } });
});
