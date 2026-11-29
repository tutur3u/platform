import { expect, it } from 'vitest';
import { exportPollCsv, exportPollJson, type RoomPoll } from './room-polls';

/**
 * Named CSV responses. A multiple-choice cell is a JSON array of labels.
 * A single-choice cell is that one label. `type` is always a row, and
 * `max_choices` is a row only for multiple choice. Commas and quotes in a
 * label survive a CSV parse, so a label is never a second column.
 */
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const COMMA = '33333333-3333-4333-8333-333333333333';
const QUOTED = '44444444-4444-4444-8444-444444444444';

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const source = text.replace(/\r\n$/u, '');
  for (let index = 0; index < source.length; index++) {
    const char = source[index] ?? '';
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index++;
          continue;
        }
        quoted = false;
        continue;
      }
      cell += char;
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === ',') {
      row.push(cell);
      cell = '';
      continue;
    }
    if (char === '\r' && source[index + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      index++;
      continue;
    }
    cell += char;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function responseCell(csv: string) {
  const rows = parseCsv(csv);
  const header = rows.findIndex((row) => row[0] === 'user_id');
  const record = rows[header + 1];
  expect(record?.slice(0, 2)).toEqual(['voter-1', 'Ada']);
  return record?.[2];
}

function stored(
  question: RoomPoll,
  response: RoomPoll['responses'][number]['response']
): RoomPoll {
  return {
    ...question,
    responses: [
      {
        userId: 'voter-1',
        displayName: 'Ada',
        submittedAt: 1,
        response,
      },
    ],
  };
}

it('exports a multiple-choice response as a JSON array cell', () => {
  const plain = stored(
    {
      id: 'poll-plain',
      status: 'active',
      question: 'Pick any',
      anonymous: false,
      resultsVisible: true,
      type: 'multiple_choice',
      maxChoices: 2,
      options: [
        { id: A, label: 'A' },
        { id: B, label: 'B' },
      ],
      responses: [],
    },
    { type: 'multiple_choice', optionIds: [A, B] }
  );
  const plainCsv = exportPollCsv(plain);
  const plainRows = parseCsv(plainCsv);
  expect(plainRows).toContainEqual(['type', 'multiple_choice']);
  expect(plainRows).toContainEqual(['max_choices', '2']);
  expect(responseCell(plainCsv)).toBe(JSON.stringify(['A', 'B']));
  // The old joined cell "A, B" splits on the comma.
  expect(plainCsv).not.toContain('A, B');
  expect(exportPollJson(plain)).toMatchObject({
    type: 'multiple_choice',
    maxChoices: 2,
    responses: [{ response: { type: 'multiple_choice', optionIds: [A, B] } }],
  });

  const labels = ['Say "hi", now', 'A, plus'] as const;
  const marked = stored(
    {
      id: 'poll-marked',
      status: 'closed',
      question: 'Which labels?',
      anonymous: false,
      resultsVisible: false,
      type: 'multiple_choice',
      maxChoices: 2,
      options: [
        { id: COMMA, label: 'A, plus' },
        { id: QUOTED, label: 'Say "hi", now' },
      ],
      responses: [],
    },
    { type: 'multiple_choice', optionIds: [QUOTED, COMMA] }
  );
  const csv = exportPollCsv(marked);
  const cell = responseCell(csv);
  expect(cell).toBe(JSON.stringify(labels));
  expect(JSON.parse(cell ?? '')).toEqual(labels);
  const rows = parseCsv(csv);
  expect(rows).toContainEqual(['type', 'multiple_choice']);
  expect(rows).toContainEqual(['max_choices', '2']);
  expect(rows).toContainEqual(['A, plus', '1']);
  expect(rows).toContainEqual(['Say "hi", now', '1']);
  const exported = exportPollJson(marked);
  if (!('options' in exported)) throw new Error('expected choice options');
  expect(exported.options).toEqual([
    { id: COMMA, label: 'A, plus' },
    { id: QUOTED, label: 'Say "hi", now' },
  ]);
});

it('exports a single-choice response as one label', () => {
  const label = 'North, "east"';
  const poll = stored(
    {
      id: 'poll-single',
      status: 'active',
      question: 'Pick one',
      anonymous: false,
      resultsVisible: true,
      type: 'single_choice',
      options: [
        { id: COMMA, label },
        { id: B, label: 'South' },
      ],
      responses: [],
    },
    { type: 'single_choice', optionId: COMMA }
  );
  const csv = exportPollCsv(poll);
  const rows = parseCsv(csv);
  expect(rows).toContainEqual(['type', 'single_choice']);
  expect(rows.some((row) => row[0] === 'max_choices')).toBe(false);
  const cell = responseCell(csv);
  expect(cell).toBe(label);
  expect(cell?.startsWith('[')).toBe(false);
  expect(rows).toContainEqual([label, '1']);
  expect(exportPollJson(poll)).toMatchObject({
    type: 'single_choice',
    options: [
      { id: COMMA, label },
      { id: B, label: 'South' },
    ],
    responses: [{ response: { type: 'single_choice', optionId: COMMA } }],
  });
  expect(exportPollJson(poll)).not.toHaveProperty('maxChoices');
});

it('keeps anonymous multiple-choice labels in tally cells', () => {
  const poll: RoomPoll = {
    id: 'poll-anonymous',
    status: 'active',
    question: 'Pick any',
    anonymous: true,
    resultsVisible: true,
    type: 'multiple_choice',
    maxChoices: 2,
    options: [
      { id: A, label: 'A' },
      { id: B, label: 'B' },
      { id: QUOTED, label: 'Say "hi", now' },
    ],
    responses: [
      {
        userId: 'voter-1',
        displayName: 'Ada',
        response: { type: 'multiple_choice', optionIds: [A, QUOTED] },
      },
    ],
  };
  const csv = exportPollCsv(poll);
  const rows = parseCsv(csv);
  expect(rows).toContainEqual(['type', 'multiple_choice']);
  expect(rows).toContainEqual(['max_choices', '2']);
  expect(rows).toContainEqual(['A', '1']);
  expect(rows).toContainEqual(['Say "hi", now', '1']);
  expect(rows).toContainEqual(['B', '0']);
  expect(rows.some((row) => row[0] === 'user_id')).toBe(false);
  expect(csv).not.toContain('A, B');
  expect(csv).not.toContain('voter-1');
  expect(exportPollJson(poll)).toMatchObject({
    type: 'multiple_choice',
    maxChoices: 2,
  });
  expect(exportPollJson(poll)).not.toHaveProperty('responses');
});
