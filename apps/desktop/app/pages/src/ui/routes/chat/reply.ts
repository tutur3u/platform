import { excerpt, QUESTION_LIMIT } from '../../components/conversation-text';

/** Reuse the old Lumen quote format, including for a draft not yet started. */
export function replyDraft(answer: string, draft: string) {
  const quote = excerpt(answer).replace(/\s+/g, ' ').trim();
  if (!quote) return draft;
  const prefix = `> ${quote}\n\n`;
  if (draft.startsWith(prefix)) return draft;
  if (prefix.length + draft.length > QUESTION_LIMIT) return undefined;
  return prefix + draft;
}
