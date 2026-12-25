import { describe, expect, it, vi } from 'vitest';
import { resolveHomeworkChecks, upsertPostChecks } from './post-check-write';
import {
  HomeworkItemsSchema,
  HomeworkResultsSchema,
  readHomeworkItems,
} from './post-homework';

const marked = '11111111-1111-4111-8111-111111111111';
const ticked = '22222222-2222-4222-8222-222222222222';
const removed = '33333333-3333-4333-8333-333333333333';
const items = [
  { id: marked, title: 'Workbook', description: null, max_score: 10 },
  { id: ticked, title: 'Read aloud', description: null, max_score: null },
];

function client(homework: unknown = items) {
  const upsert = vi.fn(async (_rows: unknown, _options: unknown) => ({
    error: null,
  }));
  const single = vi.fn(async () => ({
    data: { homework_content: homework },
    error: null,
  }));
  const from = () => ({ select: () => ({ eq: () => ({ single }) }), upsert });
  return { db: { schema: () => ({ from }) } as never, single, upsert };
}

const check = (homework_results?: Record<string, unknown>) => ({
  post_id: 'post',
  user_id: 'student',
  is_completed: true,
  ...(homework_results ? { homework_results: homework_results as never } : {}),
});

describe('homework items and results', () => {
  it('refuses repeated ids, blank titles and too many items', () => {
    expect(HomeworkItemsSchema.safeParse(items).success).toBe(true);
    for (const bad of [
      [items[0], items[0]],
      [{ ...items[0], title: ' ' }],
      [{ ...items[0], max_score: 0 }],
      [{ ...items[0], note: 'x' }],
    ]) {
      expect(HomeworkItemsSchema.safeParse(bad).success).toBe(false);
    }
    expect(
      HomeworkResultsSchema.safeParse({
        nope: { completed: true, score: null },
      }).success
    ).toBe(false);
    expect(readHomeworkItems('broken')).toEqual([]);
  });

  it('derives the single tick from the items and drops unknown ones', async () => {
    const done = { completed: true, score: null };
    const { checks } = await resolveHomeworkChecks(client().db, 'post', [
      check({ [marked]: { completed: true, score: 8 }, [removed]: done }),
      check({ [marked]: done, [ticked]: done }),
    ]);
    expect(checks).toMatchObject([
      {
        is_completed: false,
        homework_results: { [marked]: { completed: true, score: 8 } },
      },
      { is_completed: true },
    ]);
    expect(checks?.[0]?.homework_results).not.toHaveProperty(removed);
  });

  it.each([
    [marked, 11],
    [ticked, 1],
  ])('refuses a mark that does not fit item %s', async (id, score) => {
    const result = await resolveHomeworkChecks(client().db, 'post', [
      check({ [id]: { completed: true, score } }),
    ]);
    expect(result).toEqual({ checks: null, error: null });
  });

  it('leaves checks without results alone', async () => {
    const { db, single, upsert } = client();
    const plain = [check()];
    expect((await resolveHomeworkChecks(db, 'post', plain)).checks).toBe(plain);
    expect(single).not.toHaveBeenCalled();
    await upsertPostChecks(db, plain);
    expect(upsert.mock.calls[0]?.[0]).toEqual([
      { post_id: 'post', user_id: 'student', is_completed: true },
    ]);
  });
});
