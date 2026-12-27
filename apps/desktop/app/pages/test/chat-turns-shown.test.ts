import { expect, test } from 'bun:test';
import { turnsShown } from '../src/ui/routes/chat/turns-shown';
import type { Turn } from '../src/ui/routes/chat/types';

const turns = ['first', 'middle', 'last'].map((id): Turn => ({
  ...{ id, question: `${id}?`, answer: `${id}.`, sources: [] },
  ...{ provider: 'google', model: 'large-3', createdAt: 1 },
}));
const shown = (pending?: { replace?: string; failed?: string }) =>
  turnsShown(turns, pending).map(({ id }) => id);

test('a changed question takes the place of the old one while it is answered', () => {
  expect(shown({ replace: 'middle' })).toEqual(['first']);
  expect(shown({ replace: 'first' })).toEqual([]);
});

test('a changed question that fails before its first word: the old one and everything below are still there', () => {
  for (const failed of ['model_offline', 'internal_error', 'unknown', ''])
    expect(shown({ replace: 'middle', failed })).toEqual([
      'first',
      'middle',
      'last',
    ]);
});

test('a changed question that is stopped: the old one and everything below are still there', () => {
  expect(shown({ replace: 'middle', failed: 'cancelled' })).toHaveLength(3);
});

test('a new question hides nothing', () => {
  expect(shown()).toHaveLength(3);
  expect(shown({})).toHaveLength(3);
  expect(shown({ replace: 'gone' })).toHaveLength(3);
});
