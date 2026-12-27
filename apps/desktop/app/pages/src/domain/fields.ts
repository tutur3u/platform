import { z } from 'zod';
import { LumenError } from '../errors';
import { FIELD_TYPES } from './field-types';

export { FIELD_TYPES };
export type FieldType = (typeof FIELD_TYPES)[number];

export const LIMITS = {
  fields: 30,
  text: 2_000,
  longtext: 20_000,
  recordBytes: 64 * 1024,
  records: 20_000,
  collections: 200,
  /** Records one bulk request may create or delete. */
  bulk: 1_000,
  /** Records one relation value may point to. */
  relation: 50,
} as const;

/** Record ids: UUIDs, or the fixed ids of built-in records. */
export const RECORD_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/;

export const fieldSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    label: z.string().trim().min(1).max(80),
    type: z.enum(FIELD_TYPES),
    options: z.array(z.string().trim().min(1).max(80)).min(1).max(30).optional(),
    /** For a relation: the collection its records link to. */
    target: z.string().regex(RECORD_ID).optional(),
  })
  .refine((field) => field.type !== 'choice' || Boolean(field.options?.length), {
    message: 'A choice field needs options',
  })
  .refine((field) => field.type !== 'relation' || Boolean(field.target), {
    message: 'A relation field needs a collection to link to',
  });

export const fieldsSchema = z
  .array(fieldSchema)
  .min(1)
  .max(LIMITS.fields)
  .refine(
    (fields) => new Set(fields.map((field) => field.key)).size === fields.length,
    { message: 'Field keys must be unique' }
  )
  .refine((fields) => fields[0]?.type !== 'relation', { message: 'The first field names each record and cannot be a relation' });

export type Field = z.infer<typeof fieldSchema>;
export type RecordValue = string | number | boolean | null;
export type RecordData = Record<string, RecordValue>;

/** Empty text, a missing value and null all mean that nothing was entered. */
export const sameValue = (a: RecordValue | undefined, b: RecordValue | undefined) => String(a ?? '') === String(b ?? '');

function invalid(field: Field, why: string): never {
  throw new LumenError('invalid_record', 400, `${field.label}: ${why}`);
}

function isDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

function parseValue(field: Field, raw: unknown): RecordValue {
  if (field.type === 'boolean') {
    if (raw === true || raw === 'true') return true;
    if (raw === false || raw === 'false' || raw === null || raw === undefined || raw === '') {
      return false;
    }
    return invalid(field, 'expected yes or no');
  }
  if (raw === null || raw === undefined) return null;
  if (field.type === 'relation') return parseRelation(field, raw);
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    return invalid(field, 'unsupported value');
  }
  const text = String(raw).trim();
  if (text === '') return null;

  switch (field.type) {
    case 'number': {
      const number = Number(text);
      return Number.isFinite(number) ? number : invalid(field, 'expected a number');
    }
    case 'date':
      return isDate(text) ? text : invalid(field, 'expected a date as YYYY-MM-DD');
    case 'choice':
      return field.options?.includes(text) ? text : invalid(field, 'not one of the options');
    default:
      return text.length <= LIMITS[field.type] ? text : invalid(field, 'too long');
  }
}

/**
 * A relation value: record ids, given as a list or comma-separated, stored as one
 * comma-separated string without repeats. Whether they exist is checked by the store.
 */
function parseRelation(field: Field, raw: unknown): RecordValue {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : null;
  if (!list) return invalid(field, 'expected record ids');
  const ids: string[] = [];
  for (const item of list) {
    const id = typeof item === 'string' ? item.trim() : '';
    if (!id) continue;
    if (!RECORD_ID.test(id)) return invalid(field, 'not a record id');
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length > LIMITS.relation) return invalid(field, `links to more than ${LIMITS.relation} records`);
  return ids.length ? ids.join(',') : null;
}

/** The ids a relation value holds. */
export function relationIds(value: RecordValue | undefined): string[] {
  return typeof value === 'string' && value ? value.split(',') : [];
}

/** Whether a stored value does not fit its field, as after another type or other choices for the field. */
export function misfit(field: Field, value: RecordValue | undefined): boolean {
  if (value === null || value === undefined || value === '') return false;
  try { parseValue(field, value); return false; } catch { return true; }
}

/**
 * Validates untrusted input (user or model) against a collection's fields.
 * Unknown keys are dropped. The first field names the record and is required.
 */
export function parseRecord(fields: Field[], input: unknown, stored?: RecordData): RecordData {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new LumenError('invalid_record', 400, 'expected an object');
  }
  const source = input as Record<string, unknown>;
  const data: RecordData = {};
  for (const field of fields) {
    const raw = Object.hasOwn(source, field.key) ? source[field.key] : null;
    const before = stored?.[field.key];
    // A value that does not fit its field any more must not stop the others from being saved. It stays until somebody changes it.
    data[field.key] = before !== undefined && before === raw && misfit(field, before) ? before : parseValue(field, raw);
  }
  const title = fields[0];
  if (title && title.type !== 'boolean' && data[title.key] === null) {
    invalid(title, 'is required');
  }
  if (Buffer.byteLength(JSON.stringify(data)) > LIMITS.recordBytes) {
    throw new LumenError('invalid_record', 400, 'record is larger than 64 KiB');
  }
  return data;
}
