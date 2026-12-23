// @vitest-environment node
import { XLSX } from '@tuturuuu/ui/xlsx';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultFormStudioInput } from '@/features/forms/schema';
import {
  fetchFormDefinition,
  listFormResponses,
  saveFormDefinition,
} from '@/features/forms/server';
import { FakeFormsDb } from '@/features/forms/test-support/fake-forms-db';

const mocks = vi.hoisted(() => ({ context: vi.fn() }));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
vi.mock('@tuturuuu/email-service', () => ({ sendWorkspaceEmail: vi.fn() }));
vi.mock('@/features/forms/route-utils', () => ({
  getWorkspaceRouteContext: mocks.context,
  parseFormIdParam: (value: string) => value,
}));

import { GET } from './route';

/** Before and after saves stopped replacing every question row. */
const BEFORE = Date.parse('2026-12-01T00:00:00Z');
const AFTER = Date.parse('2027-01-01T00:00:00Z');
const UNMATCHED = 'Name (deleted or unmatched question, not aligned)';

let db: FakeFormsDb;
let clock: number;

/** Every save and submission happens a minute after the one before it. */
function tick() {
  clock += 60_000;
  db.now = new Date(clock).toISOString();
}

/** Saves the form as the studio does, with the questions given as ID → title. */
async function save(questions: Record<string, string>) {
  tick();
  const input = createDefaultFormStudioInput();
  input.sections = [
    {
      id: 'section',
      title: '',
      description: '',
      image: { storagePath: '', url: '', alt: '' },
      questions: Object.entries(questions).map(([id, title]) => ({
        id,
        type: 'short_text' as const,
        title,
        description: '',
        required: false,
        image: { storagePath: '', url: '', alt: '' },
        settings: {},
        options: [],
      })),
    },
  ];
  await saveFormDefinition({
    supabase: db.client,
    wsId: 'ws',
    creatorId: 'actor',
    canManageProjects: false,
    formId: 'form',
    input,
  });
}

function respond(id: string, answers: Record<string, string>) {
  tick();
  db.rows('form_responses').push({
    id,
    form_id: 'form',
    created_at: db.now,
    submitted_at: db.now,
    respondent_email: id,
    respondent_user_id: null,
  });
  for (const [questionId, answer_text] of Object.entries(answers)) {
    const question = db
      .rows('form_questions')
      .find((row) => row.id === questionId);
    db.rows('form_response_answers').push({
      id: `${id}:${questionId}`,
      response_id: id,
      question_id: questionId,
      question_title: question?.title,
      question_type: 'short_text',
      answer_text,
      answer_json: null,
      created_at: db.now,
    });
  }
}

/** Makes `q1` a choice question with the options given as value → label. */
function setOptions(options: Record<string, string>) {
  for (const row of db.rows('form_questions')) row.type = 'single_choice';
  for (const row of db.rows('form_response_answers')) {
    row.question_type = 'single_choice';
  }
  db.tables.set(
    'form_question_options',
    Object.entries(options).map(([value, label], position) => ({
      id: value,
      question_id: 'q1',
      value,
      label,
      position,
      image: {},
    }))
  );
}

/** What replacing every question row on save did to stored answers. */
function unlinkAll() {
  tick();
  for (const row of db.rows('form_response_answers')) row.question_id = null;
  for (const row of db.rows('form_questions')) row.created_at = db.now;
  clock = AFTER;
}

function get(format: string, query = '', headers = {}) {
  return GET(
    new NextRequest(
      `https://forms.test/export?format=${format}&q=${encodeURIComponent(query)}`,
      {
        headers,
      }
    ),
    { params: Promise.resolve({ wsId: 'ws', formId: 'form' }) }
  );
}

/** CSV as one object per respondent, header → answer, without empty cells. */
async function exported(query = '', headers = {}) {
  const response = await get('csv', query, headers);
  expect(response.status).toBe(200);
  const [header = [], ...rows] = (await response.text())
    .replace(/^\uFEFF/, '')
    .trim()
    .split('\n')
    .map((line) => line.slice(1, -1).split('","'));

  return {
    columns: header.slice(2),
    byResponder: Object.fromEntries(
      rows.map((cells) => [
        cells[1],
        Object.fromEntries(
          header
            .map((label, index) => [label, cells[index]] as const)
            .slice(2)
            .filter(([, value]) => value)
        ),
      ])
    ),
  };
}

beforeEach(async () => {
  db = new FakeFormsDb();
  clock = AFTER;
  db.rows('forms').push({
    id: 'form',
    ws_id: 'ws',
    creator_id: 'actor',
    settings: {},
  });
  mocks.context.mockResolvedValue({
    adminClient: db.client,
    user: { id: 'user' },
    wsId: 'ws',
    isMember: true,
    canManageForms: false,
    canViewAnalytics: true,
  });
});

describe('export after the form is saved again', () => {
  it('keeps repeated titles aligned with their own answers', async () => {
    const questions = { q1: 'Name', q2: 'Name', q3: 'Responder' };
    await save(questions);
    respond('ada', { q1: 'Ada', q2: 'Lovelace', q3: 'Me' });
    respond('grace', { q2: 'Hopper' });
    await save(questions);
    await save(questions);

    expect(await exported()).toEqual({
      columns: ['Name', 'Name (2)', 'Responder (2)'],
      byResponder: {
        ada: { Name: 'Ada', 'Name (2)': 'Lovelace', 'Responder (2)': 'Me' },
        grace: { 'Name (2)': 'Hopper' },
      },
    });
  });

  it('never moves answers of a deleted question to one with the same title', async () => {
    await save({ q1: 'Name', q2: 'Name' });
    respond('ada', { q1: 'Ada' });
    respond('grace', { q2: 'Hopper' });
    await save({ q2: 'Name' });

    expect((await exported()).byResponder).toEqual({
      ada: { [UNMATCHED]: 'Ada' },
      grace: { Name: 'Hopper' },
    });
  });

  it.each([
    ['the only answers', {}],
    ['next to answers that stay linked', { other: 'Class' }],
  ])(
    'keeps answers of a deleted question out of a newer one with its title: %s',
    async (_name, others) => {
      await save({ parent: 'Name', ...others });
      respond('ada', {
        parent: 'Ada',
        ...Object.fromEntries(Object.keys(others).map((id) => [id, '5A'])),
      });
      await save({ parent: 'Name', student: 'Name', ...others });
      await save({ student: 'Name', ...others });

      const beforeNewAnswers = await exported();
      expect(beforeNewAnswers.byResponder.ada).toMatchObject({
        [UNMATCHED]: 'Ada',
      });
      expect(beforeNewAnswers.byResponder.ada).not.toHaveProperty('Name');

      respond('grace', { student: 'Grace' });
      const { byResponder } = await exported();
      expect(byResponder.ada).toEqual(beforeNewAnswers.byResponder.ada);
      expect(byResponder.grace).toEqual({ Name: 'Grace' });

      const form = await fetchFormDefinition(db.client, 'form');
      const { questionAnalytics } = await listFormResponses(db.client, form!);
      expect(
        questionAnalytics.find(({ questionId }) => questionId === 'student')
          ?.textResponses
      ).toEqual([{ value: 'Grace', count: 1, percentage: 100 }]);
    }
  );

  it('follows a renamed question, not another that takes its old title', async () => {
    await save({ q1: 'Name' });
    respond('ada', { q1: 'Ada' });
    await save({ q1: 'Full name', q2: 'Name' });
    respond('grace', { q1: 'Grace', q2: 'G' });

    expect(await exported()).toEqual({
      columns: ['Full name', 'Name'],
      byResponder: {
        ada: { 'Full name': 'Ada' },
        grace: { 'Full name': 'Grace', Name: 'G' },
      },
    });
  });

  it('writes the same table to Excel', async () => {
    await save({ q1: 'Name', q2: 'Name' });
    respond('ada', { q1: 'Ada', q2: 'Lovelace' });
    await save({ q1: 'Name', q2: 'Name' });

    const response = await get('xlsx');
    const workbook = XLSX.read(await response.arrayBuffer(), { type: 'array' });
    expect(
      XLSX.utils.sheet_to_json(workbook.Sheets.Responses!, { header: 1 })
    ).toEqual([
      ['Submitted at', 'Responder', 'Name', 'Name (2)'],
      [expect.any(String), 'ada', 'Ada', 'Lovelace'],
    ]);
  });
});

describe('answers that chose an option', () => {
  const RANDOM = 'opt_0123456789ab';

  beforeEach(async () => {
    await save({ q1: 'Người thân' });
    respond('ada', { q1: 'b' });
    respond('grace', { q1: RANDOM });
    setOptions({ b: 'Bố', [RANDOM]: 'Bà' });
  });

  it('show its label, and "Removed option" once it is gone', async () => {
    expect((await exported()).byResponder).toEqual({
      ada: { 'Người thân': 'Bố' },
      grace: { 'Người thân': 'Bà' },
    });

    setOptions({ m: 'Mẹ' });
    expect((await exported()).byResponder).toEqual({
      ada: { 'Người thân': 'Removed option (b)' },
      grace: { 'Người thân': 'Removed option (012345)' },
    });
    const vietnamese = await exported('', { cookie: 'a=1; NEXT_LOCALE=vi' });
    expect(vietnamese.byResponder.grace).toEqual({
      'Người thân': 'Lựa chọn đã xoá (012345)',
    });
  });

  it('are described the same in the table and the statistics', async () => {
    setOptions({ b: 'Bố' });
    const form = await fetchFormDefinition(db.client, 'form');
    const { records, questionAnalytics } = await listFormResponses(
      db.client,
      form!
    );
    const removed = 'Removed option (012345)';

    expect(
      records.find(({ respondentEmail }) => respondentEmail === 'grace')
        ?.answers.q1
    ).toMatchObject({ value: removed, unresolvedValues: [removed] });
    expect(questionAnalytics[0]).toMatchObject({
      totalAnswers: 2,
      choices: [{ label: 'Bố', value: 'b', count: 1, percentage: 50 }],
      unmatchedAnswers: [{ value: removed, count: 1, percentage: 50 }],
    });
  });

  it('are found by the label people see, not by the stored value', async () => {
    const found = async (query: string) =>
      Object.keys((await exported(query)).byResponder);

    expect(await found('bà')).toEqual(['grace']);
    expect(await found('ada')).toEqual(['ada']);
    expect(await found('người')).toHaveLength(2);
    expect(await found('0123')).toEqual([]);
  });
});

describe('export of answers that already lost their question', () => {
  beforeEach(() => {
    clock = BEFORE;
  });

  it('matches a title only one question has ever had', async () => {
    await save({ q1: 'City' });
    respond('ada', { q1: 'London' });
    unlinkAll();

    expect(await exported()).toEqual({
      columns: ['City'],
      byResponder: { ada: { City: 'London' } },
    });
  });

  it('keeps a repeated title out of the current column', async () => {
    await save({ q1: 'Name', q2: 'Name' });
    respond('ada', { q1: 'Ada', q2: 'Lovelace' });
    respond('grace', { q1: 'Grace' });
    unlinkAll();
    await save({ q2: 'Name' });

    expect(await exported()).toEqual({
      columns: ['Name', UNMATCHED, `${UNMATCHED} (2)`],
      byResponder: {
        ada: { [UNMATCHED]: 'Ada', [`${UNMATCHED} (2)`]: 'Lovelace' },
        grace: { [UNMATCHED]: 'Grace' },
      },
    });
  });

  it('decides from every answer of the form when a search hides the evidence', async () => {
    await save({ q1: 'Name', q2: 'Name' });
    respond('ada', { q1: 'Ada', q2: 'Lovelace' });
    respond('grace', { q1: 'Grace' });
    unlinkAll();
    await save({ q2: 'Name' });

    expect((await exported('Grace')).byResponder).toEqual({
      grace: { [UNMATCHED]: 'Grace' },
    });
  });
});

describe('export above the API row limit', () => {
  it.each([1000, 300])('exports every cell at %i rows', async (maxRows) => {
    const ids = Array.from({ length: 12 }, (_, index) => `q${index}`);
    await save(Object.fromEntries(ids.map((id) => [id, `Question ${id}`])));
    for (let index = 0; index < 1005; index += 1) {
      respond(
        `r${index}`,
        Object.fromEntries(ids.map((id) => [id, `${index}-${id}`]))
      );
    }
    db.maxRows = maxRows;

    const { byResponder } = await exported();

    expect(Object.keys(byResponder)).toHaveLength(1005);
    for (let index = 0; index < 1005; index += 1) {
      expect(byResponder[`r${index}`]).toEqual(
        Object.fromEntries(
          ids.map((id) => [`Question ${id}`, `${index}-${id}`])
        )
      );
    }
  });

  it('fails instead of exporting a partial table when a read fails', async () => {
    await save({ q1: 'Name' });
    respond('ada', { q1: 'Ada' });
    db.failOn = (table) => table === 'form_response_answers';

    expect((await get('csv')).status).toBe(500);
  });
});

describe('export permissions', () => {
  it.each([
    ['a non-member', { isMember: false }],
    ['a member without a forms permission', { canViewAnalytics: false }],
  ])('refuses %s with 403', async (_name, denied) => {
    mocks.context.mockResolvedValue({
      ...(await mocks.context()),
      ...denied,
    });

    expect((await get('csv')).status).toBe(403);
  });
});
