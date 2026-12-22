import type { Collection, Field, RecordData, RecordValue, StoredRecord } from '../types';

/** The field that holds comma-separated tags, if the collection has one. */
export function tagField(fields: Field[]): Field | undefined {
  return fields.find((field) => field.type === 'text' && (field.key === 'tags' || /^tags?$/i.test(field.label)));
}

export function splitTags(value: RecordValue | undefined): string[] {
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map((part) => part.trim())
    .filter((tag, index, all) => tag && all.findIndex((other) => other.toLowerCase() === tag.toLowerCase()) === index);
}

export function joinTags(tags: string[]) {
  return tags.join(', ');
}

export function hasTag(record: StoredRecord, field: Field | undefined, tag: string) {
  if (!field) return false;
  return splitTags(record.data[field.key]).some((item) => item.toLowerCase() === tag.toLowerCase());
}

/** Adds tags to a record's data without repeating one it already has. */
export function withTags(data: RecordData, field: Field, add: string[]): RecordData {
  const tags = splitTags(data[field.key]);
  for (const tag of add) if (!tags.some((item) => item.toLowerCase() === tag.toLowerCase())) tags.push(tag);
  return { ...data, [field.key]: joinTags(tags) || null };
}

export type TaskStatus = 'open' | 'overdue' | 'done';

/** A collection is treated as tasks when it has a yes/no "done" field. */
export function taskFields(fields: Field[]) {
  const done = fields.find((field) => field.type === 'boolean' && field.key === 'done');
  const due = fields.find((field) => field.type === 'date' && /due/.test(field.key));
  return done ? { done, due } : null;
}

export function taskStatus(data: RecordData, fields: NonNullable<ReturnType<typeof taskFields>>, today: string): TaskStatus {
  if (data[fields.done.key] === true) return 'done';
  const due = fields.due ? data[fields.due.key] : null;
  return typeof due === 'string' && due < today ? 'overdue' : 'open';
}

export const todayIso = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

/** A value as plain text: yes/no for booleans, empty for nothing. */
export function plainValue(field: Field, value: RecordValue | undefined, yesNo: [string, string] = ['Yes', 'No']) {
  if (field.type === 'boolean') return value ? yesNo[0] : yesNo[1];
  return value === null || value === undefined ? '' : String(value);
}

export type CopyFormat = 'markdown' | 'json' | 'text';

/** Records as Markdown (one section each), JSON (an array of objects keyed by label) or plain text. */
export function formatRecords(collection: Pick<Collection, 'fields'>, records: RecordData[], format: CopyFormat, label = (field: Field) => field.label) {
  const [title, ...rest] = collection.fields;
  if (format === 'json') {
    const items = records.map((data) =>
      Object.fromEntries(collection.fields.map((field) => [label(field), data[field.key] ?? null]))
    );
    return JSON.stringify(items.length === 1 ? items[0] : items, null, 2);
  }
  return records
    .map((data) => {
      const heading = title ? plainValue(title, data[title.key]) : '';
      const lines = rest
        .map((field) => [field, plainValue(field, data[field.key])] as const)
        .filter(([field, text]) => text !== '' || field.type === 'boolean');
      if (format === 'markdown') {
        const body = lines.map(([field, text]) =>
          field.type === 'longtext' ? `\n${text}\n` : `- **${label(field)}:** ${text}`
        );
        return [`## ${heading}`, ...body].join('\n');
      }
      return [heading, ...lines.map(([field, text]) => `${label(field)}: ${text}`)].join('\n');
    })
    .join(format === 'markdown' ? '\n\n' : '\n\n');
}

/**
 * Moves values between collections by field: a target field takes the source field the
 * mapping names, converted where the types differ; values that do not fit are left empty.
 */
export function convertRecord(
  source: RecordData,
  from: Field[],
  to: Field[],
  mapping: Record<string, string | null>,
  options: { relationText?: boolean } = {}
): RecordData {
  const out: RecordData = {};
  for (const target of to) {
    const sourceKey = mapping[target.key];
    const field = from.find((item) => item.key === sourceKey);
    out[target.key] = field ? convertValue(source[field.key] ?? null, field, target, options) : null;
  }
  return out;
}

function convertValue(value: RecordValue, from: Field, to: Field, options: { relationText?: boolean }): RecordValue {
  if (value === null) return to.type === 'boolean' ? false : null;
  switch (to.type) {
    case 'relation': {
      // Ids only make sense for the same target collection.
      if (from.type === 'relation') return from.target === to.target ? value : null;
      // Imported text holds titles or ids, separated by commas or semicolons; the server matches them.
      if (!options.relationText) return null;
      const parts = String(value).split(/[,;]/).map((part) => part.trim()).filter(Boolean);
      return parts.length ? [...new Set(parts)].join(',') : null;
    }
    case 'boolean':
      return value === true || (typeof value === 'string' && /^(true|yes|done|1)$/i.test(value.trim()));
    case 'number': {
      const number = typeof value === 'number' ? value : Number(String(value).trim());
      return Number.isFinite(number) ? number : null;
    }
    case 'date':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
    case 'choice': {
      const text = String(value).trim().toLowerCase();
      return to.options?.find((option) => option.toLowerCase() === text) ?? null;
    }
    default: {
      const text = from.type === 'boolean' ? (value ? 'yes' : 'no') : String(value);
      return text.slice(0, to.type === 'longtext' ? 20_000 : 2_000);
    }
  }
}

/** A starting mapping: same key, else same label, else same type for the first field. */
export function guessMapping(from: Field[], to: Field[]): Record<string, string | null> {
  const used = new Set<string>();
  const mapping: Record<string, string | null> = {};
  for (const target of to) {
    const match =
      from.find((field) => field.key === target.key && !used.has(field.key)) ??
      from.find((field) => field.label.toLowerCase() === target.label.toLowerCase() && !used.has(field.key)) ??
      (target === to[0] ? from[0] : undefined) ??
      (target.type === 'longtext' ? from.find((field) => field.type === 'longtext' && !used.has(field.key)) : undefined);
    mapping[target.key] = match?.key ?? null;
    if (match) used.add(match.key);
  }
  return mapping;
}
