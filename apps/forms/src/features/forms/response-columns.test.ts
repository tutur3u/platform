import { describe, expect, it } from 'vitest';
import { keyResponseAnswers, uniqueLabels } from './response-columns';
import type { FormResponseAnswerRow } from './types';

const row = (overrides: Partial<FormResponseAnswerRow>) =>
  ({
    question_id: null,
    question_title: 'Name',
    question_type: 'short_text',
    answer_text: null,
    ...overrides,
  }) as FormResponseAnswerRow;

describe('uniqueLabels', () => {
  it('numbers repeats without taking a title another column owns', () => {
    expect(uniqueLabels(['Name', 'Name', 'Name (2)', 'Name'])).toEqual([
      'Name',
      'Name (3)',
      'Name (2)',
      'Name (4)',
    ]);
  });
});

describe('keyResponseAnswers', () => {
  it('keeps every answer when removed questions share a title and type', () => {
    const answers = keyResponseAnswers(
      [row({ answer_text: 'first' }), row({ answer_text: 'second' })],
      ({ answer_text }) => ({
        question: undefined,
        answer: { value: answer_text },
      })
    );

    expect(Object.values(answers).map(({ value }) => value)).toEqual([
      'first',
      'second',
    ]);
  });

  it('gives a question column to the row that references it by ID', () => {
    const question = { id: 'q1', title: 'Name' };
    const answers = keyResponseAnswers(
      [
        row({ answer_text: 'matched by title' }),
        row({ question_id: 'q1', answer_text: 'matched by ID' }),
      ],
      ({ answer_text }) => ({ question, answer: { value: answer_text } })
    );

    expect(answers.q1?.value).toBe('matched by ID');
    expect(Object.values(answers)).toHaveLength(2);
  });
});
