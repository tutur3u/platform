import type { Language } from '../../page/dates.ts';
import { Failed } from '../engine/calls.ts';
import {
  type Change,
  type ChangeHost,
  createChanges,
  plain,
  type Question,
  type Step,
  type Turn,
} from '../engine/changes.ts';
import {
  type Check,
  exactly,
  list,
  maybe,
  oneOf,
  only,
  Refused,
  whole,
  words,
} from '../pages/check.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import {
  type Learned,
  learned,
  mode,
  type OfTurn,
  ofTurn,
  type Status,
  turnPath,
  id as recordId,
  uuid as id,
} from './learned.ts';

const KB = 1_024;
const revision = words(32, /^[a-f0-9]{32}$/);
/** As long as Lumen takes them. */
const filled =
  (most: number): Check<string> =>
  (given) => {
    const text = words(most)(given);
    if (!text.trim()) throw new Refused();
    return text;
  };
const texts = { title: filled(80), body: filled(1_200) };

/** Skills are kept in the same place. Nothing here reaches one of them. */
type Memory = { id: string; title: string; updatedAt: number };
type Kept = { revision: string; memories: Memory[] };
const shelf = only({
  revision,
  entries: list(only({ kind: oneOf('memory', 'skill') }), 256),
});
const memory = only({ id, title: words(20_000), updatedAt: whole() });
const kept = (given: unknown): Kept => {
  const { revision, entries } = shelf(given) as {
    revision: string;
    entries: { kind: string }[];
  };
  const { entries: all } = given as { entries: unknown[] };
  const memories = all
    .filter((_, at) => entries[at]?.kind === 'memory')
    .map(memory) as Memory[];
  return { revision, memories };
};
const KEPT: Step = {
  sends: KB,
  takes: 2_048 * KB,
  values: exactly({}),
  request: () => ({ method: 'GET', path: '/api/studio' }),
  answer: kept,
};

/** Each answers with everything that is kept then, which shows whether it was done. */
const step = (
  shape: Parameters<typeof exactly>[0],
  request: Step['request']
): Step => ({
  changes: true,
  sends: 16 * KB,
  takes: 2_048 * KB,
  values: exactly(shape),
  request,
  answer: kept,
});
const ENTRIES = '/api/studio/entries';
const ADD = step({ revision, ...texts }, (values) => ({
  method: 'POST',
  path: ENTRIES,
  body: { ...values, kind: 'memory' },
}));
const SAVE = step({ id, revision, ...texts }, ({ id, ...values }) => ({
  method: 'PUT',
  path: `${ENTRIES}/${id}`,
  body: { ...values, kind: 'memory' },
}));
const DELETE = step({ id, revision }, ({ id, revision }) => ({
  method: 'DELETE',
  path: `${ENTRIES}/${id}?revision=${revision}`,
}));
const RESTORE = step({ id }, ({ id }) => ({
  method: 'POST',
  path: `${ENTRIES}/${id}/restore`,
  body: {},
}));

/** What Lumen learns from chats: whether it does, what it found, and the answers. */
const MODE: Step = {
  sends: KB,
  takes: 64 * KB,
  values: exactly({}),
  request: () => ({ method: 'GET', path: '/api/learning/settings' }),
  answer: only({ mode }),
};
const SET_MODE: Step = {
  ...MODE,
  changes: true,
  values: exactly({ mode }),
  request: (body) => ({ method: 'PUT', path: '/api/learning/settings', body }),
};
const LEARNED: Step = {
  sends: KB,
  takes: 4_096 * KB,
  values: exactly({ turn: id }),
  request: ({ turn }) => ({ method: 'GET', path: turnPath(turn) }),
  answer: ofTurn,
};
/** Reads one message on this Mac. No model is asked. */
const LOOK: Step = {
  ...LEARNED,
  changes: true,
  values: exactly({ chat: id, turn: id }),
  request: ({ chat, turn }) => ({
    method: 'POST',
    path: `/api/learning/threads/${chat}/turns/${turn}/scan`,
    body: { apply: true },
  }),
};
const VERBS = {
  accept: ['proposed'],
  skip: ['proposed'],
  undo: ['accepted', 'auto'],
  /** Lumen has one word for both, and does the other one when it is late. */
  again: ['skipped', 'undone'],
} as const satisfies Record<string, readonly Status[]>;
type Verb = keyof typeof VERBS;
/** Where each leads. Lumen answers with the item as it was when it did nothing. */
const LEADS_TO: Record<Verb, Status> = {
  accept: 'accepted',
  skip: 'skipped',
  undo: 'undone',
  again: 'proposed',
};
const verb = oneOf('accept', 'skip', 'undo', 'again');
const said = {
  label: maybe(words(60)),
  text: maybe(filled(1_000)),
  choice: maybe(recordId),
};
const ANSWER: Step = {
  changes: true,
  sends: 8 * KB,
  takes: 1_024 * KB,
  values: exactly({ id, verb, ...said }),
  request: ({ id, verb, ...body }) => ({
    method: 'POST',
    path: `/api/learning/items/${id}/${verb === 'again' ? 'undo' : verb}`,
    body,
  }),
  answer: learned,
};

const en = {
  title: (name: string) => `Delete “${name}”?`,
  detail:
    'Chats stop using this memory. You can bring it back with Undo for up to 5 minutes, while you stay in Memory and Lumen keeps running.',
  buttons: ['Cancel', 'Delete'],
};
const vi: typeof en = {
  title: (name) => `Xóa “${name}”?`,
  detail:
    'Các cuộc trò chuyện sẽ không dùng ghi nhớ này nữa. Bạn có thể khôi phục bằng nút Hoàn tác trong tối đa 5 phút, khi bạn vẫn ở trang Ghi nhớ và Lumen vẫn đang chạy.',
  buttons: ['Hủy', 'Xóa'],
};
export function forgetQuestion(title: string, language: Language): Question {
  const { title: asks, detail, buttons } = language === 'vi' ? vi : en;
  return { message: asks(plain(title)), detail, buttons };
}

/** What is kept now, and this memory as the page or the question showed it. */
async function look({ get }: Turn, id: unknown, seen?: unknown) {
  const { revision, memories } = (await get(KEPT, {})) as Kept;
  const found = memories.find((one) => one.id === id);
  if (!found) throw new Failed('not_found');
  if (seen !== undefined && found.updatedAt !== seen)
    throw new Failed('memory_changed');
  return { revision, found };
}

/** An answer that doesn't show the change says nothing about it. */
function shows(isDone: boolean) {
  if (!isDone) throw new Failed('unknown');
}

/** Lumen holds a deleted memory this long, and only while it runs. */
const HELD_MS = 5 * 60_000;
/**
 * When Lumen lets go of what was deleted, by id. It doesn't take a time back
 * when the memory is restored, so an earlier one ends a later Undo as well.
 */
const ends = new Map<unknown, number[]>();
/** How long this one can be brought back, by all that this app deleted. */
function heldFor(id: unknown, since: number): number {
  for (const [one, times] of ends) {
    const left = times.filter((end) => end > since);
    if (left.length) ends.set(one, left);
    else ends.delete(one);
  }
  const all = [...(ends.get(id) ?? []), since + HELD_MS];
  ends.set(id, all);
  return Math.max(0, Math.min(...all) - Date.now());
}

const CHANGES = {
  add: {
    values: exactly(texts),
    async run({ get, change }, values) {
      const { revision, memories } = (await get(KEPT, {})) as Kept;
      const now = (await change(ADD, { ...values, revision })) as Kept;
      const old = new Set(memories.map((one) => one.id));
      const added = now.memories.filter((one) => !old.has(one.id));
      shows(now.revision !== revision && added.length === 1);
    },
  },
  save: {
    values: exactly({ id, seen: whole(), ...texts }),
    async run(turn, { seen, ...values }) {
      const { revision, found } = await look(turn, values.id, seen);
      const now = (await turn.change(SAVE, { ...values, revision })) as Kept;
      const saved = now.memories.find((one) => one.id === found.id);
      shows(
        now.revision !== revision &&
          saved !== undefined &&
          saved.updatedAt > found.updatedAt
      );
    },
  },
  remove: {
    values: exactly({ id, seen: whole() }),
    asks: true,
    async run(turn, { id, seen }) {
      const { found } = await look(turn, id, seen);
      await turn.confirm(forgetQuestion(found.title, turn.language));
      // The yes was for the memory as the page showed it.
      const { revision } = await look(turn, id, found.updatedAt);
      const since = Date.now();
      const now = (await turn.change(DELETE, { id, revision })) as Kept;
      shows(
        now.revision !== revision && !now.memories.some((one) => one.id === id)
      );
      turn.receipts.set(id, now.revision);
      return { undoMs: heldFor(id, since) };
    },
  },
  bringBack: {
    values: exactly({ id }),
    async run({ change, receipts }, values) {
      // Only what this page deleted itself, and only once.
      if (!receipts.has(values.id)) throw new Failed('not_found');
      const now = (await change(RESTORE, values)) as Kept;
      shows(
        now.revision !== receipts.get(values.id) &&
          now.memories.some((one) => one.id === values.id)
      );
      receipts.delete(values.id);
    },
  },
  setMode: {
    values: exactly({ mode }),
    async run({ change }, values) {
      const now = (await change(SET_MODE, values)) as { mode: string };
      shows(now.mode === values.mode);
    },
  },
  /** After each answer, by itself. While learning is off nothing is looked at. */
  look: {
    values: exactly({ chat: id, turn: id }),
    follows: true,
    async run({ get, change }, values) {
      const { mode } = (await get(MODE, {})) as { mode: string };
      // Not an empty list: something may have been kept before.
      if (mode === 'off') return null;
      const found = (await change(LOOK, values)) as OfTurn;
      shows(found.items.every((one) => one.turn === values.turn));
      return found;
    },
  },
  answer: {
    values(given) {
      const { verb: is, ...values } = exactly({
        ...{ id, turn: id, verb },
        ...said,
      })(given);
      if (is !== 'accept' && Object.keys(values).length > 2)
        throw new Refused();
      return { ...values, verb: is };
    },
    async run({ get, change }, { turn, ...values }) {
      let before: Status | undefined;
      const made = (await change(ANSWER, values, async () => {
        const { items } = (await get(LEARNED, { turn })) as OfTurn;
        const now = items.find((one) => one.id === values.id);
        if (!now) throw new Failed('not_found');
        const from: readonly Status[] = VERBS[values.verb as Verb];
        if (!from.includes(now.status)) throw new Failed('answered');
        before = now.status;
      })) as Learned;
      const isIt = made.id === values.id && made.turn === turn;
      // Lumen offers nothing again once the question was edited, and leaves it as it was.
      if (isIt && values.verb === 'again' && made.status === before)
        throw new Failed('answered');
      shows(isIt && made.status === LEADS_TO[values.verb as Verb]);
      return made;
    },
  },
} satisfies Record<string, Change>;

/** What the Memory page changes, and Chat after an answer, in their own project alone. */
export const createRememberedChanges = (host: ChangeHost): OwnTable =>
  createChanges('remembered', CHANGES, host);
