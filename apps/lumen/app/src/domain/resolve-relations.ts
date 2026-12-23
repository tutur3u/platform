import type { Field } from './fields';

interface NamedRecord {
  id: string;
  title: string;
}

export interface UnresolvedRelation {
  row: number;
  field: string;
  value: string;
}

const MAX_UNRESOLVED = 200;
const titleKey = (title: string) => title.trim().normalize().toLowerCase();

/** Candidates arrive oldest first. A live id wins even if another record uses it as a title. */
export function relationMatcher(records: readonly NamedRecord[]) {
  const ids = new Set<string>();
  const titles = new Map<string, string>();
  for (const { id, title } of records) {
    ids.add(id);
    const key = titleKey(title);
    if (key && !titles.has(key)) titles.set(key, id);
  }
  return (value: string): string | undefined => ids.has(value) ? value : titles.get(titleKey(value));
}

/** Resolve CSV cells without mutating the original rows. Row offsets are zero-based. */
export function resolveRelations(
  fields: readonly Field[],
  items: readonly unknown[],
  titlesInOrder: (target: string) => readonly NamedRecord[]
) {
  const relations = fields.filter((field) => field.type === 'relation');
  const matchers = new Map<string, ReturnType<typeof relationMatcher>>();
  const unresolved: UnresolvedRelation[] = [];
  const records = items.map((item, row) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !relations.length) return item;
    const record = { ...item } as Record<string, unknown>;
    for (const field of relations) {
      const raw = record[field.key];
      const values = typeof raw === 'string' ? raw.split(',') : Array.isArray(raw) ? raw : undefined;
      if (!values?.length) continue;
      const target = field.target ?? '';
      let match = matchers.get(target);
      if (!match) {
        match = relationMatcher(titlesInOrder(target));
        matchers.set(target, match);
      }
      const ids: string[] = [];
      // A title can have a comma in it, so the whole text is looked up before its parts.
      const only = typeof raw === 'string' && values.length > 1 ? match(raw.trim()) : undefined;
      for (const part of only ? [only] : values) {
        const value = typeof part === 'string' ? part.trim() : '';
        if (!value) continue;
        const id = match(value);
        if (id) ids.push(id);
        else if (unresolved.length < MAX_UNRESOLVED) unresolved.push({ row, field: field.key, value });
      }
      record[field.key] = ids;
    }
    return record;
  });
  return { records, unresolved };
}
