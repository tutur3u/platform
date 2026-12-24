import { isCopy, startedFrom } from '../chat/copy';
import type { Recalled } from '../chat/given';
import { limitedAnswers } from '../chat-tags/note';
import type { Store } from '../db/store';
import { content, fold } from '../domain/words';
import { localDay } from '../facts/dates';
import { renumbered } from '../generate/ask-context';
import { dayWords } from '../generate/in-words';
import type { Locale } from '../generate/types';
import { type QuietTurns, quietTurns } from '../generate/quiet-turns';
import type { RecordAccess } from '../generate/record-access';
import { redactStoredText } from '../secrets/redact';
import { uncited } from '../web/answer';

/** Turns that are looked through, the best of them that are checked, and those that go along in the end. */
const LIMIT = { turns: 5_000, tried: 12, sent: 3 } as const;
/** Characters of the question and of the part of the answer that fits best. */
const PART = { question: 300, answer: 700, title: 120 } as const;
/** A word that stands in no more turns than this says enough by itself. */
const RARE = 3;

const meaning = (text: string) => new Set(fold(text).filter((word) => word.length >= 2 && content(word)));

/** The part of a text with the most weight in its words, cut between words. */
function bestPart(text: string, most: number, weight: (word: string) => number) {
  if (text.length <= most) return text;
  const found = [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].flatMap((match) => fold(match[0]).slice(0, 1).flatMap((word) => { const score = weight(word); return score ? [{ at: match.index, end: match.index + match[0].length, word, score }] : []; }));
  let [best, score] = [0, 0];
  for (const [index, first] of found.entries()) {
    const from = Math.max(0, first.at - most / 4);
    const words = new Map<string, number>();
    for (let next = index; next < found.length && found[next]!.end <= from + most; next += 1) words.set(found[next]!.word, found[next]!.score);
    const sum = [...words.values()].reduce((total, item) => total + item, 0);
    if (sum > score) [best, score] = [from, sum];
  }
  const from = best ? text.indexOf(' ', best) + 1 : 0;
  const end = Math.min(text.length, from + most);
  const until = end < text.length ? Math.max(text.lastIndexOf(' ', end), from) : end;
  return `${from ? '…' : ''}${text.slice(from, until || end)}${until < text.length ? '…' : ''}`;
}

interface Row { id: string; chat: string; title: string; question: string; answer: string; at: number }

/** Messages that came along from another chat, or went to one, are in this chat already. */
function notHere(store: Store, thread: string, rows: Row[]) {
  const key = ({ at, question, answer }: Pick<Row, 'at' | 'question' | 'answer'>) => JSON.stringify([at, question, answer]);
  const own = new Set((store.db.query('SELECT question, answer, created_at AS at FROM chat_turns WHERE thread_id = ? AND receipt_for IS NULL').all(thread) as Row[]).map(key));
  return rows.filter((row) => !own.has(key(row)));
}

/**
 * What was said about this in older chats: the turns that fit the question and what the conversation is about, each with
 * the part of its answer that fits best. Only chats about everything take part, and never this one. A turn whose answer
 * rests on a record that may not be read now stays out, by the same rules as an earlier turn of this chat. So does one that
 * can have words of a limited chat, because a person tagged that one there.
 *
 * It searches by words, on this computer. Nothing is sent anywhere to find them.
 */
export function olderChats(store: Store, asked: { question: string; focus?: string; language?: Locale }, threadId: string, access: RecordAccess, quiet: QuietTurns = quietTurns(store, () => access)): { lines: string[]; chats: NonNullable<Recalled['chats']> } {
  const [own, near] = [meaning(asked.question), meaning(asked.focus ?? '')];
  const wanted = new Set([...own, ...near]);
  if (!wanted.size) return { lines: [], chats: [] };
  // A chat that was started from another one has the same messages. Each counts once, where it stood first: SQLite takes the
  // other columns from the row with the smallest `copy`. Copies are quiet for the same reasons, so either one can be asked.
  const found = store.db.query(`SELECT c.id, c.thread_id AS chat, t.title, c.question, c.answer, c.created_at AS at, min(${isCopy('c')}) AS copy FROM chat_turns c JOIN chat_threads t ON t.id = c.thread_id
    WHERE c.thread_id != ? AND c.receipt_for IS NULL AND json_extract(t.scope, '$.kind') = 'all'
    GROUP BY c.created_at, c.question, c.answer ORDER BY c.created_at DESC LIMIT ?`).all(threadId, LIMIT.turns) as Row[];
  const rows = notHere(store, threadId, found);
  const held = new Map<string, number>();
  const shared = rows.flatMap((row) => {
    const words = meaning(`${row.title}\n${row.question}\n${row.answer}`);
    const hits = [...wanted].filter((word) => words.has(word));
    for (const word of hits) held.set(word, (held.get(word) ?? 0) + 1);
    return hits.length ? [{ row, hits }] : [];
  });
  const weight = (word: string) => held.has(word) ? Math.log(1 + rows.length / held.get(word)!) * (own.has(word) ? 2 : 1) : 0;
  const fitting = shared.filter(({ hits }) => {
    // One word in common is a coincidence, unless the question itself has it and hardly any other chat does.
    return hits.length >= 2 || hits.some((word) => own.has(word) && (held.get(word)! <= RARE || own.size === 1));
  }).map((item) => ({ ...item, score: item.hits.reduce((sum, word) => sum + weight(word), 0) })).sort((a, b) => b.score - a.score || b.row.at - a.row.at);

  const limits = limitedAnswers(store);
  const sent: { line: string; chat: string; turn: string }[] = [];
  for (const { row } of fitting.slice(0, LIMIT.tried)) {
    if (sent.length === LIMIT.sent) break;
    if (quiet.older(row.chat, row.id) || access.elsewhere(row.title) || limits.rests(row.chat, row.id)) continue;
    const answer = row.answer && bestPart(uncited(renumbered(row.answer, () => undefined)), PART.answer, weight);
    // The name of a chat that was started from another one can be about a message that did not come along.
    sent.push({ chat: row.chat, turn: row.id, line: JSON.stringify({ ...(!startedFrom(store, row.chat) && quiet.named(row.chat, row.title) && { chat: redactStoredText(row.title.slice(0, PART.title)) }), asked: dayWords(localDay(row.at), asked.language ?? 'en'),
      question: redactStoredText(row.question.slice(0, PART.question)), ...(answer ? { answer: redactStoredText(answer) } : {}) }) });
  }
  return { lines: sent.map(({ line }) => line), chats: sent.map(({ chat, turn }) => ({ chat, turn })) };
}
