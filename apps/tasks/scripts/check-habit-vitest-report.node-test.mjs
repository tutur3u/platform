import assert from 'node:assert/strict';
import test from 'node:test';
import { checkHabitVitestReport } from './check-habit-vitest-report.mjs';

test('accepts a report when every habit entry test passed', () => {
  checkHabitVitestReport({
    numTotalTests: 2,
    numPassedTests: 2,
    numPendingTests: 0,
  });
});

test('rejects an otherwise successful run with a skipped test', () => {
  assert.throws(
    () =>
      checkHabitVitestReport({
        success: true,
        numTotalTests: 2,
        numPassedTests: 1,
        numPendingTests: 1,
      }),
    /1\/2 passed, 1 pending or skipped/
  );
});

test('rejects an empty report', () => {
  assert.throws(
    () => checkHabitVitestReport({ numTotalTests: 0 }),
    /No habit entry tests ran/
  );
});
