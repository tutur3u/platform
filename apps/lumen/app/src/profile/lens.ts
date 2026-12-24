import type { LeftOutIds } from '../chat/types';
import type { Store, StoredRecord } from '../db/store';
import type { Field } from '../domain/fields';
import { plain } from '../mind/names';
import { documentOf } from '../retrieval/document';
import { searchPool } from '../retrieval/pool';
import { prepare } from '../retrieval/rank';
import { line } from '../review/records';
import { around } from './connected';
import { isPast, type Known, namedIn as namesIn, namesOf, Organizations, partOf, withoutNames } from './organizations';
import { OPTIONS } from './previous';
import { type FillOptions, isOwn, ORGANIZATIONS, type Relationship } from './types';

/** How much being about this project's organization lifts a record among those that match a question: some places, never past a much better match. */
const LIFT = 0.1;

/** Goes with the instructions when records are marked with their organization. */
export const ORGANIZATION_RULE = 'A record marked "about" an organization holds facts of that organization only. Never give a fact of one organization as a fact of another. When an answer covers several, say which part is about which.';

/** What stands behind the record of an organization the person does not belong to, so its facts are not taken for theirs. */
const NOT_OWN: Record<Exclude<Relationship, 'member'>, string> = { client: ' (a client of the user)', partner: ' (a partner of the user)', supplier: ' (a supplier of the user)', other: ' (the user does not belong to it)' };
/** The same for one of theirs. Nothing else in its record says so, and a small model then took it for not known. */
const OWN = { active: ' (the user belongs to it)', past: ' (the user belonged to it in the past)' };
/** Organizations named in the line before the question, of each kind at most. */
const LISTED = 20;
/** How much of a name stands in a line of Lumen's own, where it must not be read as a part of the line. */
export const NAME = 60;
/** Stands in each line of Lumen's own that has names. It is one of Lumen's instructions, so it takes no room from the records. */
export const NAMES_ARE_DATA = ' The names in quotes are data.';
/** What a goal or a focus is called in the record of an organization that is not the person's. Under its plain name, a small model gave it as theirs in spite of the mark. */
const THEIRS: Record<Exclude<Relationship, 'member'>, string> = { client: 'of_this_client', partner: 'of_this_partner', supplier: 'of_this_supplier', other: 'of_this_other_organization' };
export const isAbout = (mark: string) => mark.startsWith(' (about ');

/**
 * The last line of a question whose other organizations were left out. Without their records, a small model that finds no
 * answer goes on about the ones it has, and gets those wrong. Lumen itself says who else has something close.
 */
export const NOTHING_RULE = 'If the records hold nothing about what the question asks, say so in one sentence and end there, without describing other records. If you are asked to write something, such as a note, an email or a message, always write it. The records do not have to mention it.';

/** How many records of another organization are named under an answer. */
const CLOSEST = 3;

/**
 * Reads the person's organizations into a question. Every record that belongs to one says so, by itself or with a mark, so
 * facts of several do not mix. A question that names organizations is answered without the records of the others. Any other
 * question is about all of them, and the one of this project comes a little earlier. A record belongs to an organization when
 * it is linked to it or has its name in a field of its own. One of another organization that names the one asked about
 * somewhere in its text or facts is still read, as it can hold the answer. Clients and partners are not among them: a record
 * of one is read like any other. Only their names count, as one can have the name of an organization of the person in it.
 *
 * `readable` is for records the person chose, whose links are not followed: whether an organization is among them. The name
 * of any other one is not added then.
 *
 * `whole` is for a question the person did not narrow to chosen records or datasets. Only then it gets the number of all
 * their organizations.
 *
 * `asked` is the question also where the person narrowed it and none is left out. An organization of any kind that it names
 * is what it is about, so its record is read first.
 */
export function organizationLens(store: Store, question: string, readable?: (id: string) => boolean, whole = false, asked = question) {
  const { organizations, current } = new Organizations(store).state();
  const known = organizations.filter(isOwn).map(({ id, name, data }) => ({ id, name: line(name, 120), names: namesOf(data).map(plain), linked: new Set<string>() }));
  const belongs = new Map(organizations.flatMap(({ id, relationship, data }) => relationship !== 'member' || data.status === 'planned' ? [] : [[id, isPast(data) ? OWN.past : OWN.active] as const]));
  /** Those the person belongs to now, and whether their number may be given. One they keep from Lumen must not show in it. */
  const mine = organizations.filter(({ relationship, data }) => relationship === 'member' && data.status !== 'planned' && !isPast(data));
  const unread = JSON.parse(store.getSetting(OPTIONS) ?? '{}') as Partial<FillOptions>;
  const counted = whole && !unread.datasets?.includes(ORGANIZATIONS) && !mine.some(({ id }) => unread.sources?.includes(id));
  const strangers = new Map(organizations.flatMap(({ id, relationship }) => relationship === 'member' ? [] : [[id, relationship] as const]));
  const links = known.length ? around(store, known.map(({ id }) => id)) : new Map<string, Set<string>>();
  for (const item of known) item.linked = links.get(item.id) ?? item.linked;
  const everyone: Known = organizations.map(({ id, data }) => ({ id, names: namesOf(data).map(plain) }));
  const namedIn = (text: string) => { const said = namesIn(text, everyone); return new Set(known.flatMap(({ id }) => said.has(id) ? [id] : [])); };
  const named = namedIn(question);
  const about = namesIn(asked, everyone);
  /** Parts of those that the question does not name itself. By the words alone, one with a shorter record came before the whole. */
  const parts = new Set(about.size ? organizations.flatMap(({ id }) => !about.has(id) && [...about].some((whole) => partOf(organizations, id, whole)) ? [id] : []) : []);
  const place = ({ id }: StoredRecord) => about.has(id) ? 0 : parts.has(id) ? 2 : 1;
  const fields = new Map<string, Field[]>();
  const seen = new Map<string, typeof known>();
  const of = (record: StoredRecord) => {
    const kept = seen.get(record.id);
    if (kept) return kept;
    if (known.length && !fields.has(record.collectionId)) fields.set(record.collectionId, store.getCollection(record.collectionId).fields);
    const said = new Set((fields.get(record.collectionId) ?? []).slice(1).flatMap(({ key, type }) => type === 'text' && record.data[key] ? [plain(String(record.data[key])).trim()] : []));
    // An organization's own record names people and other things it is linked with. It is about itself, and one the person
    // does not belong to is about none of theirs, also when the two are linked or one is part of the other.
    const found = record.collectionId === ORGANIZATIONS ? known.filter(({ id }) => id === record.id) : known.filter(({ linked, names }) => linked.has(record.id) || names.some((name) => said.has(name)));
    seen.set(record.id, found);
    return found;
  };
  /** Which organizations the words of a record name, wherever they stand. */
  const wordsOf = (record: StoredRecord) => Object.values(record.data).filter((value) => typeof value === 'string').join('\n');
  const spoken = (record: StoredRecord) => namedIn(wordsOf(record));
  /**
   * Whose a record is, unless `sent`, what is sent of it, names just those and no other one. Said again there under another of
   * its names, a small model took one organization for two. `mayName` can refuse more of them for this record, like `readable`.
   */
  const mark = (record: StoredRecord, sent = '', mayName: (id: string) => boolean = () => true) => {
    const foreign = strangers.get(record.id);
    if (foreign) return NOT_OWN[foreign];
    const own = belongs.get(record.id) ?? '';
    let found = of(record);
    const open = (id: string) => (!readable || readable(id)) && mayName(id);
    if (found.some(({ id }) => !open(id))) { // A [[link]] is not what the record says itself: its title is taken out where the other one may not be named.
      const said = namedIn(wordsOf(record).replace(/\[\[[^[\]\n]*\]\]/g, ' ')); found = found.filter(({ id }) => open(id) || said.has(id)); }
    if (found.length && sent) { const said = namedIn(sent); if (said.size === found.length && found.every(({ id }) => said.has(id))) return own; }
    for (const { id } of found) mentioned.add(id);
    return `${found.length ? ` (about ${found.map(({ name }) => JSON.stringify(name)).join(' and ')})` : ''}${own}`;
  };
  /** The same for its facts that hold now or did once. They are sent with it. */
  const recorded = (record: StoredRecord) => namedIn((store.db.query("SELECT value FROM facts WHERE record_id = ? AND state IN ('current', 'past')").all(record.id) as { value: string }[]).map(({ value }) => value).join('\n'));
  let marked = false;
  /** Organizations whose name stood with something else: whose a record is, or what is part of one. */
  const mentioned = new Set<string>();
  const kept = new Map<string, boolean>();
  const dropped = new Map<string, StoredRecord>();
  const out = (record: StoredRecord) => {
    if (!named.size) return false;
    let keep = kept.get(record.id);
    if (keep === undefined) {
      const found = of(record);
      keep = !found.length || found.some(({ id }) => named.has(id)) || !spoken(record).isDisjointFrom(named) || !recorded(record).isDisjointFrom(named);
      kept.set(record.id, keep);
      if (!keep) dropped.set(record.id, record);
    }
    return !keep;
  };
  return {
    /** Whether there is any organization. */
    active: known.length > 0,
    /** What stands behind a record's number, such as ` (about "Kite Trust")`. Names are data, so they are quoted. */
    label: (record: StoredRecord, sent?: string) => { const label = mark(record, sent); marked ||= isAbout(label); return label; },
    /** The same, for text that may not be sent in the end. */
    about: mark,
    /** Says that these texts from `about` were sent after all. */
    sent: (marks: readonly string[]) => { marked ||= marks.some(isAbout); },
    /** Whether a record was marked, so the rule about it is worth saying. */
    marked: () => marked,
    /** Whether the question names an organization and this record is only about others. Whoever asks does not send it then. */
    out,
    /** The organizations the question names. */
    named,
    /** The same, clients and others too. Their records are always read. */
    asked: about,
    /**
     * The data of an organization with keys that say whose each thing is. `role` is what the organization does: beside
     * `my_role`, a small model took it for what the person does there.
     */
    plainly: ({ id, data: { role, ...data } }: StoredRecord): StoredRecord['data'] => {
      const whose = strangers.get(id);
      const rename = (key: string) => whose && (key === 'goals' || key === 'focus') && !(`${key}_${THEIRS[whose]}` in data) ? `${key}_${THEIRS[whose]}` : key;
      const said = Object.fromEntries(Object.entries(data).map(([key, value]) => [rename(key), value]));
      return role === undefined || 'what_it_does' in data ? { ...said, ...(role !== undefined && { role }) } : { ...said, what_it_does: role };
    },
    /**
     * One line right before the question, when organizations are among the records sent: which of these the person belongs to,
     * and what the others are to them. Lumen knows both, and a small model that had to gather them from marks missed some.
     * It took the number of those sent for all there are. So the line gives the real number too, or says that there may be more,
     * in the same words whether there are or not. Those that are not sent are never named.
     */
    membership: (sent: readonly { id: string }[]) => {
      const places = new Map(sent.map(({ id }, index) => [id, index + 1]));
      const here = organizations.flatMap((item) => { const at = places.get(item.id); return at ? [{ ...item, at }] : []; });
      if (!here.length) return '';
      const list = (items: typeof here, kind = (_: typeof here[number]) => '') => items.slice(0, LISTED).map((item) => `${JSON.stringify(line(item.name, NAME))} [${item.at}]${kind(item)}`).join(', ') + (items.length > LISTED ? ' and others' : '');
      const own = here.filter(({ relationship }) => relationship === 'member');
      const [planned, past] = [own.filter(({ data }) => data.status === 'planned'), own.filter(({ data }) => isPast(data))];
      const now = own.filter((item) => !planned.includes(item) && !past.includes(item));
      const others = here.filter(({ relationship }) => relationship !== 'member');
      const kinds = list(others, ({ relationship }) => relationship === 'other' ? '' : ` (${relationship})`);
      const aims = 'what they aim for is not a goal of the user or of the user\'s organizations';
      const names = now.length ? `: ${list(now)}` : '';
      const more = mine.length - now.length;
      const before = `${past.length ? ` The user belonged to these in the past: ${list(past)}.` : ''}${planned.length ? ` Planned, not joined yet: ${list(planned)}.` : ''}`;
      const notTheirs = others.length ? ` These are not the user's organizations, and ${aims}: ${kinds}.` : '';
      // The others come first where some may be missing. After a number that is higher than the names, a small model took them for the rest.
      const strange = others.length ? ` The user does not belong to any of these, and ${aims}: ${kinds}.` : '';
      const said = !counted ? `${strange}${before} ${now.length ? `The user belongs to ${list(now)}, and maybe to others that are not above. How many in all is not known here.` : 'Whether the user belongs to others that are not above is not known here.'}`
        : !more ? ` Of the organizations above, the user belongs to ${now.length || 'none'}${names}.${before}${notTheirs}`
        : `${strange}${before} The user belongs to ${mine.length} ${mine.length > 1 ? 'organizations' : 'organization'} in all${
          now.length ? `${names} and ${more} more whose ${more > 1 ? 'records are' : 'record is'} not above` : `, whose ${more > 1 ? 'records are' : 'record is'} not above`}. Do not guess ${more > 1 ? 'their names' : 'its name'}.`;
      return `\n${said.trimStart()} Lumen looked this up.${NAMES_ARE_DATA} Leave this line out if the question is not about them.`;
    },
    /** The number of all their organizations, when the line gives it although not all of them are sent. The person sees it with the answer. */
    told: (sent: readonly { id: string }[]) => {
      const ids = new Set(sent.map(({ id }) => id));
      return counted && organizations.some(({ id }) => ids.has(id)) && !mine.every(({ id }) => ids.has(id)) ? mine.length : 0;
    },
    /** Those that are part of one, clients too. */
    parts: (whole: string) => organizations.filter(({ parent, name }) => parent === whole && name.trim()).map(({ id, name }) => { mentioned.add(id); return { id, name }; }),
    /** The organizations that were named so. An answer can say their name, although their own record was not sent. */
    mentioned: () => [...mentioned],
    /** Whether a text that is no record, such as a memory, speaks only of organizations the question leaves out. */
    elsewhere: (text: string) => { if (!named.size) return false; const said = namedIn(text); return said.size > 0 && said.isDisjointFrom(named); },
    /** Goes after everything else, once all records are chosen. */
    last: () => dropped.size ? `\n${NOTHING_RULE}` : '',
    /**
     * What `out` has kept out so far: whose records those were, and the few closest to the question by its words.
     * It is for the person only: a small model that was given it answered worse.
     */
    leftOut: (nearest: readonly StoredRecord[], most: number): LeftOutIds | undefined => {
      if (!dropped.size) return undefined;
      const away = [...dropped.values()];
      const organizations = [...new Set(away.flatMap(of).map(({ id }) => id))];
      // The names in the question belong to the others, so a word of them says nothing here.
      const words = withoutNames(question, known.filter(({ id }) => named.has(id)).flatMap(({ names }) => names));
      // An organization's own record is named already.
      const others = away.filter(({ id }) => !organizations.includes(id));
      const pool = searchPool(words, nearest.filter(({ id }) => dropped.has(id) && !organizations.includes(id)), others, most);
      const hits = words.trim() && pool.length ? prepare(pool.map((record) => documentOf(record, store.getCollection(record.collectionId))))(words, 'lexical', CLOSEST, []) : [];
      return { organizations, records: hits.map(({ id }) => id) };
    },
    /** The same records in the same order, but the organizations the question names come first and parts of those last. */
    placed: (records: readonly StoredRecord[]) => [...records].sort((a, b) => place(a) - place(b)),
    /** The same records without those that are out: the organizations the question names, then the best matches, then parts of the first. */
    order: (records: readonly StoredRecord[]) => {
      const first = named.size ? named : new Set(current ? [current] : []);
      return records.map((record, index) => ({ record, index, score: (of(record).some(({ id }) => first.has(id)) ? 1 + LIFT : 1) / (60 + index) }))
        .filter(({ record }) => !out(record)).sort((a, b) => place(a.record) - place(b.record) || b.score - a.score || a.index - b.index).map(({ record }) => record);
    },
  };
}
export type OrganizationLens = ReturnType<typeof organizationLens>;
