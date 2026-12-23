import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { listCountedMarks } from './counted-marks';

const lessonId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const lesson = (n: number, starts_at: string, group_id = 'class-1') => ({
  group_id,
  id: lessonId(n),
  start_timezone: 'Asia/Ho_Chi_Minh',
  starts_at,
});
const mark = (
  lessonNumber: number | null,
  status = 'PRESENT',
  date = '2026-02-05',
  group_id = 'class-1'
) => ({
  date,
  group_id,
  session_id: lessonNumber === null ? null : lessonId(lessonNumber),
  status,
});

function database(lessons: unknown[], error: unknown = null) {
  const calls: unknown[][] = [];
  const result = Promise.resolve({
    count: lessons.length,
    data: error ? null : lessons,
    error,
  });
  const query: Record<string, unknown> = {
    // oxlint-disable-next-line unicorn/no-thenable
    then: result.then.bind(result),
  };
  for (const name of ['select', 'eq', 'in', 'gte', 'lte', 'order', 'range']) {
    query[name] = (...args: unknown[]) => {
      calls.push([name, ...args]);
      return query;
    };
  }
  const schema = vi.fn(() => ({ from: () => query }));
  return { calls, client: { schema } as never, schema };
}

const morning = lesson(1, '2026-02-05T02:00:00Z');
const evening = lesson(2, '2026-02-05T11:00:00Z');
const night = lesson(3, '2026-02-05T13:00:00Z');

it.each([
  ['one lesson marked twice', [morning], [mark(1), mark(null)], 1],
  [
    'absent on the only lesson',
    [morning],
    [mark(1, 'ABSENT'), mark(null)],
    1,
  ],
  [
    'two marked lessons and one mark without a lesson',
    [morning, evening],
    [mark(1), mark(2, 'LATE'), mark(null)],
    2,
  ],
  [
    'one marked lesson and another attended without naming it',
    [morning, evening],
    [mark(1), mark(null)],
    2,
  ],
  [
    'absent on one lesson and present at the other',
    [morning, evening],
    [mark(1, 'ABSENT'), mark(null)],
    2,
  ],
  [
    'two of three lessons without a mark',
    [morning, evening, night],
    [mark(1), mark(null)],
    2,
  ],
  // Cancelled lessons are not in the list the database returns.
  ['the other lesson was cancelled', [morning], [mark(1), mark(null)], 1],
  [
    'the next lesson starts after midnight in Vietnam',
    [morning, lesson(4, '2026-02-05T17:30:00Z')],
    [mark(1), mark(null)],
    1,
  ],
  [
    'an early lesson that is still the day before in UTC',
    [morning, lesson(5, '2026-02-04T17:30:00Z')],
    [mark(1), mark(null)],
    2,
  ],
  [
    'an open lesson in another class',
    [morning, lesson(6, '2026-02-05T11:00:00Z', 'class-2')],
    [mark(1), mark(null)],
    1,
  ],
])('%s', async (_name, lessons, marks, counted) => {
  const { client } = database(lessons);
  expect(await listCountedMarks(client, 'ws-1', marks)).toEqual(
    marks.slice(0, counted)
  );
});

it('keeps marks that stand alone without reading any lesson', async () => {
  const marks = [
    mark(null),
    mark(1, 'PRESENT', '2026-02-06'),
    mark(7, 'PRESENT', '2026-02-05', 'class-2'),
  ];
  const { client, schema } = database([]);

  expect(await listCountedMarks(client, 'ws-1', marks)).toEqual(marks);
  expect(schema).not.toHaveBeenCalled();
});

it('reads only scheduled lessons of the classes and days in question', async () => {
  const { calls, client } = database([morning]);
  await listCountedMarks(client, 'ws-1', [
    mark(1),
    mark(null),
    mark(null, 'PRESENT', '2026-02-20', 'class-2'),
  ]);

  expect(calls).toEqual(
    expect.arrayContaining([
      ['eq', 'ws_id', 'ws-1'],
      ['in', 'group_id', ['class-1']],
      ['eq', 'status', 'scheduled'],
      ['gte', 'starts_at', '2026-02-04T00:00:00Z'],
      ['lte', 'starts_at', '2026-02-07T00:00:00Z'],
    ])
  );
});

it('fails instead of guessing when the lessons cannot be read', async () => {
  const { client } = database([], new Error('down'));
  await expect(
    listCountedMarks(client, 'ws-1', [mark(1), mark(null)])
  ).rejects.toThrow();
});
