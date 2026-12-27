import type { Store } from '../db/store';
import { plainText } from '../domain/same-text';

/** `[[Title]]` or `[[Title|shown text]]`, as `domain/wikilinks` reads it, also where the text stands in JSON. */
const LINK = /\[\[((?:\\.|[^[\]\n|\\]){1,400})(?:\|[^[\]\n]{0,400})?\]\]/g;
/** One that was cut where a part of a text ends, also between its closing brackets, and what is left of one where a part begins. */
const CUT = /\[\[((?:\\.|[^[\]\n|"\\…]){1,400})(?:\|(?:\\.|[^[\]\n"\\…]){0,400})?\]?(?=\s*(?:["…\n]|$))/g;
const REST = /(?<="excerpt":")(?:\\.|[^[\]"\\]){0,400}\]\]/g;
/** What stands in its place. It does not say that there was a record. */
const GONE = '…';

/** Whether a text has these words as whole ones: "Lan" does not stand in "planned". Both are in the form of `plainText`. */
const says = (text: string, words: string) => text.includes(words)
  && new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])${words.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}(?![\\p{L}\\p{N}\\p{M}])`, 'u').test(text);

const written = (label: string) => { try { return JSON.parse(`"${label}"`) as string; } catch { return label; } };

/**
 * Takes the titles of records outside of these datasets out of what a limited chat sends. A record that links to one with
 * [[Title]] has that title in its own text. `own` are the person's words, which stay. The same name without brackets is
 * ordinary text of the chosen record, and nobody can tell it from any other word. Instead of datasets, a chat about chosen
 * records says of each record whether it is inside.
 */
export function withoutOutside(store: Store, datasets: readonly string[] | ((record: { id: string }) => boolean), own: string) {
  const within = typeof datasets === 'function' ? undefined : new Set(datasets);
  const inside = (id: string, dataset: string) => within ? within.has(dataset) : (datasets as (record: { id: string }) => boolean)({ id });
  const said = plainText(own);
  let known: { away: Set<string>; here: Set<string> } | undefined;
  const links = () => {
    if (known) return known;
    known = { away: new Set(), here: new Set() };
    // A link keeps its record when that gets another title, so its words are the ones to look for.
    for (const { label, id, dataset } of store.db.query(`SELECT DISTINCT l.label, r.id, r.collection_id AS dataset FROM links l
      JOIN records r ON r.id = l.target_id WHERE l.label != l.target_id`).all() as { label: string; id: string; dataset: string }[]) known[inside(id, dataset) ? 'here' : 'away'].add(plainText(label.trim()));
    // An older version of a text goes along with what changed, and its links may be gone since. The word of a connection is no
    // title. That one led to a record of these datasets is no reason to keep a name that belongs to one outside by now.
    for (const { label, id, dataset } of store.db.query(`SELECT DISTINCT v.label, r.id, r.collection_id AS dataset FROM link_versions v
      JOIN records r ON r.id = v.target_id WHERE v.label != v.target_id AND v.field != '~' || v.label`).all() as { label: string; id: string; dataset: string }[]) if (!inside(id, dataset)) known.away.add(plainText(label.trim()));
    return known;
  };
  const asked = new Map<string, boolean>();
  const away = (label: string) => {
    const name = plainText(written(label).trim());
    if (!name || says(said, name)) return false;
    let found = asked.get(name);
    if (found === undefined) {
      const { away, here } = links();
      // Facts and very long texts have links that are not kept as links.
      found = away.has(name) || (!here.has(name) && store.links.titles(name, undefined, 50).some((record) => plainText(record.title.trim()) === name && !inside(record.id, record.collectionId)));
      asked.set(name, found);
    }
    return found;
  };
  const begins = (label: string) => {
    const start = plainText(written(label).trim());
    if (!start || says(said, start)) return false;
    return away(label) || [...links().away].some((name) => name.startsWith(start) && !says(said, name));
  };
  return (text: string) => !text.includes('[[') && !text.includes(']]') ? text
    : text.replace(REST, GONE).replace(LINK, (whole, label: string) => away(label) ? GONE : whole).replace(CUT, (whole, label: string) => begins(label) ? GONE : whole);
}

interface Request { evidence: string; messages: { role: 'user' | 'assistant'; content: string }[]; heads: number[]; numberOf: (id: string) => number | undefined }
/**
 * A request in which no text gives the title of a record outside of the datasets of the chat. Where the chat has none of
 * these limits but others, what was tagged from outside (`apart`) still brings nothing else, so only its own lines change.
 */
export function sayOnlyInside<T extends Request>(store: Store, made: T, { within, apart, inScope, own }: { within?: readonly string[]; apart: ReadonlySet<string>; inScope: (id: string) => boolean; own: string }): T {
  if (!within && !apart.size) return made;
  const clean = withoutOutside(store, within ?? (({ id }) => inScope(id)), own);
  const lines = new Set([...apart].flatMap((id) => made.numberOf(id) ?? []));
  const cleaned = within ? clean : (text: string) => text.split('\n').map((line) => lines.has(Number(/^\[(\d+)\]/.exec(line)?.[1])) ? clean(line) : line).join('\n');
  const heads = made.messages.map(({ content }, at) => cleaned(content.slice(0, made.heads[at])));
  return { ...made, evidence: cleaned(made.evidence), heads: heads.map((head) => head.length),
    messages: made.messages.map((message, at) => ({ ...message, content: heads[at]! + cleaned(message.content.slice(made.heads[at])) })) };
}
