import { type Field, LIMITS, type RecordData, relationIds, type RecordValue } from './fields';
import { sameText } from './same-text';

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
      return /^(true|yes|done|1)$/i.test(String(value).trim());
    case 'number': {
      // An empty text is no number, although JavaScript reads it as 0.
      if (typeof value === 'string' && !value.trim()) return null;
      const number = typeof value === 'number' ? value : Number(String(value).trim());
      return Number.isFinite(number) ? number : null;
    }
    case 'date':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
    case 'choice': {
      const text = String(value).trim();
      return to.options?.find((option) => sameText(option, text)) ?? null;
    }
    default: {
      const text = from.type === 'boolean' ? (value ? 'yes' : 'no') : String(value);
      return text.slice(0, LIMITS[to.type]);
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
      from.find((field) => sameText(field.label, target.label) && !used.has(field.key)) ??
      (target === to[0] ? from[0] : undefined) ??
      (target.type === 'longtext' ? from.find((field) => field.type === 'longtext' && !used.has(field.key)) : undefined);
    mapping[target.key] = match?.key ?? null;
    if (match) used.add(match.key);
  }
  return mapping;
}

/** What a conversion makes of one record, with nothing left behind. */
export interface WholeRecord {
  /** The values of the target collection's fields. */
  data: RecordData;
  /** Values without a place there: hidden, but kept with the record like the values of a removed field. */
  extra: RecordData;
  /** Links to records that become direct links, because the target has no field for them. */
  links: { field: Field; ids: string[] }[];
  /** Keys of source fields whose value was written at the end of the long text. */
  written: string[];
  /** Keys of source fields whose value is among `extra`. */
  hidden: string[];
}

export interface ConvertOptions {
  /** Names of the source fields in the person's language. */
  labels?: Record<string, string>;
  /** Records that go away with this conversion, so no field can keep pointing at them. */
  leaving?: ReadonlySet<string>;
}

/** Whether a mapped value arrived in full, rather than shortened, read differently or left out. */
export function arrived(value: RecordValue, to: Field, result: RecordValue): boolean {
  if (result === null) return false;
  const text = String(value).trim();
  switch (to.type) {
    case 'boolean': return typeof value === 'boolean' || /^(true|yes|done|1|false|no|0)$/i.test(text);
    // A leading zero or plus, and digits after the fifteenth, do not survive as a number.
    case 'number': return typeof value === 'number' || !(/^\+|^-?0\d/.test(text) || text.replace(/e.*$/i, '').replace(/\D/g, '').replace(/^0+/, '').length > 15);
    case 'text': case 'longtext': return typeof value === 'boolean' || String(result).trim() === text;
    default: return true;
  }
}

/** The long text that takes values without a field of their own. */
export const restField = (to: Field[]) => to.find((field) => field.type === 'longtext');

/**
 * Converts one record and keeps every value: one that no field takes, or takes only in part, is added
 * to the long text under its name. Without a long text, or when it is full, it stays hidden in the record.
 */
export function convertWhole(source: RecordData, from: Field[], to: Field[], mapping: Record<string, string | null>, options: ConvertOptions = {}): WholeRecord {
  const mapped = convertRecord(source, from, to, mapping);
  const data = { ...mapped };
  const extra: RecordData = {};
  const links: WholeRecord['links'] = [];
  const written: string[] = [];
  const hidden: string[] = [];
  const rest = restField(to);
  const taken = new Set(to.map((field) => field.key));
  const hide = (key: string, value: RecordValue) => {
    let free = key;
    for (let n = 2; taken.has(free); n += 1) free = `${key.slice(0, 36)}_${n}`;
    taken.add(free);
    extra[free] = value;
  };
  // Before any value is written: ids mean nothing as text, so what a relation cannot fill is empty, and
  // the long text is then free for the values below.
  for (const field of from) if (field.type === 'relation') for (const item of to) {
    if (mapping[item.key] !== field.key || (item.type === 'relation' && item.target === field.target)) continue;
    data[item.key] = item.type === 'boolean' ? false : null;
  }
  for (const field of from) {
    const value = source[field.key];
    if (value === null || value === undefined || value === '' || value === false) continue;
    const targets = to.filter((item) => mapping[item.key] === field.key);
    if (field.type === 'relation') {
      const ids = relationIds(value);
      const kept = targets.filter((item) => item.type === 'relation' && item.target === field.target);
      const staying = ids.filter((id) => !options.leaving?.has(id));
      for (const item of kept) data[item.key] = staying.join(',') || null;
      const loose = kept.length ? ids.filter((id) => options.leaving?.has(id)) : ids;
      if (loose.length) links.push({ field, ids: loose });
      continue;
    }
    if (targets.some((item) => arrived(value, item, mapped[item.key] ?? null))) continue;
    const label = (options.labels?.[field.key] || field.label).replace(/\s+/g, ' ').trim();
    const line = `${label}:${field.type === 'longtext' ? '\n' : ' '}${value === true ? 'yes' : value}`;
    const before = rest && data[rest.key];
    const text = before ? `${before}${written.length && field.type !== 'longtext' ? '\n' : '\n\n'}${line}` : line;
    if (rest && text.length <= LIMITS.longtext) {
      data[rest.key] = text;
      written.push(field.key);
    } else {
      hide(field.key, value);
      hidden.push(field.key);
    }
  }
  // Values of fields the source collection no longer has stay hidden, as they were.
  const known = new Set(from.map((field) => field.key));
  for (const [key, value] of Object.entries(source)) if (!known.has(key) && value !== null) hide(key, value);
  return { data, extra, links, written, hidden };
}
