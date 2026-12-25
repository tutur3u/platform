import { z } from 'zod';

export const HOMEWORK_ITEM_LIMIT = 20;
export const HOMEWORK_TITLE_LIMIT = 200;
export const HOMEWORK_DESCRIPTION_LIMIT = 1000;
export const HOMEWORK_SCORE_LIMIT = 1000;

const score = z.number().min(0).max(HOMEWORK_SCORE_LIMIT);

/** One thing to do for a lesson. A null `max_score` means it is not marked. */
export const HomeworkItemSchema = z.strictObject({
  id: z.guid(),
  title: z.string().trim().min(1).max(HOMEWORK_TITLE_LIMIT),
  description: z
    .string()
    .trim()
    .max(HOMEWORK_DESCRIPTION_LIMIT)
    .transform((value) => value || null)
    .nullable(),
  max_score: score.positive().nullable(),
});
export const HomeworkItemsSchema = z
  .array(HomeworkItemSchema)
  .max(HOMEWORK_ITEM_LIMIT)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length
  );

/** One student's results by item id. */
export const HomeworkResultsSchema = z
  .record(
    z.guid(),
    z.strictObject({ completed: z.boolean(), score: score.nullable() })
  )
  .refine((results) => Object.keys(results).length <= HOMEWORK_ITEM_LIMIT);

export type HomeworkItem = z.infer<typeof HomeworkItemSchema>;
export type HomeworkResults = z.infer<typeof HomeworkResultsSchema>;

/** Stored items, or none when the stored value cannot be read. */
export function readHomeworkItems(value: unknown): HomeworkItem[] {
  return HomeworkItemsSchema.safeParse(value).data ?? [];
}

export function readHomeworkResults(value: unknown): HomeworkResults {
  return HomeworkResultsSchema.safeParse(value).data ?? {};
}

/** The post's single tick, which its email and counts use: every item done. */
export function isHomeworkCompleted(
  items: HomeworkItem[],
  results: HomeworkResults
) {
  return items.every((item) => results[item.id]?.completed === true);
}

/**
 * Results limited to the post's own items, or null when a score is given for
 * an item without marks or is above its maximum.
 */
export function matchHomeworkResults(
  items: HomeworkItem[],
  results: HomeworkResults
): HomeworkResults | null {
  const matched: HomeworkResults = {};
  for (const item of items) {
    const result = results[item.id];
    if (!result) continue;
    if (
      result.score !== null &&
      (item.max_score === null || result.score > item.max_score)
    ) {
      return null;
    }
    matched[item.id] = result;
  }
  return matched;
}
