import { recordFor } from '../chat-page/check';
import { givenOf } from '../chat/given';
import type { ChatScope, ChatTurn } from '../chat/types';
import type { Store, StoredRecord } from '../db/store';
import { plain } from '../mind/names';
import type { OrganizationLens } from '../profile/lens';
import { namedIn, namesOf, Organizations } from '../profile/organizations';
import { isOwn } from '../profile/types';

export interface AccessScope {
  scope: ChatScope;
  /** Whether a record outside of it may be read when it was sent for its link to one inside. */
  links: boolean;
}

/** For each record that was sent only because of a link: the records whose link that was. */
export type Through = ReadonlyMap<string, ReadonlySet<string>>;
export function sentThrough(turns: readonly Pick<ChatTurn, 'sources' | 'activity'>[], next: readonly { id: string; from?: string }[] = []): Through {
  const through = new Map<string, Set<string>>();
  const add = (id: string, from: string) => (through.get(id) ?? through.set(id, new Set()).get(id)!).add(from);
  for (const { sources, activity } of turns) {
    const given = givenOf(activity);
    for (const { id, from } of given?.records ?? []) if (from) add(id, from);
    // Older answers only say that a record was linked, so it has to be to another one of theirs.
    if (!given) for (const { id, linked } of sources) if (linked) for (const other of sources) if (!other.linked) add(id, other.id);
  }
  for (const { id, from } of next) if (from) add(id, from);
  return through;
}

/**
 * What the question asked now, with the model it goes to, may read of all that earlier questions and answers bring along.
 * Every record goes through `recordFor`, the same check as one on the page behind the window. Taken anew for each request,
 * so nothing that was allowed once stays allowed. A mark for records that must never be read, or never by a cloud model,
 * belongs in that check.
 */
export function recordAccess(store: Store, { scope, links }: AccessScope, lens?: Pick<OrganizationLens, 'out' | 'named'>, through: Through = new Map()) {
  const all = scope.kind === 'all' ? undefined : new Set(scope.ids);
  const inside = (id: string, collectionId: string) => !all || all.has(scope.kind === 'records' ? id : collectionId);
  const connected = (id: string, other: string) => store.links.neighbours([other], 200).includes(id) || store.links.neighbours([id], 200).includes(other);
  /** One outside the scope that was sent for a link, which is still there, from a record inside that may be read itself. Another link does not count. */
  const reached = (id: string) => links && [...through.get(id) ?? []].some((other) => typeof recordFor(store, other, { scope, lens }) === 'object' && connected(id, other));
  const known = new Map<string, StoredRecord | null>();
  /** The record as it is now, unless it was deleted or is out of scope. */
  const present = (id: string) => {
    let record = known.get(id);
    if (record === undefined) {
      const found = recordFor(store, id, {});
      record = typeof found === 'object' && (inside(id, found.collectionId) || reached(id)) ? found : null;
      known.set(id, record);
    }
    return record;
  };
  // All of them, as the name of one can stand inside a longer name of another.
  const organizations = lens?.named.size ? new Organizations(store).state().organizations : [];
  const everyone = organizations.map(({ id, data }) => ({ id, names: namesOf(data).map(plain) }));
  const others = new Set(organizations.filter((item) => isOwn(item) && !lens!.named.has(item.id)).map(({ id }) => id));
  return {
    /** The same for every access of one question that may read the same. Outside a scope it takes the links that led there. */
    key: all ? JSON.stringify([...through].map(([id, from]) => [id, ...from])) : '',
    present,
    /** Whether the chat is about this record itself, not only about one that links to it. */
    within: ({ id, collectionId }: StoredRecord) => inside(id, collectionId),
    /** The same for one that is only known by its id. */
    inScope(id: string) {
      const found = recordFor(store, id, {});
      return typeof found === 'object' && inside(id, found.collectionId);
    },
    /**
     * Whether the linked fields of a record inside the scope may give the name of this one. A name there is part of that
     * record, also when it leads out of the scope. With `closed` it is not: such a record came along without being asked for.
     */
    named(id: string, closed = false, name = false) {
      const found = recordFor(store, id, name ? {} : { lens });
      return typeof found === 'object' && links && (!closed || inside(id, found.collectionId));
    },
    /** The record, when this question may read it. */
    read(id: string) {
      const record = present(id);
      return record && !lens?.out(record) ? record : null;
    },
    /** A record that tells about the user, whatever the chat is about. */
    own(id: string) {
      const found = recordFor(store, id, { lens });
      return typeof found === 'object' ? found : null;
    },
    /** Whether a text names an organization of the person that the question leaves out. A client or a partner is not left out. */
    elsewhere: (text: string) => others.size > 0 && [...namedIn(text, everyone)].some((id) => others.has(id)),
  };
}
export type RecordAccess = ReturnType<typeof recordAccess>;
