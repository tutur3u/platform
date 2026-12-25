import { createHash } from 'node:crypto';
import { readHomeworkItems, readHomeworkResults } from './post-homework';

type ReviewedPost = {
  title: string | null;
  content: string | null;
  notes: string | null;
  homework_content: unknown;
};
type ReviewedCheck = {
  is_completed: boolean | null;
  notes: string | null;
  homework_results: unknown;
};

/**
 * Identifies the text, homework and results an approver decides on. The page
 * gets it with the content and sends it back with the decision, so content that
 * changed in between is not approved unseen. It is built from the content
 * because a cleared and saved again result restarts its `review_revision`.
 */
export function postReviewDigest(post: ReviewedPost, check: ReviewedCheck) {
  const results = readHomeworkResults(check.homework_results);
  const content = [
    post.title || null,
    post.content || null,
    post.notes || null,
    readHomeworkItems(post.homework_content).map((item) => {
      const result = results[item.id];
      return [
        item.id,
        item.title,
        item.description,
        item.max_score,
        result ? [result.completed, result.score] : null,
      ];
    }),
    check.is_completed ?? false,
    check.notes || null,
  ];
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}
