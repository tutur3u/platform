import { createReads, type Read, type ReadHost } from '../engine/reads.ts';
import {
  exactly,
  list,
  oneOf,
  only,
  orNull,
  whole,
  words,
  yesNo,
} from '../pages/check.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { id, learned, mode, ofTurn, turnPath, uuid } from './learned.ts';

/**
 * "Remembered", because memory means the computer's memory elsewhere in the app.
 * It is what Lumen keeps for the person: saved notes, what waits for a yes, and
 * whether chats use and add to them.
 */
const KB = 1_024;
const text = words(20_000);
const when = whole();

const read = (
  path: string,
  takes: number,
  answer: Read['row']['answer']
): Read => ({
  opens: true,
  row: {
    sends: KB,
    takes,
    values: exactly({}),
    request: () => ({ method: 'GET', path }),
    answer,
  },
});

const kept = only({
  entries: list(only({ kind: oneOf('memory', 'skill') }), 256),
});
const entry = only({
  id,
  title: text,
  body: text,
  origin: oneOf('user', 'mcp', 'unknown'),
  editedBy: orNull(oneOf('user', 'mcp')),
  createdAt: when,
  updatedAt: when,
});

const asking = only({ threadTitle: text, question: text });

/** One question to the person, with the name of its chat. */
function asked(given: unknown) {
  const { threadTitle, question } = asking(given);
  return { ...learned(given), chat: threadTitle || question };
}

/**
 * Everything that the Memory page may read, and Chat of its own answers. What
 * changes something is in `changes.ts`. A new name needs a security review. Of the state of Lumen's own work only `recall` comes back:
 * the rest of that answer names models, costs and files.
 */
const READS = {
  saved: read('/api/studio', 2_048 * KB, (given) => {
    // Skills are kept in the same place. They belong to another page.
    const { entries } = kept(given) as { entries: { kind: string }[] };
    const { entries: all } = given as { entries: unknown[] };
    return all.filter((_, at) => entries[at]?.kind === 'memory').map(entry);
  }),
  waiting: read('/api/learning/review', 4_096 * KB, (given) =>
    list(asked, 200)(only({ items: (items) => items })(given).items)
  ),
  learning: read('/api/learning/settings', 64 * KB, only({ mode })),
  /** What one message offered. It looks for nothing new. */
  learned: {
    row: {
      sends: KB,
      takes: 4_096 * KB,
      values: exactly({ turn: uuid }),
      request: ({ turn }) => ({ method: 'GET', path: turnPath(turn) }),
      answer: ofTurn,
    },
  },
  use: read('/api/mind/status', 1_024 * KB, (given) =>
    only({ recall: yesNo })(only({ settings: (all) => all })(given).settings)
  ),
} as const satisfies Record<string, Read>;

export const createRememberedTable = (host: ReadHost): OwnTable =>
  createReads('remembered', READS, host);

/** Settings receives only the current learning mode and recall flag. */
export const memoryPreferences = (host: ReadHost): OwnTable =>
  createReads(
    'memoryPreferences',
    { learning: READS.learning, use: READS.use },
    host
  );
