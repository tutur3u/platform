import type { ChatTurn } from '../chat/types';
import { LumenError } from '../errors';
import { redactStoredText } from '../secrets/redact';
import { pageSchema } from './schema';
import type { PageNote, PageRef } from './types';

interface Sent { page?: PageRef; /** `false` says that the words are asked without what was tagged for them before. */ tagged?: boolean }

/**
 * Trying a question again uses the page it was asked on, wherever that is done. Only what the page was is kept, so its
 * records are read and checked again as they are now. `after` says it when the new answer had to do without the page.
 * What the person tagged is no page behind the question: without it the question is not asked again at all.
 * Other words are a new question, which only has the page that is sent with it.
 */
export function pageAgain(sent: Sent, question: string, turn: Pick<ChatTurn, 'question' | 'activity'> | undefined): Sent & { after: (note: PageNote | undefined) => PageNote | undefined } {
  const before = turn?.question === redactStoredText(question) ? turn.activity?.page : undefined;
  const mark = (tagged: boolean | undefined) => (note: PageNote | undefined) => note && tagged ? { ...note, tagged: true as const } : note;
  if (sent.page || !before || (before.tagged && sent.tagged === false)) return { ...sent, after: mark(sent.tagged) };
  // It is read from the database, so it is checked like anything that is sent.
  const stored = pageSchema.safeParse(before.asked);
  const page: PageRef | undefined = stored.success ? stored.data : undefined;
  if (before.tagged) {
    if (!page) throw new LumenError('chat_tag_gone', 409);
    return { page, tagged: true, after: mark(true) };
  }
  return {
    page,
    after: (note) => note ?? { kind: before.kind, records: [], total: 0, skipped: page ? 'off' : 'lost', ...(page ? { asked: page } : {}) },
  };
}
