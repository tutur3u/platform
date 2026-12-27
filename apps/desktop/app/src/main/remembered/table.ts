import { createReads, type Read, type ReadHost } from '../engine/reads.ts';
import {
  exactly,
  list,
  named,
  oneOf,
  only,
  orNull,
  whole,
  words,
  yesNo,
} from '../pages/check.ts';
import type { OwnTable } from '../pages/own-calls.ts';

/**
 * "Remembered", because memory means the computer's memory elsewhere in the app.
 * It is what Lumen keeps for the person: saved notes, what waits for a yes, and
 * whether chats use and add to them.
 */
const KB = 1_024;
const ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
const id = words(80, ID);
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

const waiting = only({
  id,
  kind: oneOf('link', 'fact', 'concept', 'clarify'),
  stale: yesNo,
  threadTitle: text,
  question: text,
});
const titles = named(ID, orNull(only({ title: text })), 1_000);
const parts = {
  link: only({ sourceId: id, targetId: id }),
  fact: only({ text }),
  concept: only({ title: text }),
  clarify: only({ mention: text }),
};

/** One question to the person, flat: the page needs neither ids of records nor the sentence it came from. */
function asked(given: unknown) {
  const { kind, threadTitle, question, ...item } = waiting(given);
  const about = { ...item, kind, chat: threadTitle || question };
  const { payload, records } = given as { payload: unknown; records: unknown };
  const part = parts[kind as keyof typeof parts](payload);
  if (kind !== 'link')
    return { ...about, text: part.text ?? part.title ?? part.mention };
  const known = new Map(Object.entries(titles(records)));
  const title = (id: unknown) => known.get(id as string)?.title ?? null;
  return { ...about, from: title(part.sourceId), to: title(part.targetId) };
}

/**
 * Everything that the Memory page may ask. It only reads. A new name needs a
 * security review. Of the state of Lumen's own work only `recall` comes back:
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
  learning: read(
    '/api/learning/settings',
    64 * KB,
    only({ mode: oneOf('off', 'review', 'auto') })
  ),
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
