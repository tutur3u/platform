import type { ChatTurn } from '../chat/types';
import { redactStoredText } from '../secrets/redact';
import { pageSchema } from './schema';
import type { PageNote, PageRef } from './types';

/**
 * Trying a question again uses the page it was asked on, wherever that is done. Only what the page was is kept, so its
 * records are read and checked again as they are now. `after` says it when the new answer had to do without the page.
 * Other words are a new question, which only has the page that is sent with it.
 */
export function pageAgain(sent: PageRef | undefined, question: string, turn: Pick<ChatTurn, 'question' | 'activity'> | undefined): { page?: PageRef; after: (note: PageNote | undefined) => PageNote | undefined } {
  const before = turn?.question === redactStoredText(question) ? turn.activity?.page : undefined;
  if (sent || !before) return { page: sent, after: (note) => note };
  // It is read from the database, so it is checked like anything that is sent.
  const stored = pageSchema.safeParse(before.asked);
  const page: PageRef | undefined = stored.success ? stored.data : undefined;
  return {
    page,
    after: (note) => note ?? { kind: before.kind, records: [], total: 0, skipped: page ? 'off' : 'lost', ...(page ? { asked: page } : {}) },
  };
}
