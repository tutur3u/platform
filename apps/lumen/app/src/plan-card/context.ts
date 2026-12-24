import type { ChatScope } from '../chat/types';
import { recordFor } from '../chat-page/check';
import { changeable, existing, opens, readableIn } from '../chat-changes/records';
import { lower } from '../chat-changes/words';
import { ChangeWriter } from '../chat-changes/write';
import { HistoryStore } from '../data/history';
import type { RelationshipStore } from '../db/relationships';
import type { Collection, Store } from '../db/store';
import { fold } from '../domain/words';
import { LumenError } from '../errors';
import { organizationLens } from '../profile/lens';
import type { CheckContext } from './check';
import { saidBefore, saidIn } from './said';
import { type Sent, tracer } from './sent';
import { understood } from './sure';
import type { Before } from './types';

export interface Asked {
  scope: ChatScope;
  /** What the person wrote, and whether every word came from the keyboard. */
  message: string;
  typed: boolean;
  /** The person's messages before it, oldest first, and the one answer it replies to. */
  before?: readonly Before[];
  /** What that answer was made from. Without it nothing it says counts as Lumen's own. */
  sent?: () => Sent;
  /** Records that something the person can see led to. */
  known: ReadonlySet<string>;
  today: string;
  dayFirst: boolean;
}

/** Words that only name something here: these records, the datasets and their fields. */
export const namesIn = (store: Store, records: Iterable<string>, collections: Iterable<Collection>): ReadonlySet<string> => new Set([...[...records].flatMap((id) => store.links.describe(id)?.title ?? []),
  ...[...collections].flatMap(({ name, fields }) => [name, ...fields.map(({ label }) => label)])].flatMap(fold));

/** What the steps of a plan are compared with, always as it is now. */
export function checkContext(store: Store, relationships: RelationshipStore, { scope, message, typed: byHand, before = [], sent = () => ({ complete: false, sources: [] }), known, today, dayFirst }: Asked): CheckContext {
  const [readable, collections, history, writer] = [readableIn(store, scope), changeable(store), new HistoryStore(store), new ChangeWriter(store, relationships)];
  const lens = organizationLens(store, message);
  const named = () => namesIn(store, known, collections.values());
  // Beside a "not" in a language Lumen does not know, a value looks like any other.
  const typedWith = (names: readonly string[]) => byHand && understood(message, new Set([...named(), ...names.flatMap(fold)]));
  const typed = typedWith([]);
  return {
    agreed: false, trace: tracer(sent), message, said: saidIn(message, typed), before: saidBefore(before), typed, typedWith, known, today, dayFirst, collections,
    record: (id) => {
      const record = readable.has(id) ? store.getRecord(id) : null;
      return record && !lens.out(record) ? record : null;
    },
    readable: (id) => typeof recordFor(store, id, { scope, lens }) === 'object',
    version: (id) => {
      const latest = history.latest(id);
      if (!latest) throw new LumenError('not_found', 404);
      return latest.id;
    },
    open: (id) => opens(scope, id),
    connection: (id) => relationships.find(id),
    linked: (a, b, label) => relationships.forRecord(a).some((link) => link.record.id === b && (!label || lower(link.label) === label)),
    existing: (id, title) => existing(store, id, title),
    fitting: (id, fields) => writer.fitting(id, fields),
  };
}
