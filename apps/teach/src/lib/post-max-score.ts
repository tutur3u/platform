import {
  HOMEWORK_SCORE_LIMIT,
  HOMEWORK_TITLE_LIMIT,
  type HomeworkItem,
} from '@tuturuuu/users-core/lib/post-homework';
import { MAX_LONG_TEXT_LENGTH } from '@tuturuuu/utils/constants';
import { z } from 'zod';

const POST_TITLE_LIMIT = 128;

export const PostPayloadSchema = z.strictObject({
  content: z.string().max(MAX_LONG_TEXT_LENGTH).nullable().optional(),
  max_score: z
    .number()
    .positive()
    .max(HOMEWORK_SCORE_LIMIT)
    .nullable()
    .optional(),
  title: z.string().trim().min(1).max(POST_TITLE_LIMIT).optional(),
});

/**
 * The post's homework once its single mark is out of `maxScore`: the mark is
 * one homework item, which Contacts and the approval page show too. `null`
 * means the post has several items, whose marks are set one by one in Contacts.
 */
export function withMaxScore(
  items: HomeworkItem[],
  title: string,
  maxScore: number | null
): HomeworkItem[] | null {
  if (items.length > 1) return null;
  const [item] = items;
  if (item) return [{ ...item, max_score: maxScore }];
  return maxScore === null
    ? []
    : [
        {
          description: null,
          id: crypto.randomUUID(),
          max_score: maxScore,
          title: title.slice(0, HOMEWORK_TITLE_LIMIT),
        },
      ];
}
