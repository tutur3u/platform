import assert from 'node:assert/strict';
import test from 'node:test';
import { failureDetails, maskEngineLines } from './engine-diagnostics.mjs';

test('nested engine failures keep comparisons but hide private output', () => {
  const fake = 'example-only-'.repeat(4);
  const stdout = [
    '# Subtest: parent',
    '    ok 1 - unrelated',
    '      actual: unrelated output',
    '    not ok 2 - child',
    '      ---',
    '      error: token=short-example',
    '      expected: 74',
    '      actual: 1',
    '      stack: |-',
    '        at /Users/person-a/project/source.ts:5',
    '        at /home/person-b/project/source.ts:6',
    '        at C:\\Users\\person-c\\project\\source.ts:7',
    '        at ' + fake + ' ::warning:: ##[error]',
    '      ...',
    'not ok 1 - parent',
  ].join('\n');
  const log = maskEngineLines(
    failureDetails({ stdout, status: 1, stderr: 'private output' })
  ).join('\n');
  for (const hidden of [
    'person-',
    fake,
    'short-example',
    '::',
    '##[',
    'unrelated',
    'private output',
  ])
    assert.ok(!log.includes(hidden));
  for (const kept of [
    'child',
    'parent',
    'expected: 74',
    'actual: 1',
    'source.ts:7',
    '[redacted]',
  ])
    assert.ok(log.includes(kept));
});

test('engine timeout reports the active test with bounded output', () => {
  const error = Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
  const lines = maskEngineLines(
    failureDetails({ error, stdout: '    # Subtest: pending', status: null })
  );
  assert.ok(lines.includes('ETIMEDOUT'));
  assert.ok(lines.some((line) => line.includes('pending')));
  const bounded = maskEngineLines(Array(220).fill('a '.repeat(600)));
  assert.equal(bounded.length, 200);
  assert.ok(bounded.every((line) => line.length <= 512));
});
