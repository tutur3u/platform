import type { Collection, Field, RecordData, RecordValue, StoredRecord } from '../types';

export { convertRecord, guessMapping } from '../../domain/convert-record';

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
