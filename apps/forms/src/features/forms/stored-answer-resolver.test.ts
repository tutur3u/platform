import { describe, expect, it } from 'vitest';
import { createStoredAnswerQuestionResolver } from './answer-utils';
import type { FormDefinition, FormResponseAnswerRow } from './types';

const form = {
  sections: [
    {
      questions: [{ id: 'q', type: 'short_text', title: 'Name', options: [] }],
    },
  ],
} as unknown as FormDefinition;

const answer = (overrides: Partial<FormResponseAnswerRow> = {}) =>
  ({
    response_id: 'r1',
    question_id: null,
    question_title: 'Name',
    question_type: 'short_text',
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  }) as FormResponseAnswerRow;

function resolve(
  others: FormResponseAnswerRow[],
  questionCreatedAt = '2026-12-02T00:00:00Z'
) {
  const unlinked = answer();
  return createStoredAnswerQuestionResolver(form, {
    answers: [unlinked, ...others],
    questionCreatedAt: new Map([['q', questionCreatedAt]]),
  })(unlinked)?.id;
}

const later = '2026-12-03T00:00:00Z';

describe('matching an unlinked answer by title', () => {
  it('matches when nothing points to another question', () => {
    expect(
      resolve([
        answer({ response_id: 'r2' }),
        answer({ response_id: 'r3', question_id: 'q', created_at: later }),
      ])
    ).toBe('q');
  });

  it.each([
    ['the question is older than the answer', [], '2026-11-30T00:00:00Z'],
    ['the question was added after the change', [], '2026-12-23T00:00:00Z'],
    ['the question has no readable time', [], ''],
    [
      'an answer as old is still linked',
      [
        answer({
          response_id: 'r2',
          question_id: 'other',
          question_title: 'City',
        }),
      ],
    ],
    ['a response repeats the title', [answer()]],
    [
      'the title was used by a renamed question',
      [answer({ response_id: 'r2', question_id: 'other', created_at: later })],
    ],
    [
      'a question with the title was deleted later',
      [answer({ response_id: 'r2', created_at: later })],
    ],
  ])('refuses when %s', (_name, others, questionCreatedAt?: string) => {
    expect(resolve(others, questionCreatedAt)).toBeUndefined();
  });
});
