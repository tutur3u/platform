import assert from 'node:assert/strict';
import test from 'node:test';
import {
  enrollmentMessage,
  enrollmentReason,
} from '../src/main/private-update/enrollment.ts';

test('enrollment names every refusal without revealing a draft while locked', () => {
  const ready = {
    locked: false,
    question: false,
    window: true,
    busy: false,
    proven: true,
    blocked: () => false as const,
  };
  assert.equal(enrollmentReason(ready), false);
  const reasons = new Set<string>();
  for (const [expected, change] of [
    [
      'locked',
      { locked: true, blocked: () => assert.fail('private state accessed') },
    ],
    ['question', { question: true }],
    ['window', { window: false }],
    ['busy', { busy: true }],
    ['startup', { proven: false }],
    ['chooser', { blocked: () => 'chooser' as const }],
    ['draft', { blocked: () => 'draft' as const }],
    ['computer', { blocked: () => 'computer' as const }],
    ['engine', { blocked: () => 'engine' as const }],
  ] as const) {
    const reason = enrollmentReason({ ...ready, ...change });
    assert.equal(reason, expected);
    assert.ok(reason);
    for (const vi of [false, true]) {
      const sentence = enrollmentMessage(reason, vi);
      assert.match(sentence, /^[^.]+\.$/);
      reasons.add(sentence);
    }
  }
  assert.equal(reasons.size, 18);
});
