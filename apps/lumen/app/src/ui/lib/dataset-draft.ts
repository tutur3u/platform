import { fieldKey } from '../../domain/field-keys';
import type { Field, FieldType } from '../types';

export interface DraftField {
  /** Kept for a field that already exists, so its values stay attached. */
  key?: string;
  label: string;
  type: FieldType;
  options: string;
  /** For a relation: the collection it links to. */
  target: string;
}

export const toDraft = (field: Field): DraftField => ({
  key: field.key,
  label: field.label,
  type: field.type,
  options: field.options?.join(', ') ?? '',
  target: field.target ?? '',
});

/** What the window sends for its rows. `was` is what a dataset that is there had when the window opened: Lumen itself then gives a new field its key. */
export function draftFields(rows: readonly DraftField[], was?: readonly Field[]): (Omit<Field, 'key'> & { key?: string })[] {
  const taken = new Set<string>();
  return rows.map((row) => {
    const key = was ? row.key : fieldKey(row.label, taken);
    if (key) taken.add(key);
    const before = row.key === undefined ? undefined : was?.find((field) => field.key === row.key);
    // A choice can have a comma in it. A row that nobody touched is not taken apart.
    const untouched = before?.options && row.options === toDraft(before).options;
    return {
      ...(key && { key }),
      label: row.label.trim(),
      type: row.type,
      ...(row.type === 'choice' && { options: untouched ? before.options : row.options.split(',').map((option) => option.trim()).filter(Boolean) }),
      ...(row.type === 'relation' && { target: row.target }),
    };
  });
}
