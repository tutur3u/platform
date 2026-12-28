import { randomUUID } from 'node:crypto';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { isMarked, markOffered } from '../questions/behind';
import { chosenBuiltin, saveBuiltin } from '../studio/chosen';
import { ownVersions } from '../studio/context';
import type { Given } from './given';
import { kinOf, withKin } from './kin';
import { copyLinked } from './linked-choice';
import { copyRepeatAnswers } from './repeat-answers';
import type { ChatThread, ChatTurn } from './types';

/** The message of another chat that a message was copied from. Only ids, kept in its activity. */
export interface CopiedFrom { chat: string; turn: string }

/** In a query, whether a stored message was copied from another chat. Most have none of these letters, so little is parsed. */
export const isCopy = (turn: string) => `(instr(coalesce(${turn}.activity, ''), '"copied"') > 0 AND json_valid(${turn}.activity) AND json_type(${turn}.activity, '$.copied') = 'object')`;

/** Whether a chat was started from another one. */
export const startedFrom = (store: Store, chat: string) => Boolean(store.db.query(`SELECT 1 FROM chat_turns c WHERE c.thread_id = ? AND ${isCopy('c')} LIMIT 1`).get(chat));

const TITLE = 120;
/** The same name with the next free number, so that the two can be told apart in a list. */
function nextTitle(store: Store, { id, title }: ChatThread) {
  if (!title) return '';
  const name = startedFrom(store, id) ? title.replace(/ \(\d{1,3}\)$/, '') : title;
  const taken = new Set((store.db.query('SELECT title FROM chat_threads').all() as { title: string }[]).map((row) => row.title));
  for (let n = 2; ; n += 1) {
    const end = ` (${n})`;
    const next = `${name.slice(0, TITLE - end.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}${end}`;
    if (!taken.has(next)) return next;
  }
}

function withOrigin(stored: string | null, copied: CopiedFrom, ids: ReadonlyMap<string, string>) {
  // Nothing in a damaged note can be read, so no model gets that message.
  let activity: { given?: Given } | null;
  try { activity = JSON.parse(stored ?? 'null') as { given?: Given } | null; } catch { activity = { unread: true } as object; }
  const given = activity?.given;
  // They name messages of the same chat, by which the next question finds the records it goes on with.
  const own = (id: string) => ids.get(id) ?? id;
  return withKin({ ...activity, ...(given && { given: { ...given, ...(given.start && { start: own(given.start) }),
    ...(given.kept && { kept: own(given.kept) }), ...(given.told && { told: own(given.told) }) } }), copied },
  { root: kinOf(stored)?.root ?? copied.turn });
}

/**
 * Starts another chat with everything up to one message. Run in one transaction. The first chat is only read.
 *
 * Each message comes with all that Lumen knows about it: when it was asked, the ids of the records it had, and whether a
 * model may get it again. So the same rules leave out the same messages in both chats, now and after a later deletion, which
 * finds them by those ids and by their words. What was deleted for good is not in the first chat's notes any more, so it
 * cannot come along. A message that was marked then is copied with its mark. Without it, a later one that repeats it
 * would look as if nothing was wrong.
 *
 * Cards, drafts and what was learned stay with the first chat, where they can be undone. Nothing is learned from the copies,
 * and one that was Lumen's own question stays known as that.
 * They also tell which records came from a message that does not name them, so all copies of a message share that: see `Kin`.
 */
export function copyChat(store: Store, thread: ChatThread, last: Pick<ChatTurn, 'id' | 'createdAt'>) {
  const { db } = store;
  const end = db.query('SELECT seq FROM chat_turns WHERE thread_id = ? AND id = ? AND created_at = ? AND receipt_for IS NULL').get(thread.id, last.id, last.createdAt) as { seq: number } | null;
  if (!end) throw new LumenError('chat_stale', 409);
  const id = randomUUID();
  const now = Date.now();
  db.query('INSERT INTO chat_threads (id, title, pinned, scope, provider, model, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?, ?, ?)')
    .run(id, nextTitle(store, thread), JSON.stringify(thread.scope), thread.provider, thread.model, now, now);
  const turns = db.query('SELECT id, activity FROM chat_turns WHERE thread_id = ? AND receipt_for IS NULL AND seq <= ? ORDER BY seq').all(thread.id, end.seq) as { id: string; activity: string | null }[];
  const ids = new Map(turns.map((turn) => [turn.id, randomUUID() as string]));
  const save = db.query(`INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, usage, activity, learning_mode, created_at)
    SELECT ?, ?, seq, question, answer, sources, provider, model, usage, ?, 'off', created_at FROM chat_turns WHERE id = ?`);
  for (const turn of turns) {
    save.run(ids.get(turn.id)!, id, withOrigin(turn.activity, { chat: thread.id, turn: turn.id }, ids), turn.id);
    if (isMarked(store, turn.id)) markOffered(store, id, ids.get(turn.id)!, now);
  }

  // The memories and the skill chosen for this chat, as far as they still count.
  if (db.query('SELECT 1 FROM studio_chats WHERE thread_id = ?').get(thread.id)) {
    const revision = randomUUID().replaceAll('-', '');
    db.query('INSERT INTO studio_chats(thread_id, revision) VALUES (?, ?)').run(id, revision);
    for (const entry of ownVersions(store, thread.id)) db.query('INSERT INTO studio_selections(thread_id, entry_id) VALUES (?, ?)').run(id, entry.id);
    const skill = chosenBuiltin(store, thread.id);
    if (skill) saveBuiltin(store, id, { ...skill, revision });
  }
  copyRepeatAnswers(store, thread.id, id);
  copyLinked(store, thread.id, id);
  return id;
}

/** The chat the first messages came from, named as it is now. Without one it was deleted. */
export function originOf(store: Store, turns: readonly ChatTurn[]): { turn: string; chat: { id: string; title: string } | null } | undefined {
  const last = turns.findLast(({ copied }) => copied);
  if (!last) return undefined;
  return { turn: last.id, chat: store.db.query('SELECT id, title FROM chat_threads WHERE id = ?').get(last.copied!.chat) as { id: string; title: string } | null };
}
