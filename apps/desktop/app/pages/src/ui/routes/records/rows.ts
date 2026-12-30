import type {
  Collection,
  Field,
  RecordData,
  RecordValue,
} from '../../types';
import type { Matches, Summary } from './calls';
import type { Draft } from './draft';

/** Spellings with the requested accents first. Keep the engine's order within each group. */
export function found(records: Summary[], result: Matches): Summary[] {
  const ids = new Set(result.ids);
  const exact = new Set(result.exact);
  const first: Summary[] = [];
  const rest: Summary[] = [];
  for (const record of records) {
    if (ids.has(record.id)) (exact.has(record.id) ? first : rest).push(record);
  }
  return first.concat(rest);
}

export function shown(value: RecordValue | undefined, yes: string, no: string) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? yes : no;
  return String(value);
}

/** The ids that a link field holds. */
export const idsIn = (value: RecordValue | undefined): string[] =>
  typeof value === 'string' && value ? value.split(',') : [];

/** What stands in the form: what was typed, or else what the record held. */
export const valueIn = ({ typed, base }: Draft, key: string): RecordValue =>
  (Object.hasOwn(typed, key) ? typed[key] : base[key]) ?? null;

/** A comma is a decimal point where people write one, as in Vietnamese. */
const numberIn = (value: RecordValue): number | null => {
  if (typeof value === 'number') return value;
  const text = String(value ?? '')
    .trim()
    .replace(/^([+-]?\d*),(\d+)$/, '$1.$2');
  return text === '' ? null : Number(text);
};
const cleaned = (field: Field, value: RecordValue): RecordValue => {
  if (field.type === 'number') return numberIn(value);
  if (field.type === 'boolean') return value === true;
  if (typeof value !== 'string') return value;
  return value.trim() === '' ? null : value;
};

type Problem = { field: Field; is: 'isNeeded' | 'noNumber' };
/** Why the form can't be saved yet, in the order of its fields. */
export function problemsIn(collection: Collection, draft: Draft): Problem[] {
  return collection.fields.flatMap((field, at): Problem[] => {
    const value = cleaned(field, valueIn(draft, field.key));
    if (typeof value === 'number' && !Number.isFinite(value))
      return [{ field, is: 'noNumber' }];
    return at === 0 && value === null ? [{ field, is: 'isNeeded' }] : [];
  });
}

/** Only the fields that are another value now, so that nobody else's change is undone. */
export function changesOf(collection: Collection, draft: Draft): RecordData {
  return Object.fromEntries(
    collection.fields
      .filter(({ key }) => Object.hasOwn(draft.typed, key))
      .map((field) => {
        const value = cleaned(field, valueIn(draft, field.key));
        return [field.key, value] as const;
      })
      .filter(
        ([key, value]) =>
          String(value ?? '') !== String(draft.base[key] ?? '')
      )
  );
}
