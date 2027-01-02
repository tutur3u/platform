import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetedRead, vietnamDay } from './daily-slot.mjs';

test('the API request budget counts failures, and request 61 never leaves the process', () => {
  let sent = 0;
  const budget = budgetedRead(() => {
    sent++;
    throw new Error('provider fault');
  });
  for (let n = 0; n < 60; n++)
    assert.throws(() => budget.read('fixture'), /provider fault/u);
  assert.throws(() => budget.read('fixture'), /budget exhausted/u);
  assert.equal(sent, 60);
});

test('a day begins at midnight in Vietnam', () => {
  assert.equal(vietnamDay(Date.parse('2027-01-01T16:59:59Z')), '270101');
  assert.equal(vietnamDay(Date.parse('2027-01-01T17:00:00Z')), '270102');
});
