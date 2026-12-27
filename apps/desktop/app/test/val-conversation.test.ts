import assert from 'node:assert/strict';
import test from 'node:test';
import { recent } from '../src/shared/val/conversation.ts';

test('drop the oldest complete pairs at either limit, never skip over an oversized reply', () => {
  const turns = Array.from({ length: 41 }, (_, i) => ({
    question: String(i),
    answer: 'reply',
  }));
  assert.deepEqual(recent(turns), turns.slice(1));
  const full = { question: 'a'.repeat(20000), answer: 'b'.repeat(40000) };
  assert.deepEqual(recent([...turns, full]), [full]);
  assert.deepEqual(
    recent([...turns, full, ...turns.slice(-2)]),
    turns.slice(-2)
  );
  assert.deepEqual(
    recent([...turns, { ...full, answer: full.answer + 'c' }]),
    []
  );
});
