import { readFileSync } from 'node:fs';

export function checkHabitVitestReport(report) {
  const { numTotalTests, numPassedTests, numPendingTests } = report;
  if (!Number.isSafeInteger(numTotalTests) || numTotalTests < 1) {
    throw new Error('No habit entry tests ran');
  }
  if (numPendingTests !== 0 || numPassedTests !== numTotalTests) {
    throw new Error(
      `Habit entry tests must all run and pass (${numPassedTests}/${numTotalTests} passed, ${numPendingTests} pending or skipped)`
    );
  }
}

if (import.meta.main) {
  checkHabitVitestReport(JSON.parse(readFileSync(process.argv[2], 'utf8')));
}
