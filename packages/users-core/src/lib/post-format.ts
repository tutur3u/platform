import {
  type MessageContent,
  messageMediaIds,
  messageText,
  parseMessageContent,
} from './message-content';
import { DeadlineSchema, type HandIn, HandInSchema } from './homework-hand-in';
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
  /** What families hand in for an item, by its ID. Left out when nothing. */
  hand_in?: Record<string, HandIn>;
  /** When families should hand in by, if the teacher set it. */
  deadline?: string;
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
  const asked = record(stored.hand_in);
  const items = readHomeworkItems(post.homework_content);
  const handIns = items.flatMap((item) => {
    const found = HandInSchema.safeParse(asked[item.id]).data;
    return found ? [[item.id, found] as const] : [];
  });
  const deadline = DeadlineSchema.safeParse(stored.deadline).data;
  return {
    note:
      typeof text === 'string' && text !== ''
        ? { text, content: matching(content, text) }
        : null,
    items: Object.fromEntries(
      items.flatMap((item) => {
        const found = matching(formatted[item.id], item.description);
        return found ? [[item.id, found]] : [];
      })
    ),
    ...(handIns.length > 0 && { hand_in: Object.fromEntries(handIns) }),
    ...(deadline && { deadline }),
  };
}

/** Every file the given texts show. */
export const postMediaIds = (texts: (MessageContent | null | undefined)[]) => [
  ...new Set(texts.flatMap((text) => (text ? messageMediaIds(text) : []))),
];
