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
import type { SavedKey } from '../src/shared/ai-models.ts';
import type { Turn } from '../src/shared/val/conversation.ts';
import { NOTICE_VERSION } from '../src/shared/val/notice.ts';

const KEY_1: SavedKey = { id: 'default', label: 'Key 1', state: 'saved' };
const ONE = { active: 'default', keys: [KEY_1] };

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
    active: 'default' as string | null,
    keys: [KEY_1] as SavedKey[],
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
    removeOne: async () => {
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
    keys: () => ({
      active: state.saved ? state.active : null,
      keys: state.saved ? state.keys : [],
    }),
    use: (_, key) => {
      state.active = key;
      state.generation += 1;
      return true;
    },
    rename: (_, key, label) => {
      state.keys = state.keys.map((one) =>
        one.id === key ? { ...one, label } : one
      );
      return true;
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
  /** As Chat does it once the person has pressed Send. */
  const send = (
    text: string,
    given: {
      model?: string;
      history?: Turn[];
      current?: () => boolean;
      stop?: AbortSignal;
      soFar?: (text: string) => void;
    } = {}
  ) =>
    table.chat.ask(
      { model: given.model ?? id, text, history: given.history ?? [] },
      given.current ?? (() => true),
      given.stop ?? new AbortController().signal,
      given.soFar ?? (() => {})
    );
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
      value: { kind: 'done', answer: 'accepted', connected: true },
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
    chat: table.chat,
    send,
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
    'val.use',
    'val.rename',
  ]) {
    assert.ok(mayAsk('settings', 'settings', name, {}));
    assert.equal(mayAsk('apps', 'chat', name, {}), false);
  }
  assert.ok(mayAsk('apps', 'chat', 'val.catalogue', {}));
  assert.equal(mayAsk('settings', 'settings', 'val.catalogue', {}), false);
  assert.equal(mayAsk('apps', 'chat', 'val.catalogue', {}, 'notes'), false);
  assert.equal(mayAsk('apps', 'docs', 'val.catalogue', {}, 'chat'), false);
  for (const name of ['val.send', 'val.review', 'val.progress'])
    assert.equal(mayAsk('apps', 'chat', name, {}), false);
});

test('a question goes only with consent, a known model and plain words', async (t) => {
  const { call, enable, state, id, asked, send, chat } = fixture(t);
  const no = { kind: 'not sent' };
  assert.deepEqual(chat.models(), []);
  assert.deepEqual(await send('too early'), no);
  const round = await enable();
  assert.deepEqual(chat.models(), [id]);
  assert.deepEqual(await send('\u200b'), no);
  assert.deepEqual(await send('hidden\u202etext'), no);
  assert.deepEqual(await send('a'.repeat(20_001)), no);
  assert.deepEqual(await send('question', { model: randomUUID() }), no);
  assert.deepEqual(await send('question', { current: () => false }), no);
  assert.deepEqual(await send('question', { stop: AbortSignal.abort() }), no);
  state.permitted = false;
  assert.deepEqual(chat.models(), []);
  assert.deepEqual(await send('question'), no);
  state.permitted = true;
  assert.equal((await call('val.list', { round }, false)).ok, false);
  assert.equal((await call('val.verify', { round }, false)).ok, false);
  const before = state.sent;
  assert.deepEqual(await send('  if x:\n\treturn  '), {
    kind: 'text',
    text: 'example',
  });
  assert.deepEqual(asked, []);
  assert.equal(state.sent, before + 1);
  state.generation++;
  assert.deepEqual(chat.models(), []);
  assert.deepEqual(await send('question'), no);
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
  const { call, enable, service, state, send } = fixture(t);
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
  const pending = send('one message');
  await started.promise;
  const withdrawal = call('val.withdraw', { round, withKey: true });
  assert.deepEqual(await pending, { kind: 'uncertain' });
  assert.deepEqual(await withdrawal, { ok: true, value: 'done' });
  assert.equal(state.removed, 1);
});

test('a stop, another person or a removed key drops the answer', async (t) => {
  for (const what of ['stop', 'person', 'key']) {
    const { call, enable, service, send, state } = fixture(t);
    const round = await enable();
    const sent = Promise.withResolvers<AbortSignal>();
    const answer = Promise.withResolvers<void>();
    service.exchange = async (_, __, signal) => {
      sent.resolve(signal);
      await answer.promise;
      return { kind: 'text', text: 'late answer' };
    };
    const stop = new AbortController();
    let isSame = true;
    const pending = send('one message', {
      stop: stop.signal,
      current: () => isSame,
    });
    const signal = await sent.promise;
    if (what === 'stop') stop.abort();
    if (what === 'person') isSame = false;
    if (what === 'key') await call('val.remove', { round });
    assert.equal(signal.aborted, what !== 'person');
    assert.equal(state.saved, what !== 'key');
    answer.resolve();
    assert.deepEqual(await pending, { kind: 'uncertain' }, what);
  }
});

test('one answer at a time, and the words so far stop with it', async (t) => {
  const { enable, service, send } = fixture(t);
  await enable();
  const words: string[] = [];
  const tell = Promise.withResolvers<(text: string) => void>();
  const answer = Promise.withResolvers<void>();
  service.exchange = async (_, __, ___, progress) => {
    tell.resolve(progress);
    await answer.promise;
    return { kind: 'text', text: 'first' };
  };
  const stop = new AbortController();
  const pending = send('one', {
    stop: stop.signal,
    soFar: (text) => words.push(text),
  });
  const progress = await tell.promise;
  progress('fir');
  assert.deepEqual(await send('two'), { kind: 'not sent' });
  stop.abort();
  progress('first');
  answer.resolve();
  await pending;
  assert.deepEqual(words, ['fir']);
  assert.deepEqual(await send('three'), { kind: 'text', text: 'first' });
});

test('a key that Val refuses leaves no model to ask', async (t) => {
  const { enable, service, send, chat } = fixture(t);
  await enable();
  service.exchange = async () => ({ kind: 'refused', code: 'access' });
  assert.deepEqual(await send('one'), { kind: 'refused', code: 'access' });
  assert.deepEqual(chat.models(), []);
});

test('no session leaves no controls or permission to enroll', async (t) => {
  const { gate, call, state } = fixture(t);
  gate.dispose();
  assert.equal((await call('val.switch')).ok, false);
  assert.equal((await call('val.enroll', { round: 1 })).ok, false);
  assert.equal(state.saved, false);
});

test('engine failures after handover never invite an automatic retry', async (t) => {
  const { enable, service, send } = fixture(t);
  await enable();
  let sends = 0;
  service.exchange = async () => {
    sends++;
    throw new Error('unavailable');
  };
  assert.deepEqual(await send('one message'), { kind: 'uncertain' });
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

test('a new key takes the place of a saved one, and a no from Val keeps it', async (t) => {
  const { call, enable, gate, service, state } = fixture(t);
  const round = await enable();
  const asked: (string | undefined)[] = [];
  service.enroll = async (_session, _current, _signal, how) => {
    asked.push(how?.replace);
    state.generation += 1;
    return 'saved';
  };
  // Only a key that is there can be replaced, and any other word is refused.
  assert.equal(
    (await call('val.enroll', { round, replace: '0123abcd' })).ok,
    false
  );
  assert.equal((await call('val.enroll', { round, replace: 1 })).ok, false);
  assert.equal((await call('val.enroll', { round, key: 'x' })).ok, false);
  assert.deepEqual(asked, []);
  service.exchange = async () => ({ kind: 'refused', code: 'access' });
  assert.deepEqual(await call('val.enroll', { round, replace: 'default' }), {
    ok: true,
    value: { kind: 'done', answer: 'refused', connected: false },
  });
  assert.deepEqual(asked, ['default']);
  assert.ok(gate.context()?.saved);
  assert.deepEqual(await call('val.keyState'), {
    ok: true,
    value: { on: true, saved: true, connected: false, round, ...ONE },
  });
});

test('the models are there after a restart, and nothing is sent for that', async (t) => {
  const { call, enable, id, service, state } = fixture(t);
  const round = await enable();
  const { sent } = state;
  state.generation += 1;
  service.keptModels = () => null;
  assert.deepEqual(await call('val.catalogue'), { ok: true, value: null });
  service.keptModels = () => ['not a name'];
  assert.deepEqual(await call('val.catalogue'), { ok: true, value: null });
  service.keptModels = () => [id];
  assert.deepEqual(await call('val.catalogue'), {
    ok: true,
    value: { ids: [id], round },
  });
  assert.equal(state.sent, sent);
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
    value: {
      ...{ on: true, saved: true, connected: false, round },
      ...{ active: null, keys: [] },
    },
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

test('the turns before it go along in their order', async (t) => {
  const { enable, id, service, send } = fixture(t);
  await enable();
  service.exchange = async (_, proof) => {
    const messages = [
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'answer' },
      { role: 'user', content: 'second' },
    ];
    const body = JSON.stringify({ model: id, messages, stream: true });
    const request = { kind: 'text', method: 'POST', body };
    assert.ok(proof.consume({ ...request, path: '/api/chat/completions' }));
    return { kind: 'text', text: 'answer' };
  };
  const history = [{ question: 'first', answer: 'answer' }];
  assert.equal((await send('second', { history })).kind, 'text');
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
