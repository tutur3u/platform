import { expect, test } from 'bun:test';
import { processLookup } from '../src/desktop/windows-runtime';

const found = { executable: 'C:\\Lumen\\lumen.exe', command: 'lumen.exe start', startedAt: '2026-01-02T03:04:05.678Z' };

/** A Windows that gives these answers in turn: text, or null when it takes too long or fails. */
function windows(...answers: (string | null)[]) {
  const limits: number[] = [];
  const lookup = processLookup((command, timeout) => {
    limits.push(timeout);
    expect(command[0]).toEndWith('powershell.exe');
    const answer = answers.shift();
    return { success: typeof answer === 'string', stdout: answer ?? '' };
  });
  return { limits, lookup };
}

test('the first answer of Windows may take 30 seconds, and later ones 8', () => {
  const { limits, lookup } = windows(JSON.stringify(found), JSON.stringify(found), JSON.stringify(found));
  expect(lookup(42)).toEqual(found);
  expect(lookup(42)).toEqual(found);
  expect(lookup(43)).toEqual(found);
  expect(limits).toEqual([30_000, 8_000, 8_000]);
});

test('without an answer the process stays unidentified, and Lumen stops', () => {
  const { limits, lookup } = windows(null, null, '', JSON.stringify(found), null, JSON.stringify(found));
  expect(() => lookup(42)).toThrow('Could not inspect the Windows process.');
  // A failure is no answer, so the next try has as much time as the first. "No such process" is one.
  expect(() => lookup(42)).toThrow('Could not inspect the Windows process.');
  expect(lookup(42)).toBeNull();
  expect(lookup(42)).toEqual(found);
  expect(() => lookup(42)).toThrow('Could not inspect the Windows process.');
  // Windows answered once, so a later failure does not bring the long wait back.
  expect(lookup(42)).toEqual(found);
  expect(limits).toEqual([30_000, 30_000, 30_000, 8_000, 8_000, 8_000]);
});

test('a damaged answer is an error, and an impossible number is never asked about', () => {
  const { limits, lookup } = windows('{"executable":');
  expect(() => lookup(42)).toThrow();
  for (const pid of [0, -1, 1.5, Number.NaN, 0x1_0000_0000]) expect(lookup(pid)).toBeNull();
  expect(limits).toEqual([30_000]);
});
