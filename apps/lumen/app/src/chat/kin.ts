import type { Store } from '../db/store';

type Db = Store['db'];

/**
 * What a copied message shares with the message it came from and with every other copy of that one. Kept in its activity,
 * as ids only. Tried again, a message keeps it, as its question stays the same.
 */
export interface Kin {
  /** The very first of these messages. It may be gone. */
  root: string;
  /** Records that a card or a learned item about one of these messages named, and that nothing else leads to since it went. */
  made?: string[];
}

export function kinOf(stored: string | null): Kin | undefined {
  try {
    const kin = (JSON.parse(stored ?? 'null') as { kin?: Kin } | null)?.kin;
    return typeof kin?.root === 'string' ? { root: kin.root, ...(Array.isArray(kin.made) && { made: kin.made.filter((id) => typeof id === 'string') }) } : undefined;
  } catch { return undefined; /* A damaged note. */ }
}

/** All messages that have copies or are one, by id. Most chats have none, so little is parsed. */
export function allKin(db: Db): Map<string, Kin> {
  const rows = db.query(`SELECT id, activity FROM chat_turns WHERE instr(activity, '"kin"') > 0`).all() as { id: string; activity: string }[];
  return new Map(rows.flatMap(({ id, activity }) => { const kin = kinOf(activity); return kin ? [[id, kin] as const] : []; }));
}

/**
 * Messages whose answer was kept with "Save as source", and the records made from that. The source names its message, and
 * stays when the chat goes. The record can have another title, so nothing else leads from it to the chat.
 */
export function savedFrom(db: Db): { turn: string; record: string }[] {
  const rows = db.query(`WITH saved AS (SELECT id, origin FROM raw_inputs WHERE kind = 'chat' AND origin LIKE 'chat:%')
    SELECT origin, v.record_id AS record FROM saved JOIN record_versions v ON v.raw_id = saved.id
    UNION SELECT origin, r.record_id FROM saved JOIN raw_reviews r ON r.raw_id = saved.id WHERE r.record_id IS NOT NULL
    UNION SELECT origin, f.record_id FROM saved JOIN fact_sources s ON s.ref = saved.id AND s.kind = 'import' JOIN facts f ON f.id = s.fact_id`).all() as { origin: string; record: string }[];
  return rows.map(({ origin, record }) => ({ turn: origin.slice(origin.lastIndexOf(':') + 1), record }));
}

/** The records that cards and learned items about a message name now, in any place and way of writing. */
export function madeFrom(db: Db, turn: string): string[] {
  const rows = db.query(`SELECT payload || ' ' || coalesce(result, '') AS text FROM learning_items WHERE turn_id = ?1
    UNION ALL SELECT state FROM chat_plans WHERE turn_id = ?1`).all(turn) as { text: string }[];
  const words = new Set(rows.flatMap(({ text }) => text.match(/[A-Za-z0-9][A-Za-z0-9-]*/g) ?? []));
  return words.size ? (db.query('SELECT id FROM records WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify([...words])) as { id: string }[]).map(({ id }) => id) : [];
}

export const joined = (...lists: (readonly string[] | undefined)[]) => [...new Set(lists.flatMap((list) => list ?? []))];

/** The stored activity with `kin` in it. Without one before, it is no activity for anybody who reads it. */
export const withKin = (activity: object | null | undefined, kin: Kin | undefined) => kin
  ? JSON.stringify({ mode: 'standard', steps: [], ...activity, kin: { root: kin.root, ...(kin.made?.length && { made: kin.made }) } })
  : activity ? JSON.stringify(activity) : null;

function save(db: Db, turn: string, kin: Kin) {
  const row = db.query('SELECT activity FROM chat_turns WHERE id = ? AND receipt_for IS NULL').get(turn) as { activity: string | null } | null;
  if (!row) return;
  let activity: object | null;
  // Nothing in a damaged note can be read, so no model gets that message.
  try { activity = JSON.parse(row.activity ?? 'null') as object | null; } catch { activity = { unread: true }; }
  db.query('UPDATE chat_turns SET activity = ? WHERE id = ?').run(withKin(activity, kin), turn);
}

/** The records that can be found from a message or any copy of it. An item can still stand under the first one after its words are gone. */
function knownTo(db: Db, root: string, all: ReadonlyMap<string, Kin>, saved: ReturnType<typeof savedFrom>) {
  const copies = [...all].filter(([, kin]) => kin.root === root);
  const own = new Set([root, ...copies.map(([id]) => id)]);
  return joined(madeFrom(db, root), saved.filter(({ turn }) => own.has(turn)).map(({ record }) => record), ...copies.flatMap(([id, { made }]) => [made, id === root ? [] : madeFrom(db, id)]));
}

/**
 * Call it before messages are deleted or replaced, and what it returns afterwards, both in the transaction that does it.
 * Their cards and learned items go with them, and a source saved from a copy no longer leads to the others. Those are how
 * deleting a record for good finds words that do not name it.
 * An id is written only if no message that stays leads to that record any more, and then to one of them: a copy, or else the
 * first message. That is enough, as one of them leads to all. `gone` are records that are deleted for good in the same step.
 */
export function passOn(db: Db, turns: readonly string[], gone: readonly string[] = []): () => void {
  const all = allKin(db);
  if (!all.size) return () => {};
  const shared = new Set([...all.values()].map(({ root }) => root));
  const roots = new Set(turns.map((turn) => all.get(turn)?.root ?? turn).filter((root) => shared.has(root)));
  if (!roots.size) return () => {};
  const saved = savedFrom(db);
  const before = [...roots].map((root) => ({ root, known: knownTo(db, root, all, saved).filter((id) => !gone.includes(id)) })).filter(({ known }) => known.length);
  return () => {
    if (!before.length) return;
    const now = allKin(db);
    for (const { root, known } of before) {
      const left = new Set(knownTo(db, root, now, saved));
      const lost = known.filter((id) => !left.has(id));
      if (!lost.length) continue;
      const heir = [...now].find(([id, kin]) => kin.root === root && id !== root)?.[0] ?? root;
      save(db, heir, { root, made: joined(now.get(heir)?.made, lost) });
    }
  };
}

/** The same for whole chats. */
export function passOnChats(db: Db, chats: readonly string[], gone?: readonly string[]) {
  return passOn(db, (db.query('SELECT id FROM chat_turns WHERE thread_id IN (SELECT value FROM json_each(?))').all(JSON.stringify(chats)) as { id: string }[]).map(({ id }) => id), gone);
}

/** Part of deleting records for good: nothing names them any more. */
export function forgetMade(db: Db, records: readonly string[]) {
  for (const [id, { root, made }] of allKin(db)) if (made?.some((one) => records.includes(one))) save(db, id, { root, made: made.filter((one) => !records.includes(one)) });
}

/**
 * Whether a message belongs to one of these records through a card, a learned item or a source saved from it, its own or
 * that of any copy of the same message. `linked` are the messages those name.
 */
export function kinWith(db: Db, records: readonly string[], linked: ReadonlySet<string>) {
  const all = allKin(db);
  const rootOf = (turn: string) => all.get(turn)?.root ?? turn;
  const roots = new Set([...linked].map(rootOf));
  for (const { root, made } of all.values()) if (made?.some((id) => records.includes(id))) roots.add(root);
  return (turn: string) => roots.has(rootOf(turn));
}
