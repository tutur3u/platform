import type { CommentBlock } from './taskCommentMarkdown';

/**
 * How many parts of a comment are drawn at first, and with each "Show more":
 * about 100 plain lines, as each is a block with one token.
 */
export const COMMENT_PARTS = 200;

/**
 * The start of a comment, with at most `limit` parts. Every block is a part,
 * and so is every token in it, because each is drawn as an element of its own.
 */
export function firstParts(
  blocks: readonly CommentBlock[],
  limit: number
): { readonly shown: readonly CommentBlock[]; readonly more: boolean } {
  const shown: CommentBlock[] = [];
  let left = limit;
  for (const block of blocks) {
    if (left <= 0) return { shown, more: true };
    left -= 1;
    if (!('tokens' in block) || block.tokens.length <= left) {
      shown.push(block);
      left -= 'tokens' in block ? block.tokens.length : 0;
      continue;
    }
    // A block without any of its tokens would be an empty line.
    if (left > 0) {
      shown.push({ ...block, tokens: block.tokens.slice(0, left) });
    }
    return { shown, more: true };
  }
  return { shown, more: false };
}
