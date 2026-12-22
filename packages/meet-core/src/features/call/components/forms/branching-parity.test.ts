import { expect, it } from 'vitest';
import {
  getReachableSectionIds,
  type matchesRule,
} from '../../../../../../../apps/forms/src/features/forms/branching';
import { planMeetFormsPath } from './respondent-flow';
import type {
  MeetFormsAnswer,
  MeetFormsDefinition,
  MeetFormsQuestion,
} from './types';

type Operator = Parameters<typeof matchesRule>[0];
type Options = [label: string, value: string][];

/** The sections the respondent sees, and those the server accepts. */
function paths(
  type: 'short_text' | 'multiple_choice' | 'single_choice' | 'nps',
  options: Options,
  operator: Operator,
  comparisonValue: string,
  answer: MeetFormsAnswer
) {
  const question = {
    id: 'question',
    title: 'Question',
    type,
    options: options.map(([label, value]) => ({ label, value })),
  } satisfies MeetFormsQuestion;
  const form: MeetFormsDefinition = {
    id: 'form',
    launchId: 'launch',
    versionId: 'version',
    title: 'Survey',
    sections: [
      { id: 'first', questions: [question] },
      { id: 'skipped', questions: [] },
      { id: 'target', questions: [] },
    ],
    logicRules: [
      {
        triggerType: 'question',
        sourceQuestionId: 'question',
        operator,
        comparisonValue,
        actionType: 'go_to_section',
        targetSectionId: 'target',
      },
    ],
  };
  const answers = { question: answer };

  return {
    client: planMeetFormsPath(form, answers).path.map(({ id }) => id),
    server: getReachableSectionIds(
      form as unknown as Parameters<typeof getReachableSectionIds>[0],
      answers
    ),
  };
}

const PARENTS: Options = [
  ['Bố', 'b'],
  ['Bà', 'b-2'],
];
const LANGUAGES: Options = [
  ['C++', 'c'],
  ['C', 'c-2'],
];
const SWAPPED: Options = [
  ['No', 'yes'],
  ['Yes', 'no'],
];
const LABELLED: Options = [
  ['**Yes**', 'opt-1'],
  ['No', 'opt-2'],
];

it.each<[string, Parameters<typeof paths>, boolean]>([
  [
    'the rule of one option',
    ['multiple_choice', PARENTS, 'contains', 'b', ['b']],
    true,
  ],
  [
    'a value inside another value',
    ['multiple_choice', PARENTS, 'contains', 'b', ['b-2']],
    false,
  ],
  [
    'an option among several',
    ['multiple_choice', PARENTS, 'contains', 'b', ['b-2', 'b']],
    true,
  ],
  [
    'a value that is the label of another option',
    ['single_choice', LANGUAGES, 'equals', 'c', 'c'],
    true,
  ],
  [
    'the option whose label is the rule value',
    ['single_choice', LANGUAGES, 'equals', 'c', 'c-2'],
    false,
  ],
  [
    'swapped labels, chosen value',
    ['single_choice', SWAPPED, 'equals', 'yes', 'yes'],
    true,
  ],
  [
    'swapped labels, other value',
    ['single_choice', SWAPPED, 'equals', 'yes', 'no'],
    false,
  ],
  [
    'swapped labels, not equals',
    ['single_choice', SWAPPED, 'not_equals', 'yes', 'yes'],
    false,
  ],
  [
    'a rule that stores a label',
    ['single_choice', LABELLED, 'equals', 'Yes', 'opt-1'],
    true,
  ],
  [
    'a label rule on another option',
    ['multiple_choice', LABELLED, 'contains', 'Yes', ['opt-2']],
    false,
  ],
  [
    'a label rule with not equals',
    ['single_choice', LABELLED, 'not_equals', 'Yes', 'opt-1'],
    false,
  ],
  [
    'a label rule with not equals on another option',
    ['single_choice', LABELLED, 'not_equals', 'Yes', 'opt-2'],
    true,
  ],
  [
    'a rule of a removed option',
    ['single_choice', LABELLED, 'equals', 'gone', 'opt-1'],
    false,
  ],
  [
    'part of a text answer',
    ['short_text', [], 'contains', 'Manager', 'a manager'],
    true,
  ],
  ['a score inside another score', ['nps', [], 'contains', '1', 10], false],
])('takes the same branch as the server for %s', (_name, input, follows) => {
  const { client, server } = paths(...input);

  expect(client).toEqual(
    follows ? ['first', 'target'] : ['first', 'skipped', 'target']
  );
  expect(server).toEqual(client);
});
