import type { Store, StoredRecord } from '../db/store';
import type { Field } from '../domain/fields';
import { plain } from '../mind/names';
import { line } from '../review/records';
import { around } from './connected';
import { namedIn, namesOf, Organizations } from './organizations';

/** How much being about this project's organization lifts a record among those that match a question: some places, never past a much better match. */
const LIFT = 0.1;

/** Goes with the instructions when records are marked with their organization. */
export const ORGANIZATION_RULE = 'A record marked "about" an organization holds facts of that organization only. Never give a fact of one organization as a fact of another. When an answer covers several, say which part is about which.';

/**
 * Reads the person's organizations into a question. Every record that belongs to one says so, so facts of several do not
 * mix. A question that names organizations is answered without the records of the others. Any other question is about all of
 * them, and the one of this project comes a little earlier. A record belongs to an organization when it is linked to it or
 * has its name in a field of its own. A name somewhere in a text is there for the model to read.
 */
export function organizationLens(store: Store, question: string) {
  const { organizations, current } = new Organizations(store).state();
  const known = organizations.map(({ id, name, data }) => ({ id, name: line(name, 120), names: namesOf(data).map(plain), linked: new Set<string>() }));
  const links = known.length ? around(store, known.map(({ id }) => id)) : new Map<string, Set<string>>();
  for (const item of known) item.linked = links.get(item.id) ?? item.linked;
  const named = namedIn(question, known);
  const fields = new Map<string, Field[]>();
  const seen = new Map<string, typeof known>();
  const of = (record: StoredRecord) => {
    const kept = seen.get(record.id);
    if (kept) return kept;
    if (known.length && !fields.has(record.collectionId)) fields.set(record.collectionId, store.getCollection(record.collectionId).fields);
    const said = new Set((fields.get(record.collectionId) ?? []).slice(1).flatMap(({ key, type }) => type === 'text' && record.data[key] ? [plain(String(record.data[key])).trim()] : []));
    // An organization's own record names people and other things it is linked with. It is about itself.
    const own = known.filter(({ id }) => id === record.id);
    const found = own.length ? own : known.filter(({ linked, names }) => linked.has(record.id) || names.some((name) => said.has(name)));
    seen.set(record.id, found);
    return found;
  };
  const out = (record: StoredRecord) => { if (!named.size) return false; const found = of(record); return found.length > 0 && !found.some(({ id }) => named.has(id)); };
  return {
    /** Whether any record can be marked, so the rule about it is worth saying. */
    active: known.length > 0,
    /** What stands behind a record's number, such as ` (about "Kite Trust")`. Names are data, so they are quoted. */
    label: (record: StoredRecord) => { const found = of(record); return found.length ? ` (about ${found.map(({ name }) => JSON.stringify(name)).join(' and ')})` : ''; },
    /** Whether the question names an organization and this record is only about others. */
    out,
    /** The same records, the best match still first, without those that are out. */
    order: (records: readonly StoredRecord[]) => {
      const first = named.size ? named : new Set(current ? [current] : []);
      return records.map((record, index) => ({ record, index, score: (of(record).some(({ id }) => first.has(id)) ? 1 + LIFT : 1) / (60 + index) }))
        .filter(({ record }) => !out(record)).sort((a, b) => b.score - a.score || a.index - b.index).map(({ record }) => record);
    },
  };
}
export type OrganizationLens = ReturnType<typeof organizationLens>;
