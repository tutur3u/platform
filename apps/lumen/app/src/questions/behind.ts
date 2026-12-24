import { createHash, randomUUID } from 'node:crypto';
import type { Store } from '../db/store';
import { fold } from '../domain/words';
import { learningMode } from '../learning/mode';
import { countOnce, type Learned } from './learned';
import type { FindingKind } from './types';

export const QUESTIONS = 'mind.questions';
/** Questions that were offered a while ago and may still stand in an open page. */
export const BEFORE = 20;

type Kept = { role?: string; text: string; /** In place of its words. */ sign?: string; from: string[]; near?: string[]; about?: { kind: FindingKind }[] };
/** What a question is known by once its words are gone. */
export const signOf = (question: string) => createHash('sha256').update(fold(question).join(' ')).digest('hex').slice(0, 32);
function offered(store: Store, question: string): Kept | undefined {
  const kept = store.getSetting(QUESTIONS);
  if (!kept) return undefined;
  const [asked, sign] = [fold(question).join(' '), signOf(question)];
  try {
    const { items = [], after = [], before = [] } = JSON.parse(kept) as Record<'items' | 'after' | 'before', Kept[] | undefined>;
    return [...items, ...after, ...before].find((one) => one.sign ? one.sign === sign : fold(one.text).join(' ') === asked);
  } catch { return undefined; }
}

/** The records a question was made from, when it is one that Lumen offered. The search alone would miss those that hold only one of its names. */
export function recordsBehind(store: Store, question: string): string[] {
  const found = offered(store, question);
  return found && found.role !== 'overview' ? [...found.from, ...found.near ?? []] : [];
}

/** Whether these are Lumen's words and not the person's: a question it offered, sent as it was. */
export const wasOffered = (store: Store, question: string) => offered(store, question) !== undefined;
/** Notes the kind of an offered question that was asked, unless learning is off. More like it go first from then on. */
export function noteAsked(store: Store, question: string) {
  if (learningMode(store) === 'off') return;
  const kinds = offered(store, question)?.about?.map(({ kind }) => kind) ?? [];
  if (!kinds.length) return;
  const kept = JSON.parse(store.getSetting(QUESTIONS)!) as { learned?: Learned };
  store.setSetting(QUESTIONS, JSON.stringify({ ...kept, learned: { ...kept.learned, asked: countOnce(kept.learned?.asked, kinds) } }));
}
/** Empties what was counted, when learning is turned off. */
export function forgetLearned(store: Store) {
  try {
    const { learned, ...kept } = JSON.parse(store.getSetting(QUESTIONS) ?? 'null') as { learned?: Learned } | null ?? {};
    if (learned) store.setSetting(QUESTIONS, JSON.stringify(kept));
  } catch { /* A list that can't be read holds nothing that is used. */ }
}
const MARK = 'offered';
/** Kept with the message, because the offered questions change. */
export function markOffered({ db }: Pick<Store, 'db'>, threadId: string, turnId: string, now: number) {
  db.query(`INSERT OR IGNORE INTO learning_items (id, thread_id, turn_id, kind, key, payload, origin, status, created_at, updated_at)
    VALUES (?, ?, ?, 'marker', ?, '{}', 'local', 'skipped', ?, ?)`).run(randomUUID(), threadId, turnId, MARK, now, now);
}
/** In a query, whether a stored message is one of those. */
export const isOffered = (turn: string) => `EXISTS (SELECT 1 FROM learning_items o WHERE o.turn_id = ${turn}.id AND o.kind = 'marker' AND o.key = '${MARK}')`;
export const isMarked = ({ db }: Pick<Store, 'db'>, turnId: string) => db.query("SELECT 1 FROM learning_items WHERE turn_id = ? AND kind = 'marker' AND key = ?").get(turnId, MARK) !== null;
