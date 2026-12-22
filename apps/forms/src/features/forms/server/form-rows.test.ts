// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultFormStudioInput, type FormStudioInput } from '../schema';
import { FakeFormsDb } from '../test-support/fake-forms-db';
import { fetchFormDefinition } from './definition';
import { saveFormDefinition } from './mutations';

vi.mock('@tuturuuu/email-service', () => ({ sendWorkspaceEmail: vi.fn() }));

const image = { storagePath: '', url: '', alt: '' };
const CREATED = '2026-12-01T00:00:00+00:00';

const question = (id: string) => ({
  id,
  type: 'single_choice' as const,
  title: id,
  description: '',
  required: false,
  image,
  settings: {},
  options: ['a', 'b'].map((value) => ({
    id: `${id}-${value}`,
    label: value,
    value,
    image,
  })),
});

const rule = (id: string, source: string, target: string) => ({
  id,
  triggerType: 'question' as const,
  sourceSectionId: null,
  sourceQuestionId: source,
  operator: 'equals' as const,
  comparisonValue: 'a',
  actionType: 'go_to_section' as const,
  targetSectionId: target,
});

function input(
  sections: Record<string, string[]>,
  logicRules: ReturnType<typeof rule>[] = []
): FormStudioInput {
  return {
    ...createDefaultFormStudioInput(),
    title: 'Form',
    sections: Object.entries(sections).map(([id, questions]) => ({
      id,
      title: id,
      description: '',
      image,
      questions: questions.map(question),
    })),
    logicRules,
  };
}

let db: FakeFormsDb;

const save = (next: FormStudioInput) =>
  saveFormDefinition({
    supabase: db.client,
    wsId: 'ws',
    creatorId: 'actor',
    canManageProjects: false,
    formId: 'form',
    input: next,
  });

const ids = (table: string) =>
  db
    .rows(table)
    .map(({ id }) => id)
    .sort();

async function structure() {
  const form = await fetchFormDefinition(db.client, 'form');
  return {
    sections: form?.sections.map((section) => [
      section.id,
      section.questions.map((item) => [
        item.id,
        item.options.map(({ value }) => value).join(''),
      ]),
    ]),
    rules: form?.logicRules.map(({ id, sourceQuestionId, targetSectionId }) => [
      id,
      sourceQuestionId,
      targetSectionId,
    ]),
  };
}

const before = input({ s1: ['q1', 'q2'], s2: ['q3'] }, [
  rule('r1', 'q1', 's2'),
  rule('r2', 'q3', 's2'),
]);
// Drops s2, q2 and r2, moves q3 into a new section placed first.
const after = input({ s3: ['q3', 'q4'], s1: ['q1'] }, [rule('r1', 'q3', 's3')]);

beforeEach(async () => {
  db = new FakeFormsDb();
  db.now = CREATED;
  db.rows('forms').push({ id: 'form', ws_id: 'ws', creator_id: 'actor' });
  await save(before);
  for (const id of ['q1', 'q2', 'q3']) {
    db.rows('form_response_answers').push({ id: `a-${id}`, question_id: id });
  }
  db.now = '2026-12-02T00:00:00+00:00';
});

const links = () =>
  Object.fromEntries(
    db
      .rows('form_response_answers')
      .map((row) => [row.id, row.question_id] as const)
  );

describe('saving over an existing form', () => {
  it('reorders, moves, adds and removes blocks with their options and logic', async () => {
    await save(after);

    expect(await structure()).toEqual({
      sections: [
        [
          's3',
          [
            ['q3', 'ab'],
            ['q4', 'ab'],
          ],
        ],
        ['s1', [['q1', 'ab']]],
      ],
      rules: [['r1', 'q3', 's3']],
    });
    expect(ids('form_question_options')).toHaveLength(6);
    expect(links()).toEqual({ 'a-q1': 'q1', 'a-q2': null, 'a-q3': 'q3' });
    expect(
      db.rows('form_questions').find(({ id }) => id === 'q3')?.created_at
    ).toBe(CREATED);
  });

  it.each(
    [
      'form_sections',
      'form_questions',
      'form_question_options',
      'form_logic_rules',
    ].flatMap((table) =>
      ['upsert', 'insert', 'delete'].map((operation) => [operation, table])
    )
  )(
    'keeps every remaining question when the %s of %s fails',
    async (operation, table) => {
      db.failOn = (failedTable, failedOperation) =>
        failedTable === table && failedOperation === operation;
      // Rules are only inserted when one is new.
      const next =
        table === 'form_logic_rules' && operation === 'insert'
          ? {
              ...after,
              logicRules: [...after.logicRules, rule('r3', 'q1', 's1')],
            }
          : after;

      await expect(save(next)).rejects.toThrow('failed');

      expect(ids('form_questions')).toEqual(
        expect.arrayContaining(['q1', 'q3'])
      );
      expect(links()).toMatchObject({ 'a-q1': 'q1', 'a-q3': 'q3' });

      db.failOn = null;
      await save(after);
      expect((await structure()).sections).toHaveLength(2);
    }
  );

  it('writes nothing when the stored rows cannot be read', async () => {
    const stored = structuredClone([...db.tables]);
    db.failOn = (table, operation) =>
      table === 'form_questions' && operation === 'select';

    await expect(save(after)).rejects.toThrow('failed');
    expect([...db.tables]).toEqual(stored);
  });

  it.each([
    ['form_sections', { id: 'foreign', form_id: 'other' }],
    ['form_questions', { id: 'foreign', form_id: 'other' }],
    ['form_question_options', { id: 'foreign-a', question_id: 'other' }],
  ])('cannot take over a row of another form in %s', async (table, row) => {
    db.rows(table).push({ ...row });

    await expect(
      save(
        table === 'form_sections'
          ? input({ foreign: ['q1'] })
          : input({ s1: ['q1', 'foreign'] })
      )
    ).rejects.toThrow('duplicate key');
    expect(db.rows(table).find(({ id }) => id === row.id)).toMatchObject(row);
  });

  it('refuses to open a form whose blocks cannot be read', async () => {
    db.failOn = (table) => table === 'form_questions';

    await expect(fetchFormDefinition(db.client, 'form')).rejects.toThrow(
      'failed'
    );
  });
});
