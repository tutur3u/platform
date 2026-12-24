import { recordFor } from '../chat-page/check';
import { type Given, givenOf, idsOf } from '../chat/given';
import type { Reach } from '../chat/scope-links';
import type { ChatScope, ChatTurn } from '../chat/types';
import { recordsOf } from '../chat-tags/note';
import type { TagNote } from '../chat-tags/sent';
import type { Store, StoredRecord } from '../db/store';
import { plain } from '../mind/names';
import { Profiles } from '../mind/profile';
import { recalls } from '../mind/recall';
import type { OrganizationLens } from '../profile/lens';
import { namedIn, namesOf, Organizations } from '../profile/organizations';
import { isOwn } from '../profile/types';

export interface AccessScope {
  scope: ChatScope;
  /** How far links are followed. Only with `all` may a record outside be read, when it was sent for its link to one inside. */
  links: Reach;
  /**
   * Records a person tagged: in this chat so far, outside of the limits it still has, and for this very question, which
   * counts also for an organization the question leaves out. Only the chat itself gives this.
   */
  tagged?: { limits: string | undefined; records: ReadonlySet<string>; asked: ReadonlySet<string> };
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
export function recordAccess(store: Store, { scope, links, tagged }: AccessScope, lens?: Pick<OrganizationLens, 'out' | 'named'>, through: Through = new Map()) {
  const all = scope.kind === 'all' ? undefined : new Set(scope.ids);
  const inside = (id: string, collectionId: string) => !all || all.has(scope.kind === 'records' ? id : collectionId);
  const connected = (id: string, other: string) => store.links.neighbours([other], 200).includes(id) || store.links.neighbours([id], 200).includes(other);
  /** One outside the scope that was sent for a link, which is still there, from a record inside that may be read itself. Another link does not count. */
  const reached = (id: string) => links === 'all' && [...through.get(id) ?? []].some((other) => typeof recordFor(store, other, { scope, lens }) === 'object' && connected(id, other));
  const held = links === 'inside' && scope.kind === 'collections';
  let background: ReturnType<Profiles['background']> | undefined;
  /** One that a person tagged in this chat, wherever it is. It opens nothing that is linked to it. */
  const chosen = (id: string) => Boolean(tagged && (tagged.asked.has(id) || tagged.records.has(id)));
  /** Whether a question was sent within the very limits that still hold, so that all it had tagged from outside may go again. */
  const same = (given: Pick<Given, 'limits'> | undefined) => Boolean(tagged?.limits) && given?.limits === tagged!.limits;
  const known = new Map<string, StoredRecord | null>();
  /** The record as it is now, unless it was deleted or is out of scope. */
  const present = (id: string) => {
    let record = known.get(id);
    if (record === undefined) {
      const found = recordFor(store, id, {});
      record = typeof found === 'object' && (inside(id, found.collectionId) || chosen(id) || reached(id)) ? found : null;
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
    key: all || tagged?.asked.size ? JSON.stringify([...[...through].map(([id, from]) => [id, ...from]), [...tagged?.asked ?? []]]) : '',
    present,
    chosen,
    /** Whether it is only there because a person tagged it. It then names nothing from outside, whatever else led to it. */
    alone: ({ id, collectionId }: StoredRecord) => chosen(id) && !inside(id, collectionId),
    /** Whether the chat is about this record itself, not only about one that links to it. */
    within: ({ id, collectionId }: StoredRecord) => inside(id, collectionId),
    /** The same for one that is only known by its id. */
    inScope(id: string) {
      const found = recordFor(store, id, {});
      return typeof found === 'object' && inside(id, found.collectionId);
    },
    /**
     * Whether the linked fields of a record inside the scope may give the name of this one. Only where links are followed out of
     * the scope may it be one from there, and then not with `closed`: such a record came along without being asked for.
     */
    named(id: string, closed = false, name = false) {
      const found = recordFor(store, id, name ? {} : { lens });
      return typeof found === 'object' && links !== 'none' && ((links === 'all' && !closed) || inside(id, found.collectionId));
    },
    /** The record, when this question may read it. */
    read(id: string) {
      const record = present(id);
      return record && (tagged?.asked.has(id) || !lens?.out(record)) ? record : null;
    },
    /**
     * The lines about the user that go along with this question. They come with every chat, whatever it is about, but a chat that
     * is held to its datasets gets only what stands in those.
     */
    background: () => background ??= recalls(store) ? new Profiles(store).background(lens?.named, (id) => {
      const found = held && recordFor(store, id, {});
      return !held || (typeof found === 'object' && inside(id, found.collectionId));
    }) : { text: '', records: [] },
    /**
     * Whether an answer may go along, by the only datasets that could be sent when it was written. In a chat that is held to its
     * datasets, one written with more in front of the model can have a name, a number or any other word from there, and nothing
     * can tell them all. Notes from before this was kept do not say it, so those answers stay out too.
     */
    heldTo: (given: Pick<Given, 'within' | 'tagged' | 'limits'> | undefined) => {
      const [within, beside] = [idsOf(given?.within), new Set(idsOf(given?.tagged))];
      return !held || (within.length > 0 && within.every((id) => all!.has(id) || (beside.has(id) && same(given))));
    },
    /**
     * Whether something that was tagged came from outside of what this chat is about. An answer written with it can have any word
     * of it, so it goes along only in the chat where it was tagged, as long as that keeps its limits, and nowhere that asks for
     * less, such as for a new title. Of a dataset its name and how many records it has went along, also without any of them.
     * `tags` are those of this question and of all before it. One that was sent in a limited chat says itself what of them it had.
     */
    apart: (given: Pick<Given, 'tagged' | 'limits'> | undefined, tags: readonly TagNote[]) => Boolean(all) && (given?.limits !== undefined ? idsOf(given.tagged).length > 0 && !same(given) : tags.some((tag) =>
      tag.type === 'record' ? recordsOf(tag).some((id) => !present(id)) : tag.type === 'chat' || scope.kind === 'records' || !all!.has(tag.id ?? ''))),
    /** Whether a text names an organization of the person that the question leaves out. A client or a partner is not left out. */
    elsewhere: (text: string) => others.size > 0 && [...namedIn(text, everyone)].some((id) => others.has(id)),
  };
}
export type RecordAccess = ReturnType<typeof recordAccess>;
