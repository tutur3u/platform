import type { Collection, Store, StoredRecord } from '../db/store';
import { howRead } from '../data/picture-words';
import { type Field, relationIds } from '../domain/fields';
import { askFacts, holdsNow } from '../facts/ask';
import { changesForAsk } from '../facts/changes';
import type { Period } from '../facts/when';
import { type ReadShare, readShare } from '../mind/read-share';
import { ORGANIZATIONS, PARENT } from '../mind/types';
import type { OrganizationLens } from '../profile/lens';
import type { Hit } from '../retrieval/types';
import { recordDates } from './ask-now';
import { dataWords, fieldNames, wordsInside } from './in-words';
import type { Locale } from './types';

/** One record as a model reads it, without its facts and changes. */
export interface RecordText {
  record: StoredRecord;
  /** The record whose link led here, by its number. */
  from?: number;
  hit?: Pick<Hit, 'path' | 'excerpt'>;
  /** The name of the record as it was then. */
  title: string;
  /** Whether it may be sent with the name of an organization it is about. Left out for all of them. */
  mayName?: (id: string) => boolean;
}

export interface RecordExtras {
  periods: readonly Period[];
  /** How many of its facts, those that belong together as one, and changes to show. Left out for all of them. */
  facts?: number;
  changes?: number;
  /** Shows what was written in the periods, up to `at`. */
  changed?: boolean;
  at: number;
  /** The language of the words that say whether a fact holds. */
  language?: Locale;
}

/** Whether a linked record may be named, or with `name` only named, as an organization that this one is part of. */
export type Readable = (id: string, name?: boolean) => boolean;

/** What Lumen itself calls the parts of a record that is sent as an excerpt. */
const OWN = ['title', 'section', 'excerpt'];

const missing = (count: number, name: string) => count > 0 ? ` (${count} more ${name} not shown)` : '';
/** What stands behind a record: a list, and how many of it are missing. */
export const listed = (name: string, items: readonly object[], total: number) =>
  `${items.length ? ` ${name} ${JSON.stringify(items)}` : ''}${missing(total - items.length, name)}`;

/**
 * Writes records for a model. The same record, version and part give the same text every time, unless something it
 * shows has changed: a fact, the name of a linked record or an organization. So an earlier question can be sent again
 * from what is stored, and nothing of a record is kept a second time.
 */
export function recordWriter(store: Store, options: { collectionId?: string; lens?: OrganizationLens }) {
  const { collectionId, lens } = options;
  const datesOf = recordDates(store);
  const collections = new Map<string, Pick<Collection, 'name' | 'kind' | 'fields'> & { relations: Field[]; names: Partial<Record<Locale, Map<string, string>>> }>();
  const collectionOf = (id: string) => {
    let found = collections.get(id);
    if (!found) {
      const { name, kind, fields } = store.getCollection(id);
      collections.set(id, found = { name, kind, fields, relations: fields.filter((field) => field.type === 'relation'), names: {} });
    }
    return found;
  };

  /**
   * What a record's linked fields hold, as names in place of ids. A deleted record is left out, and so is the whole
   * field when it leads to a record this question may not read. What an organization is part of, and what is part of it, is
   * said all the same: only the names, as a role or a goal at one is not one at the other.
   */
  const linkedNames = (record: StoredRecord, readable: Readable) => {
    const found: Record<string, string | undefined> = {};
    const organization = record.collectionId === ORGANIZATIONS;
    for (const { key } of collectionOf(record.collectionId).relations) {
      const others = relationIds(record.data[key]).flatMap((id) => store.links.describe(id) ?? []);
      found[key] = others.every(({ id }) => readable(id, organization && key === PARENT)) && others.map(({ title }) => title.slice(0, 200)).filter(Boolean).join(', ') || undefined;
    }
    if (organization && !('parts' in record.data)) {
      const parts = lens?.parts(record.id).filter(({ id }) => readable(id, true)) ?? [];
      if (parts.length) found.parts = parts.slice(0, 20).map(({ name }) => name.slice(0, 200)).join(', ');
    }
    return found;
  };

  /** A linked field that was taken out of its dataset leaves its value behind: a bare id, which may be of a record this question may not name. */
  const withoutIds = (record: StoredRecord, data: StoredRecord['data'], readable: Readable) => {
    const known = new Set(collectionOf(record.collectionId).fields.map(({ key }) => key));
    return Object.fromEntries(Object.entries(data).filter(([key, value]) => known.has(key) || !relationIds(value).some((id) => store.links.describe(id) && !readable(id))));
  };

  const shares = new Map<string, ReadShare | null>();
  /** A model that does not know that a file goes on would say what is not in it. */
  const partOf = (id: string) => {
    if (!shares.has(id)) shares.set(id, readShare(store, id));
    const share = shares.get(id);
    return share ? ` (only the beginning of a long file: the first ${share.read}${share.total ? ` of ${share.total}` : ''} characters. Say so when the answer can depend on the rest)` : '';
  };

  /**
   * What the fields of a record are called for a model. Organizations have names of their own, which the rules about them use.
   * A record keeps the values of fields that were removed, and no name takes the place of one, or of a part of an excerpt.
   */
  const namesOf = ({ collectionId: id, data }: StoredRecord, language: Locale, excerpt: boolean) => {
    if (id === ORGANIZATIONS) return new Map<string, string>();
    const collection = collectionOf(id);
    const removed = Object.keys(data).filter((key) => !collection.fields.some((field) => field.key === key));
    return removed.length || excerpt ? fieldNames(collection, language, excerpt ? [...OWN, ...removed] : removed) : collection.names[language] ??= fieldNames(collection, language);
  };

  /**
   * The line of a record with `number`, the words in it, and the mark that says whose it is. Empty fields are left out, for a
   * model lists them where nobody asked. `emptyFields` names the one that somebody asks for.
   */
  const line = ({ record, from, hit, title, mayName }: RecordText, number: number, note: string, readable: Readable, language: Locale = 'en') => {
    const linked = from !== undefined;
    const name = JSON.stringify(collectionOf(record.collectionId).name);
    const label = linked ? ` (linked from [${from}], collection ${name})` : collectionId ? '' : ` (collection ${name})`;
    const origin = datesOf(record, Boolean(hit), language) + (record.synthetic ? ' (synthetic sample, exclude from factual analysis)' : '') + partOf(record.id) + (typeof record.data.text === 'string' ? howRead(record.data.text) : '');
    const names = namesOf(record, language, Boolean(hit));
    const said = (data: object) => dataWords(collectionOf(record.collectionId), names, data, language);
    const evidence = { ...(hit ? { title: title.slice(0, 200), section: hit.path, excerpt: hit.excerpt } : said({ ...(record.collectionId === ORGANIZATIONS && lens ? lens.plainly(record) : withoutIds(record, record.data, readable)), ...linkedNames(record, readable) })),
      ...(hit && said(linkedNames(record, readable))) };
    const sent = Object.values(evidence).filter((value) => typeof value === 'string').join('\n');
    const mark = lens?.about(record, sent, mayName) ?? '';
    return { mark, sent, text: (shown: string) => `[${number}]${note}${label}${shown}${origin} ${JSON.stringify(evidence)}` };
  };

  return {
    line,
    /** The whole line with its changes and facts, when it is known how many of them to show. */
    whole(item: RecordText, number: number, note: string, readable: Readable, extras: RecordExtras) {
      const { mark, sent, text } = line(item, number, note, readable, extras.language);
      const periods = [...extras.periods];
      const changes = extras.changed ? changesForAsk(store, item.record.id, periods, extras.at) : { changes: [], total: 0 };
      const { groups: found, total } = askFacts(store.db, item.record.id, periods, undefined, extras.language);
      const groups = wordsInside(found, extras.language ?? 'en');
      const shown = groups.slice(0, extras.facts);
      // A fact that holds now can say whose the record is too, so the mark would say it twice. One can also make it longer.
      const now = shown.flat().flatMap(({ state, value }) => holdsNow(state) ? [value] : []);
      const said = mark && shown.length ? lens!.about(item.record, [sent, ...now].join('\n'), item.mayName) : mark;
      return {
        mark: said,
        text: text(said) + listed('changes', wordsInside(changes.changes.slice(0, extras.changes), extras.language ?? 'en'), changes.total) + (shown.length ? ` facts ${JSON.stringify(shown.flat())}` : ''),
        /** Facts with several values that nobody decided between, by name, also those that are not shown. */
        open: groups.flatMap(([first, other]) => first && other ? [first.fact] : []),
        /** Whether all or some of its facts are missing. */
        missing: shown.length >= total ? undefined : shown.length ? 'some' as const : 'all' as const,
      };
    },
  };
}
export type RecordWriter = ReturnType<typeof recordWriter>;
