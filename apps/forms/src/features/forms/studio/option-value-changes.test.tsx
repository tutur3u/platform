import { act, fireEvent, render, screen } from '@testing-library/react';
import { useFieldArray, useForm } from '@tuturuuu/ui/hooks/use-form';
import { describe, expect, it, vi } from 'vitest';
import { formatAnswerForQuestion } from '../answer-utils';
import { getNextSectionTarget } from '../branching';
import { isGeneratedOptionValue } from '../option-values';
import {
  createDefaultFormStudioInput,
  type FormQuestionInput,
  type FormStudioInput,
} from '../schema';
import { createTestFormDefinition } from '../test-support/form-fixtures';
import type { FormDefinition } from '../types';
import { validateSubmittedAnswers } from '../validation';
import { createOptionInput } from './block-catalog';
import { normalizeComparisonValue } from './logic-rules-utils';
import { renderQuestionEditorChoiceOptions } from './question-editor-choice-options';
import { renderQuestionEditorFields } from './question-editor-fields';
import {
  duplicateQuestionInput,
  exportFormStudioPayload,
  importFormStudioPayload,
  remapFormStudioIds,
  type StudioForm,
  toStudioInput,
} from './studio-utils';

vi.mock('../forms-markdown', () => ({ FormsMarkdown: () => null }));
vi.mock('./form-media-field', () => ({ FormMediaField: () => null }));
vi.mock('../forms-rich-text-editor', () => ({
  FormsRichTextEditor: ({
    value,
    placeholder,
    onChange,
  }: {
    value: string;
    placeholder: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      aria-label={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
vi.mock('@tuturuuu/ui/select', () => ({
  Select: ({
    value,
    onValueChange,
  }: {
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <button
      type="button"
      data-testid="select"
      data-value={value}
      onClick={(event) =>
        onValueChange(event.currentTarget.dataset.next as string)
      }
    />
  ),
  SelectContent: () => null,
  SelectItem: () => null,
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

const image = { storagePath: '', url: '', alt: '' };
const PATH = 'sections.0.questions.0';
type Options = Record<string, string>;
type Operator = 'equals' | 'not_equals' | 'contains';

const SCORE_TYPES = ['linear_scale', 'rating', 'nps'] as const;
const LIST_TYPES = [
  'single_choice',
  'multiple_choice',
  'dropdown',
  'ranking',
] as const;

let form: StudioForm;

/** A form whose rule on the question `q` leads to the section `target`. */
function studioInput(
  options: Options,
  comparisonValue: string,
  type: FormQuestionInput['type'] = 'single_choice',
  operator: Operator = 'equals'
): FormStudioInput {
  const text: FormQuestionInput = {
    type: 'short_text',
    title: 'Text',
    description: '',
    required: false,
    image,
    settings: {},
    options: [],
  };
  const section = (
    id: string,
    questions = [{ ...text, id: `${id}-text` }]
  ) => ({
    id,
    title: id,
    description: '',
    image,
    questions,
  });

  return {
    ...createDefaultFormStudioInput(),
    title: 'Form',
    sections: [
      section('first', [
        {
          ...text,
          id: 'q',
          type,
          options: Object.entries(options).map(([value, label]) => ({
            id: value,
            value,
            label,
            image,
          })),
        },
      ]),
      section('next'),
      section('target'),
    ],
    logicRules: [
      {
        id: 'rule',
        triggerType: 'question',
        sourceSectionId: null,
        sourceQuestionId: 'q',
        operator,
        comparisonValue,
        actionType: 'go_to_section',
        targetSectionId: 'target',
      },
    ],
  };
}

function Editor({ values }: { values: FormStudioInput }) {
  form = useForm<FormStudioInput>({ defaultValues: values }) as StudioForm;
  const question = form.watch(PATH);
  const optionsArray = useFieldArray({
    control: form.control,
    name: `${PATH}.options`,
  });
  const shared = {
    t: ((key: string) => key) as never,
    wsId: 'ws',
    form,
    sectionIndex: 0,
    questionIndex: 0,
    toneClasses: {} as never,
  };

  return (
    <>
      {renderQuestionEditorFields({
        ...shared,
        typePath: `${PATH}.type`,
        questionType: question.type,
        questionTitle: question.title,
        questionDescription: '',
        questionImage: undefined,
        settings: {},
        required: false,
        placeholder: '',
        titlePlaceholder: '',
        showsCharacterCount: false,
        showsDescriptionEditor: false,
        isAnswerable: false,
        isDividerBlock: false,
        isImageBlock: false,
        isYoutubeBlock: false,
        validationMode: undefined,
        validationMin: undefined,
        validationMax: undefined,
        validationPattern: undefined,
        validationMessage: undefined,
      })}
      {renderQuestionEditorChoiceOptions({
        ...shared,
        bodyClassName: '',
        hasChoices: true,
        hasCardChoiceLayout: false,
        optionLayout: 'list',
        optionsArray,
        watchedOptions: question.options,
        addOption: () =>
          optionsArray.append(createOptionInput('studio.new_option')),
      })}
    </>
  );
}

const options = () => form.getValues(`${PATH}.options`);
const comparison = () => form.getValues('logicRules.0.comparisonValue');

/** Replaces a label one letter at a time, calling `check` after each letter. */
function typeLabel(index: number, label: string, check = () => {}) {
  for (let length = 0; length <= label.length; length += 1) {
    fireEvent.change(screen.getAllByLabelText('studio.label')[index]!, {
      target: { value: label.slice(0, length) },
    });
    check();
  }
}

function changeType(type: FormQuestionInput['type']) {
  const select = screen
    .getAllByTestId('select')
    .find(({ dataset }) => dataset.value === form.getValues(`${PATH}.type`))!;
  select.dataset.next = type;
  fireEvent.click(select);
}

const addOption = () =>
  fireEvent.click(screen.getByRole('button', { name: /add_option/ }));

const removeOption = (index: number) =>
  fireEvent.click(
    screen
      .getAllByLabelText('studio.label')
      [index]!.closest('.space-y-3')!
      .querySelector('button')!
  );

/** Where a respondent goes who gives this answer. */
function branchOf(input: FormStudioInput, answer: string) {
  const question = input.sections[0]!.questions[0]!;
  const { targetSectionId } = getNextSectionTarget(
    input as unknown as FormDefinition,
    input.sections[0]!.id!,
    { [question.id!]: question.type === 'multiple_choice' ? [answer] : answer }
  );
  return targetSectionId === input.sections[2]!.id ? 'target' : 'next';
}
const branchFor = (answer: string) => branchOf(form.getValues(), answer);

describe('typing a label', () => {
  it.each([
    ['b', { b: 'Bố', 'b-2': 'Bà' }],
    ['opt_0123456789ab', { opt_0123456789ab: 'Bố', opt_ba9876543210: 'Bà' }],
  ])('never changes the value %s or its rule', (value, given) => {
    render(<Editor values={studioInput(given, value)} />);
    const values = options().map((option) => option.value);

    typeLabel(0, 'Bình', () => {
      expect(options().map((option) => option.value)).toEqual(values);
      expect(comparison()).toBe(value);
      expect(values.map(branchFor)).toEqual(['target', 'next']);
    });

    expect(options()[0]!.label).toBe('Bình');
  });

  it('keeps each rule with its option when two labels are swapped', () => {
    render(<Editor values={studioInput({ yes: 'Yes', no: 'No' }, 'yes')} />);

    typeLabel(0, 'No');
    typeLabel(1, 'Yes');

    expect([branchFor('yes'), branchFor('no')]).toEqual(['target', 'next']);
  });
});

describe('deleting an option', () => {
  it('leaves its rule where it is while a new option is typed', () => {
    render(<Editor values={studioInput({ b: 'Bố', m: 'Mẹ' }, 'b')} />);

    removeOption(0);
    addOption();
    const { value } = options()[1]!;
    expect(isGeneratedOptionValue(value)).toBe(true);

    typeLabel(1, 'Bình', () => {
      expect(options()[1]!.value).toBe(value);
      expect(comparison()).toBe('b');
    });
    expect([branchFor(value), branchFor('m')]).toEqual(['next', 'next']);
    expect(
      formatAnswerForQuestion(
        form.getValues(PATH) as unknown as Parameters<
          typeof formatAnswerForQuestion
        >[0],
        'b'
      ).value
    ).toBe('Removed option (b)');
  });

  it('gives an option with the same label a value of its own', () => {
    const removed = 'opt_0123456789ab';
    render(
      <Editor values={studioInput({ [removed]: 'Bố', m: 'Mẹ' }, removed)} />
    );

    removeOption(0);
    addOption();
    typeLabel(1, 'Bố');

    expect(options()[1]!.value).not.toBe(removed);
    expect(branchFor(options()[1]!.value)).toBe('next');
  });
});

describe('changing the question type', () => {
  it.each([
    ['single_choice', 'multiple_choice'],
    ['single_choice', 'dropdown'],
    ['multiple_choice', 'ranking'],
    ['ranking', 'single_choice'],
  ] as const)('keeps options and rules from %s to %s', (from, to) => {
    const given = { yes: 'Yes', opt_0123456789ab: 'No' };
    render(<Editor values={studioInput(given, 'opt_0123456789ab', from)} />);
    const before = options();

    changeType(to);

    expect(form.getValues(`${PATH}.type`)).toBe(to);
    expect(options()).toEqual(before);
    expect(comparison()).toBe('opt_0123456789ab');
    if (to !== 'ranking') {
      expect(Object.keys(given).map(branchFor)).toEqual(['next', 'target']);
    }
  });

  describe.each(SCORE_TYPES)('from %s', (from) => {
    it.each(LIST_TYPES)('replaces the scores with new options in %s', (to) => {
      const scores = { 1: '1', 2: '2', 3: '3', 4: '4', 5: '5' };
      render(<Editor values={studioInput(scores, '1', from)} />);

      changeType(to);
      const values = options().map((option) => option.value);

      expect(form.getValues(`${PATH}.type`)).toBe(to);
      expect(values).toHaveLength(to === 'ranking' ? 3 : 2);
      expect(values.every(isGeneratedOptionValue)).toBe(true);
      if (to !== 'ranking') {
        expect(values.map(branchFor)).toEqual(['next', 'next']);
      }
    });
  });

  it('gives a question that had no options new values, also when typed again', () => {
    render(<Editor values={studioInput({ yes: 'Yes', no: 'No' }, 'no')} />);

    changeType('short_text');
    changeType('single_choice');
    const values = options().map((option) => option.value);
    expect(values.every(isGeneratedOptionValue)).toBe(true);
    expect(new Set(values).size).toBe(2);

    typeLabel(0, 'Now', () => expect(comparison()).toBe('no'));
    expect(values.map(branchFor)).toEqual(['next', 'next']);

    // A rule stored as "no" reconnects with exactly that label.
    typeLabel(1, 'No');
    expect(options().map((option) => option.value)).toEqual(values);
    expect(values.map(branchFor)).toEqual(['next', 'target']);
  });
});

describe('copies of options', () => {
  const VALUE = 'opt_0123456789ab';
  const input = () => studioInput({ [VALUE]: 'Bố', b: 'Bà' }, VALUE);
  const branches = (copy: FormStudioInput) =>
    [VALUE, 'b'].map((value) => branchOf(copy, value));

  it('keep their values in a duplicated question, which has no rules', () => {
    const { sections, logicRules } = input();
    const question = sections[0]!.questions[0]!;
    const copy = duplicateQuestionInput(question);

    expect(copy.options.map(({ value }) => value)).toEqual([VALUE, 'b']);
    expect(copy.id).not.toBe(question.id);
    expect(logicRules[0]!.sourceQuestionId).toBe(question.id);
  });

  it('take the same branch in a copied form', () => {
    expect(branches(remapFormStudioIds(input()))).toEqual(['target', 'next']);
  });

  it('take the same branch in an imported file', () => {
    const file = JSON.stringify(exportFormStudioPayload(input()));
    const imported = importFormStudioPayload(file);

    if (!imported.ok) throw new Error(imported.error);
    expect(branches(imported.data)).toEqual(['target', 'next']);
  });
});

it('stays the same after a save resets the form', () => {
  render(<Editor values={studioInput({ b: 'Bố', m: 'Mẹ' }, 'b')} />);

  typeLabel(0, 'Bà');
  act(() => form.reset(form.getValues(), { keepValues: true }));
  typeLabel(0, 'Bình');

  expect(options()[0]!.value).toBe('b');
  expect([branchFor('b'), branchFor('m')]).toEqual(['target', 'next']);
});

it('keeps the values of a stored form, and answers and drafts that hold them', () => {
  const stored = createTestFormDefinition(
    studioInput({ b: 'Bố', 'b-2': 'Bà' }, 'b') as unknown as FormDefinition
  );
  render(<Editor values={toStudioInput(stored)} />);

  typeLabel(0, 'Ba');
  const edited = {
    ...stored,
    ...form.getValues(),
  } as unknown as FormDefinition;
  const question = edited.sections[0]!.questions[0]!;

  expect(formatAnswerForQuestion(question, 'b').value).toBe('Ba');
  expect(validateSubmittedAnswers(edited, { q: 'b' }).valid).toBe(true);
  expect([branchFor('b'), branchFor('b-2')]).toEqual(['target', 'next']);
});

describe('opening the logic editor', () => {
  const question = {
    type: 'single_choice' as const,
    options: [
      { value: 'no', label: 'Yes' },
      { value: 'yes', label: 'No' },
      { value: 'opt_0123456789ab', label: '**Maybe**' },
    ],
  };

  it.each([
    ['yes', 'yes'],
    ['opt_0123456789ab', 'opt_0123456789ab'],
    ['Maybe', 'opt_0123456789ab'],
    ['removed', 'removed'],
  ])('turns the rule value %s into %s', (stored, expected) => {
    expect(normalizeComparisonValue(question, stored)).toBe(expected);
  });
});
