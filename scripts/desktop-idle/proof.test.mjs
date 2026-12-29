import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  completed,
  continues,
  observe,
  quiet,
  restarted,
  stayed,
  supports,
  unsent,
  writing,
} from './proof.mjs';

const env = {
  RELEASE_SOURCE_SHA: '01f67b744e4dcb198e8fdcba5f8e54cc2fa4988b',
  UPDATE_FROM: '1.1.0',
};
const old = {
  CFBundleIdentifier: 'com.tuturuuu.desktop',
  CFBundleShortVersionString: '1.1.0',
  CFBundleVersion: '10100',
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

test('only the three cases and reviewed release source are admitted', () => {
  for (const IDLE_CASE of ['draft', 'clean', 'answer'])
    assert.ok(supports({ ...env, IDLE_CASE }));
  for (const IDLE_CASE of [undefined, 'idle', 'constructor', 'CLEAN'])
    assert.equal(supports({ ...env, IDLE_CASE }), false);
  const clean = { ...env, IDLE_CASE: 'clean' };
  assert.equal(supports({ ...clean, UPDATE_FROM: '1.0.3' }), false);
  assert.equal(
    supports({ ...clean, RELEASE_SOURCE_SHA: 'a'.repeat(40) }),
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
  for (const bad of [old, undefined, { ...next, CFBundleVersion: '10100' }])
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

test('the original chat has exactly one complete synthetic turn', () => {
  const identity = writing([active]);
  const turn = {
    question: active.question,
    answer: 'We have 12 kilos of rice.',
  };
  const detail = { thread: { id: active.chat }, turns: [turn] };
  const done = [{ ...active, state: 'done' }];
  assert.ok(completed(identity, done, detail));
  for (const bad of [[], [active], [{ ...done[0], run: 'replacement' }]])
    assert.equal(completed(identity, bad, detail), false);
  assert.equal(
    completed(identity, done, { ...detail, thread: { id: 'other' } }),
    false
  );
  for (const turns of [[], [turn, turn], [{ ...turn, answer: 'We have' }]])
    assert.equal(completed(identity, done, { ...detail, turns }), false);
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
