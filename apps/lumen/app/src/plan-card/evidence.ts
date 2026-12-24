import type { RelationshipStore } from '../db/relationships';
import type { Store, StoredRecord } from '../db/store';
import { writtenIn } from '../chat-asks/words';
import { Names } from '../chat-changes/names';
import { changeable, opens, readableIn } from '../chat-changes/records';
import type { Turn } from '../chat-changes/turns';
import { chatTurns, givenOf } from '../chat/given';
import { linkedStill, type LinkedYes, linkedYes } from '../chat/linked-choice';
import { withoutOutside } from '../chat/outside-titles';
import { type Reach, reachOf } from '../chat/scope-links';
import { localToday } from '../domain/repeat-records';
import { LEFT_OUT } from '../generate/conversation';
import { quietTurns } from '../generate/quiet-turns';
import { recordAccess, sentThrough } from '../generate/record-access';
import { organizationLens } from '../profile/lens';
import type { CheckContext } from './check';
import { checkContext } from './context';
import { type Earlier, REQUEST_LIMITS } from './request';
import { sentFor } from './sent';
import type { Before } from './types';

/** What a plan can be about: the records something in the chat leads to, and what was said before. */
export interface Evidence { records: StoredRecord[]; versions: ReadonlyMap<string, number>; earlier: Earlier[]; /** The answer this message got. It gives no value, only which records are meant. */ answer: string; /** The answer right before the message, as long as it may still be repeated. A yes belongs to it. */ offer: string | null; /** How far links were followed, by the chat's choice then. */ links: Reach; /** What the person wrote in all of these messages, without the words of a card. */ written: string; context: CheckContext }

/**
 * Everything as it is now. The records are those the person names, those of the answer to this message and of the last answers
 * before it. What of an earlier message may go along is decided by the same rules as for the next question in the chat: an
 * answer that can repeat something deleted, changed or not allowed here stays out.
 */
export function evidenceFor(store: Store, relationships: RelationshipStore, turn: Turn, sent: { typed: boolean; dayFirst: boolean; linked?: LinkedYes }, now: number): Evidence {
  const all = chatTurns(store, turn.threadId);
  const turns = all.slice(0, all.findIndex(({ id }) => id === turn.id) + 1);
  const asked = { scope: turn.scope, message: turn.question, typed: sent.typed, today: localToday(new Date(now)), dayFirst: sent.dayFirst };
  // The organizations a message names decide this too, so it is asked before the records are known.
  const allowed = checkContext(store, relationships, { ...asked, known: new Set() });
  // A card belongs to its message, so it goes by the yes that one was sent with.
  const links = reachOf(turn.scope, linkedStill(store, turn.threadId, sent.linked === undefined ? linkedYes(store, turn.threadId) : sent.linked));
  const access = recordAccess(store, { scope: turn.scope, links }, organizationLens(store, turn.question), sentThrough(turns));
  const quiet = quietTurns(store, () => access).of(turns, access);
  const exchanges = turns.map(({ id, question, answer, sources, activity }, index) => {
    const given = givenOf(activity);
    const cited = sources.map((source) => source.id);
    return { id, question, answer, cited, silent: quiet[index]!, used: [...cited, ...given?.records.map((record) => record.id) ?? [], ...given?.named ?? []] };
  });
  const own = exchanges.at(-1)!;
  const previous = exchanges.slice(0, -1).slice(-REQUEST_LIMITS.turns).filter(({ silent }) => silent !== 'all');
  const readable = readableIn(store, turn.scope);
  const named = new Names(readable.all(), changeable(store)).within(turn.question).map(({ id }) => id);
  const latest = [own, ...previous.toReversed()];
  // What an answer names comes before what was only sent with it.
  const ids = [...new Set([...named.slice(0, REQUEST_LIMITS.records / 2), ...latest.flatMap(({ cited }) => cited), ...latest.flatMap(({ used }) => used), ...named])];
  const records = ids.flatMap((id) => allowed.record(id) ?? []).slice(0, REQUEST_LIMITS.records);
  const known = new Set(records.map(({ id }) => id));
  const numbers = new Map(records.map(({ id }, index) => [id, index + 1]));
  /** The numbers in an answer count its own sources. Here they become the ones of this request. */
  const renumber = ({ answer, cited }: (typeof exchanges)[number]) => answer.replace(/ ?\[(\d{1,3})\]/g, (_, number: string) => { const at = numbers.get(cited[Number(number) - 1] ?? ''); return at ? ` [${at}]` : ''; });
  // A yes belongs to the answer right before it. When that one is left out, no older one takes its place.
  const answered = exchanges.at(-2);
  const before: Before[] = [...previous.map(({ question }): Before => ({ text: question, of: 'message' })), ...(answered?.silent === 'none' ? [{ text: answered.answer, of: 'answer' as const }] : [])];
  const context = checkContext(store, relationships, { ...asked, known, before, sent: () => sentFor(store, turns.slice(0, -1)) });
  return {
    records, versions: new Map(records.map(({ id }) => [id, context.version(id)])), context, links, written: turns.filter(({ id }) => id === turn.id || previous.some((each) => each.id === id)).map(writtenIn).join('\n'),
    earlier: previous.map((each) => ({ question: each.question, answer: each.silent === 'none' ? renumber(each) : LEFT_OUT })), answer: own.silent === 'none' ? renumber(own) : '', offer: answered?.silent === 'none' ? renumber(answered) : null,
  };
}

/**
 * A request about this message as it may leave. In a chat that is held to its datasets no text of a record gives the title of
 * one outside, as with the answer itself. The person's own words stay.
 */
export function sayable(store: Store, { scope }: Turn, { links, written }: Evidence) {
  return scope.kind === 'collections' && links === 'inside' ? withoutOutside(store, scope.ids, written) : (text: string) => text;
}

/** The datasets whose fields the model gets: those of the records, and those that can take a new entry, the ones for tasks, people and notes first. */
export function datasetsFor({ records, context }: Evidence, scope: Turn['scope']) {
  const used = new Set(records.map(({ collectionId }) => collectionId));
  const kinds = ['tasks', 'contacts', 'notes'];
  const open = [...context.collections.values()].filter(({ id }) => used.has(id) || opens(scope, id));
  return open.toSorted((a, b) => Number(used.has(b.id)) - Number(used.has(a.id)) || Number(kinds.includes(b.kind)) - Number(kinds.includes(a.kind)));
}
