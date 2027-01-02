import assert from 'node:assert/strict';
import { test } from 'node:test';
import fixture from './answer.fixture.json' with { type: 'json' };
import {
  completionFault,
  continues,
  finishAnswer,
  missingChat,
  observe,
  quiet,
  restarted,
  stayed,
  supports,
  unsent,
  writing,
} from './proof.mjs';

const source = 'e'.repeat(40);
const env = {
  RELEASE_SOURCE_SHA: source,
  UPDATE_FROM: '1.1.2',
};
const old = {
  CFBundleIdentifier: 'com.tuturuuu.desktop',
  CFBundleShortVersionString: '1.1.2',
  CFBundleVersion: '10102',
};
const next = {
  ...old,
  CFBundleShortVersionString: '1.1.99',
  CFBundleVersion: '10199',
};

test('missing, invalid or short system idle evidence fails closed', () => {
  assert.ok(quiet(125, 125_000));
  assert.ok(quiet(60, 60_000));
  for (const seconds of [undefined, NaN, Infinity, 0, 124.999])
    assert.equal(quiet(seconds, 125_000), false);
});

test('only the four cases and reviewed release source are admitted', () => {
  for (const IDLE_CASE of ['draft', 'clean', 'answer', 'deleted'])
    assert.ok(supports({ ...env, IDLE_CASE }, source));
  for (const IDLE_CASE of [undefined, 'idle', 'constructor', 'CLEAN'])
    assert.equal(supports({ ...env, IDLE_CASE }, source), false);
  const clean = { ...env, IDLE_CASE: 'clean' };
  // Before a commit is named, nothing is admitted.
  assert.equal(supports(clean, null), false);
  assert.equal(supports({ ...clean, UPDATE_FROM: '1.0.3' }, source), false);
  assert.equal(
    supports({ ...clean, RELEASE_SOURCE_SHA: 'a'.repeat(40) }, source),
    false
  );
});

test('protection needs the original PID, public identity, version and build', () => {
  assert.ok(stayed(41, 41, old));
  assert.equal(stayed(41, 42, old), false);
  assert.equal(stayed(null, null, old), false);
  for (const bad of [
    undefined,
    next,
    { ...old, CFBundleVersion: '10199' },
    { ...old, CFBundleIdentifier: 'another' },
  ])
    assert.equal(stayed(41, 41, bad), false);
});

test('a clean exit alone, an unfinished install or a wrong successor fails', () => {
  assert.ok(restarted(41, 42, next, false));
  for (const pid of [41, null, 0, '42'])
    assert.equal(restarted(41, pid, next, false), false);
  for (const installing of [true, undefined, null])
    assert.equal(restarted(41, 42, next, installing), false);
  for (const bad of [old, undefined, { ...next, CFBundleVersion: '10102' }])
    assert.equal(restarted(41, 42, bad, false), false);
});

test('no saved chat and no pending, failed or finished submission', () => {
  assert.ok(unsent([], []));
  for (const bad of [null, undefined, {}, '', [{ state: 'failed' }]]) {
    assert.equal(unsent(bad, []), false);
    assert.equal(unsent([], bad), false);
  }
});

const active = {
  chat: 'one',
  run: 'first',
  question: 'How much rice is in stock?',
  provider: 'ollama',
  model: 'made-up:1b',
  state: 'writing',
};

test('the same answer must be writing on every observation', () => {
  const identity = writing([active]);
  assert.deepEqual(identity, { chat: 'one', run: 'first' });
  assert.ok(continues(identity, [active]));
  for (const bad of [null, [], [null], [active, active]])
    assert.equal(continues(identity, bad), false);
  for (const change of [
    { state: 'waiting' },
    { state: 'done' },
    { state: 'failed' },
    { question: 'other' },
    { model: 'other' },
    { run: '' },
    { run: 'replacement' },
    { chat: 'two' },
  ])
    assert.equal(continues(identity, [{ ...active, ...change }]), false);
});

// The checked fields of the loopback replies, with synthetic identifiers.
const { done, detail } = fixture;

test('the original chat has exactly one complete synthetic turn', () => {
  const identity = writing([active]);
  const [turn] = detail.turns;
  const fault = (list, saved = detail) =>
    completionFault(identity, list, saved);
  assert.equal(fault([done]), null);
  for (const list of [null, []])
    assert.equal(fault(list), 'Missing answer entry');
  assert.equal(fault([done, done]), 'Unexpected answer count');
  assert.equal(fault([active]), 'Unfinished answer');
  assert.equal(fault([{ ...active, state: 'failed' }]), 'Failed answer');
  assert.equal(fault([{ ...done, run: 'replacement' }]), 'Another run');
  assert.equal(fault([{ ...done, chat: 'two' }]), 'Another chat');
  for (const change of [
    { question: active.question },
    { question: 'A different question' },
    { question: undefined },
    { question: null },
    { provider: 'other' },
    { model: 'other' },
  ])
    assert.equal(fault([{ ...done, ...change }]), 'Changed answer entry');
  assert.equal(fault([done], null), 'Missing stored chat');
  assert.equal(
    fault([done], { ...detail, thread: { id: 'other' } }),
    'Another stored chat'
  );
  const stored = (turns) => fault([done], { ...detail, turns });
  assert.equal(stored([]), 'Missing stored turn');
  assert.equal(stored([turn, turn]), 'Unexpected stored turn count');
  assert.equal(stored([{ ...turn, question: '' }]), 'Changed stored question');
  assert.equal(
    stored([{ ...turn, answer: 'We have' }]),
    'Changed stored answer'
  );
});

test('only a missing chat detail maps a 404 to a missing stored chat', () => {
  assert.ok(missingChat('chat/one', 404));
  for (const path of ['chat', 'chat/', 'answers', 'other/one', 'chat/one/send'])
    assert.equal(missingChat(path, 404), false);
  for (const status of [200, 401, 500])
    assert.equal(missingChat('chat/one', status), false);
});

test('finish reads both replies together and never rechecks a terminal result', async () => {
  for (const [last, saved, expected] of [
    [[done], detail, null],
    [[], detail, 'Missing answer entry'],
    [[done], null, 'Missing stored chat'],
    [[done], { ...detail, turns: [] }, 'Missing stored turn'],
    [[{ ...active, state: 'failed' }], detail, 'Failed answer'],
  ]) {
    const replies = [[active], detail, last, saved];
    const calls = [];
    const result = await finishAnswer(
      writing([active]),
      { end: async () => calls.push('end') },
      async (path) => {
        calls.push(path);
        return replies.shift();
      },
      async (seconds, read) => {
        assert.equal(seconds, 20);
        assert.equal(await read(), false);
        return await read();
      }
    );
    assert.deepEqual(calls, [
      'end',
      'answers',
      'chat/one',
      'answers',
      'chat/one',
    ]);
    assert.deepEqual(result, {
      detail: expected ? null : detail,
      fault: expected,
    });
  }
});

test('an answer still being written at the deadline has not finished', async () => {
  const result = await finishAnswer(
    writing([active]),
    { end: async () => {} },
    async (path) => (path === 'answers' ? [active] : detail),
    async (seconds, read) => {
      assert.equal(seconds, 20);
      assert.equal(await read(), false);
      return null;
    }
  );
  assert.deepEqual(result, { detail: null, fault: 'Unfinished answer' });
});

test('125 seconds start after proof and include a final observation', async () => {
  let elapsed = 0;
  const samples = [];
  await observe(
    () => samples.push(elapsed),
    () => elapsed,
    (ms) => {
      elapsed += ms;
    }
  );
  assert.equal(samples[0], 0);
  assert.ok(samples.at(-1) >= 125_000);
  assert.ok(samples.some((time) => time >= 60_000 && time < 90_000));
  assert.ok(samples.some((time) => time >= 90_000 && time < 120_000));
});

test('an intermediate failure or a stalled observer cannot pass', async () => {
  let elapsed = 0;
  await assert.rejects(
    observe(
      () => {
        if (elapsed === 62_000) throw new Error('interrupted');
      },
      () => elapsed,
      (ms) => {
        elapsed += ms;
      }
    ),
    /interrupted/u
  );
  await assert.rejects(
    observe(
      () => {},
      () => elapsed,
      () => {
        elapsed += 125_000;
      }
    ),
    /Observation gap/u
  );
});
