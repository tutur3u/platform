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
  oneOf,
  only,
  Refused,
  whole,
  words,
} from '../pages/check.ts';
import type { OwnTable } from '../pages/own-calls.ts';

const KB = 1_024;
const id = words(36, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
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
} satisfies Record<string, Change>;

/** What the Memory page changes: saved memories of its own project alone. */
export const createRememberedChanges = (host: ChangeHost): OwnTable =>
  createChanges('remembered', CHANGES, host);
