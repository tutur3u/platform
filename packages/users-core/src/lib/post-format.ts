import {
  type MessageContent,
  messageMediaIds,
  messageText,
  parseMessageContent,
} from './message-content';
import { readHomeworkItems } from './post-homework';

/**
 * The formatted text of a class post and its homework. It is kept beside the
 * plain text, which lists, Teach and apps without formatting read and edit.
 */

export const HOMEWORK_NOTE_LIMIT = 2000;

export type HomeworkNote = { text: string; content: MessageContent | null };
export type HomeworkDetails = {
  /** What the teacher says about the homework as a whole. */
  note: HomeworkNote | null;
  /** The formatted description of an item, by its ID. */
  items: Record<string, MessageContent>;
};
type StoredPost = {
  content: string | null;
  formatted_content?: unknown;
  homework_content: unknown;
  homework_details_content?: unknown;
};

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};

/** The formatted text, unless the plain text was edited without it. */
function matching(value: unknown, text: string | null) {
  const content = parseMessageContent(value);
  return content && messageText(content) === (text ?? '').trim()
    ? content
    : null;
}

export const readPostContent = (
  post: Pick<StoredPost, 'content' | 'formatted_content'>
) => matching(post.formatted_content, post.content);

export function readHomeworkDetails(
  post: Pick<StoredPost, 'homework_content' | 'homework_details_content'>
): HomeworkDetails {
  const stored = record(post.homework_details_content);
  const { content, text } = record(stored.note);
  const formatted = record(stored.items);
  return {
    note:
      typeof text === 'string' && text !== ''
        ? { text, content: matching(content, text) }
        : null,
    items: Object.fromEntries(
      readHomeworkItems(post.homework_content).flatMap((item) => {
        const found = matching(formatted[item.id], item.description);
        return found ? [[item.id, found]] : [];
      })
    ),
  };
}

/** Every file the given texts show. */
export const postMediaIds = (texts: (MessageContent | null | undefined)[]) => [
  ...new Set(texts.flatMap((text) => (text ? messageMediaIds(text) : []))),
];
