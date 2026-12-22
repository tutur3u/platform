import { describe, expect, it } from 'vitest';

import { findMatchingOption, formatAnswerForQuestion } from './answer-utils';
import { getNextSectionTarget } from './branching';
import { createTestFormDefinition } from './test-support/form-fixtures';
import type { FormDefinition, FormDefinitionQuestion } from './types';

const baseForm: FormDefinition = createTestFormDefinition({
  title: 'Form',
  sections: [
    {
      id: 'section-1',
      title: 'Section 1',
      description: '',
      image: { storagePath: '', url: '', alt: '' },
      questions: [
        {
          id: 'question-1',
          sectionId: 'section-1',
          type: 'single_choice',
          title: 'Choose one',
          description: '',
          required: false,
          image: { storagePath: '', url: '', alt: '' },
          settings: { optionLayout: 'list' },
          options: [
            {
              id: 'option-1',
              label: '**Hello** world',
              value: 'hello-world',
              image: { storagePath: '', url: '', alt: '' },
            },
          ],
        },
      ],
    },
    {
      id: 'section-2',
      title: 'Section 2',
      description: '',
      image: { storagePath: '', url: '', alt: '' },
      questions: [],
    },
  ],
  logicRules: [
    {
      id: 'rule-1',
      triggerType: 'question',
      sourceQuestionId: 'question-1',
      operator: 'equals',
      comparisonValue: 'Hello world',
      actionType: 'go_to_section',
      targetSectionId: 'section-2',
    },
  ],
});

describe('form markdown option helpers', () => {
  it('matches plain text answers against markdown labels', () => {
    const question = baseForm.sections[0]?.questions[0];

    expect(findMatchingOption(question, 'Hello world')?.value).toBe(
      'hello-world'
    );
  });

  it('keeps branching working when comparison labels contain markdown-free text', () => {
    expect(
      getNextSectionTarget(baseForm, 'section-1', {
        'question-1': 'hello-world',
      })
    ).toEqual({
      type: 'section',
      targetSectionId: 'section-2',
    });
  });
});

describe('answers of a removed option', () => {
  const choice = (...options: [value: string, label: string][]) =>
    ({
      ...baseForm.sections[0]!.questions[0]!,
      options: options.map(([value, label]) => ({
        id: value,
        value,
        label,
        image: { storagePath: '', url: '', alt: '' },
      })),
    }) satisfies FormDefinitionQuestion;

  it.each([
    ['a label that shortened to the same value', 'b', ['b-2', 'Bà']],
    ['a label equal to the stored value', 'b', ['b-2', 'b']],
    ['a label that differs only by case', 'b', ['b-2', 'B']],
    ['the option at a numbered position', 'option-1', ['option-2', 'Khác']],
    ['a label that differs only by accents', 'Bố', ['bo', 'Bo']],
    ['a label without its symbol', '>18', ['18', '18']],
  ] as const)('are not matched to %s', (_name, stored, option) => {
    const question = choice([...option]);

    expect(findMatchingOption(question, stored)).toBeUndefined();
    expect(formatAnswerForQuestion(question, stored)).toEqual({
      value: `Removed option (${stored})`,
      unresolvedValues: [`Removed option (${stored})`],
    });
  });

  it('are not matched to a label two options share', () => {
    expect(
      findMatchingOption(choice(['a', 'Khác'], ['a-2', 'Khác']), 'Khác')
    ).toBeUndefined();
  });

  it('show a short code for a random value, in the language asked for', () => {
    const question = choice(['b-2', 'Bà']);
    const stored = 'opt_0123456789ab';

    expect(formatAnswerForQuestion(question, stored).value).toBe(
      'Removed option (012345)'
    );
    expect(
      formatAnswerForQuestion(question, stored, { locale: 'vi' }).value
    ).toBe('Lựa chọn đã xoá (012345)');
    expect(formatAnswerForQuestion(undefined, [stored]).value).toBe(
      'Removed option (012345)'
    );
  });

  it('keep their place in a ranking', () => {
    expect(
      formatAnswerForQuestion({ ...choice(['b-2', 'Bà']), type: 'ranking' }, [
        'b',
        'b-2',
      ]).value
    ).toBe('1. Removed option (b), 2. Bà');
  });

  it('are not confused with text given before the question had options', () => {
    expect(
      formatAnswerForQuestion(choice(['b-2', 'Bà']), 'hello', {
        storedType: 'short_text',
      }).value
    ).toBe('hello');
  });
});
