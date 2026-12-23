import { describe, expect, it } from 'vitest';
import {
  getNextSectionTarget,
  getReachableSectionIds,
  matchesRule,
} from './branching';
import { createTestFormDefinition } from './test-support/form-fixtures';
import type { FormDefinition } from './types';

const baseForm: FormDefinition = createTestFormDefinition({
  title: 'Branching test',
  sections: [
    {
      id: 'a0bba3b1-8861-4f5f-b174-746f75949010',
      title: 'Section A',
      description: '',
      image: {
        storagePath: '',
        url: '',
        alt: '',
      },
      questions: [
        {
          id: 'a0bba3b1-8861-4f5f-b174-746f75949011',
          sectionId: 'a0bba3b1-8861-4f5f-b174-746f75949010',
          type: 'single_choice',
          title: 'Are you a manager?',
          description: '',
          required: true,
          image: { storagePath: '', url: '', alt: '' },
          settings: {},
          options: [
            {
              id: 'a0bba3b1-8861-4f5f-b174-746f75949012',
              label: 'Yes',
              value: 'yes',
              image: { storagePath: '', url: '', alt: '' },
            },
            {
              id: 'a0bba3b1-8861-4f5f-b174-746f75949013',
              label: 'No',
              value: 'no',
              image: { storagePath: '', url: '', alt: '' },
            },
          ],
        },
      ],
    },
    {
      id: 'a0bba3b1-8861-4f5f-b174-746f75949020',
      title: 'Section B',
      description: '',
      image: {
        storagePath: '',
        url: '',
        alt: '',
      },
      questions: [],
    },
    {
      id: 'a0bba3b1-8861-4f5f-b174-746f75949030',
      title: 'Section C',
      description: '',
      image: {
        storagePath: '',
        url: '',
        alt: '',
      },
      questions: [],
    },
  ],
  logicRules: [
    {
      id: 'a0bba3b1-8861-4f5f-b174-746f75949040',
      triggerType: 'question',
      sourceQuestionId: 'a0bba3b1-8861-4f5f-b174-746f75949011',
      operator: 'equals',
      comparisonValue: 'yes',
      actionType: 'go_to_section',
      targetSectionId: 'a0bba3b1-8861-4f5f-b174-746f75949030',
    },
  ],
});

describe('forms branching', () => {
  it('matches contains rules against array answers', () => {
    expect(matchesRule('contains', 'beta', ['alpha', 'beta tester'])).toBe(
      true
    );
  });

  it('branches to a target section when a rule matches', () => {
    const firstSection = baseForm.sections[0];
    const firstQuestion = firstSection?.questions[0];

    expect(firstSection).toBeDefined();
    expect(firstQuestion).toBeDefined();

    const next = getNextSectionTarget(baseForm, firstSection!.id, {
      [firstQuestion!.id]: 'yes',
    });

    expect(next).toEqual({
      type: 'section',
      targetSectionId: 'a0bba3b1-8861-4f5f-b174-746f75949030',
    });
  });

  it('branches when a choice rule stores the visible option label', () => {
    const firstSection = baseForm.sections[0];
    const firstQuestion = firstSection?.questions[0];

    expect(firstSection).toBeDefined();
    expect(firstQuestion).toBeDefined();

    const next = getNextSectionTarget(
      {
        ...baseForm,
        logicRules: [
          {
            ...baseForm.logicRules[0]!,
            comparisonValue: 'Yes',
          },
        ],
      },
      firstSection!.id,
      {
        [firstQuestion!.id]: 'yes',
      }
    );

    expect(next).toEqual({
      type: 'section',
      targetSectionId: 'a0bba3b1-8861-4f5f-b174-746f75949030',
    });
  });

  it('keeps the linear path when no rule matches', () => {
    const firstSection = baseForm.sections[0];
    const firstQuestion = firstSection?.questions[0];

    expect(firstSection).toBeDefined();
    expect(firstQuestion).toBeDefined();

    const reachable = getReachableSectionIds(baseForm, {
      [firstQuestion!.id]: 'no',
    });

    expect(reachable).toEqual([
      'a0bba3b1-8861-4f5f-b174-746f75949010',
      'a0bba3b1-8861-4f5f-b174-746f75949020',
      'a0bba3b1-8861-4f5f-b174-746f75949030',
    ]);
  });

  it('section-end completion-only rule submits when leaving section', () => {
    const firstSection = baseForm.sections[0];
    const formWithSectionEnd: FormDefinition = {
      ...baseForm,
      logicRules: [
        {
          id: 'rule-section-end',
          triggerType: 'section_end',
          sourceSectionId: firstSection!.id,
          sourceQuestionId: null,
          operator: 'equals',
          comparisonValue: '',
          actionType: 'submit',
        },
      ],
    };

    const next = getNextSectionTarget(formWithSectionEnd, firstSection!.id, {
      [baseForm.sections[0]!.questions[0]!.id]: 'yes',
    });

    expect(next).toEqual({ type: 'submit' });
  });

  it('section-end question-based rule branches when condition matches', () => {
    const firstSection = baseForm.sections[0];
    const firstQuestion = firstSection?.questions[0];
    const formWithSectionEnd: FormDefinition = {
      ...baseForm,
      logicRules: [
        {
          id: 'rule-section-end',
          triggerType: 'section_end',
          sourceSectionId: firstSection!.id,
          sourceQuestionId: firstQuestion!.id,
          operator: 'equals',
          comparisonValue: 'yes',
          actionType: 'go_to_section',
          targetSectionId: 'a0bba3b1-8861-4f5f-b174-746f75949030',
        },
      ],
    };

    const next = getNextSectionTarget(formWithSectionEnd, firstSection!.id, {
      [firstQuestion!.id]: 'yes',
    });

    expect(next).toEqual({
      type: 'section',
      targetSectionId: 'a0bba3b1-8861-4f5f-b174-746f75949030',
    });
  });

  it('leaves a contains rule on a text question a partial match', () => {
    const section = baseForm.sections[0]!;
    const question = section.questions[0]!;
    const form: FormDefinition = {
      ...baseForm,
      sections: [
        {
          ...section,
          questions: [{ ...question, type: 'short_text', options: [] }],
        },
        ...baseForm.sections.slice(1),
      ],
      logicRules: [
        {
          ...baseForm.logicRules[0]!,
          operator: 'contains',
          comparisonValue: 'Manager',
        },
      ],
    };

    expect(
      getNextSectionTarget(form, section.id, {
        [question.id]: 'I am a manager',
      }).targetSectionId
    ).toBe(baseForm.logicRules[0]!.targetSectionId);
  });

  it.each([
    ['multiple_choice', ['b-2'], 'next'],
    ['multiple_choice', ['b-2', 'b'], 'section'],
    ['single_choice', 'b-2', 'next'],
    ['dropdown', 'b', 'section'],
  ] as const)(
    'compares whole option values for contains on %s %j',
    (type, answer, expected) => {
      const section = baseForm.sections[0]!;
      const question = section.questions[0]!;
      const [first, second] = question.options;
      const form: FormDefinition = {
        ...baseForm,
        sections: [
          {
            ...section,
            questions: [
              {
                ...question,
                type,
                options: [
                  { ...first!, label: 'Bố', value: 'b' },
                  { ...second!, label: 'Bà', value: 'b-2' },
                ],
              },
            ],
          },
          ...baseForm.sections.slice(1),
        ],
        logicRules: [
          {
            ...baseForm.logicRules[0]!,
            operator: 'contains',
            comparisonValue: 'b',
          },
        ],
      };

      expect(
        getNextSectionTarget(form, section.id, { [question.id]: answer }).type
      ).toBe(expected);
    }
  );
});
