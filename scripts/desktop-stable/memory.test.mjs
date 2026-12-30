import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NOT_TESTED, RED } from '../desktop-canary/signed-use/words.mjs';
import { addMemory, MEMORY, onlyNew } from './memory.mjs';

const OLD = { id: 'a', kind: 'memory', title: 'Tea', body: 'Green tea.' };
const OURS = {
  id: 'b',
  kind: 'memory',
  title: 'Opening hours',
  body: MEMORY,
};

/** An engine that gives these answers to the call of 1.0. */
function engine(capture, { saves = 200, after = [OLD, OURS] } = {}) {
  const calls = [];
  let entries = [OLD];
  const call = async (method, path, body) => {
    calls.push([method, path, body]);
    if (path === 'mind/capture') return capture;
    if (method === 'GET')
      return { status: 200, value: { revision: 7, entries } };
    if (saves === 200) entries = after;
    return { status: saves, value: {} };
  };
  return { call, calls };
}
const older = { onlyShowsMemories: false };
const newer = { onlyShowsMemories: true };
const refuses = { status: 404, value: { error: 'not_found' } };

test('a 1.0 that saves no memory is at fault', async () => {
  const takes = engine({ status: 200, value: { memoryId: 'b' } });
  assert.equal(await addMemory(takes.call, older), 'b');
  assert.equal(takes.calls.length, 1);
  for (const answer of [
    refuses,
    { status: 200, value: {} },
    { status: 500, value: { memoryId: 'b' } },
  ])
    await assert.rejects(addMemory(engine(answer).call, older), { word: RED });
});

test('1.1.0 refuses the old call and gets its memory in the later way', async () => {
  const { call, calls } = engine(refuses);
  assert.equal(await addMemory(call, newer), 'b');
  assert.deepEqual(
    calls.map(([method, path]) => `${method} ${path}`),
    ['POST mind/capture', 'GET studio', 'POST studio/entries', 'GET studio']
  );
  const { id: _, ...ours } = OURS;
  assert.deepEqual(calls[2][2], { revision: 7, ...ours });
});

test('any other answer of 1.1.0 to the old call is a fault', async () => {
  for (const answer of [
    { status: 200, value: { memoryId: 'b' } },
    { status: 500, value: { error: 'not_found' } },
    { status: 404, value: { error: 'no_project' } },
    { status: 404, value: null },
  ]) {
    const { call, calls } = engine(answer);
    await assert.rejects(addMemory(call, newer), { word: RED });
    assert.equal(calls.length, 1);
  }
});

test('a memory that cannot be made says nothing about the app', async () => {
  const { call } = engine(refuses, { saves: 409 });
  await assert.rejects(addMemory(call, newer), { word: NOT_TESTED });
});

test('exactly our memory is new and nothing else changes', async () => {
  assert.equal(onlyNew([OLD], [OLD, OURS]), 'b');
  for (const after of [
    [OLD],
    [OURS],
    [{ ...OLD, body: 'Black tea.' }, OURS],
    [OLD, OURS, { ...OURS, id: 'c' }],
    [OLD, { ...OURS, body: 'Other' }],
    [OLD, { ...OURS, kind: 'note' }],
  ]) {
    assert.equal(onlyNew([OLD], after), null);
    const { call } = engine(refuses, { after });
    await assert.rejects(addMemory(call, newer), { word: RED });
  }
});
