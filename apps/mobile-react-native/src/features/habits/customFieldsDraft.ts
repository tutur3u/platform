import { finalizeFieldKey } from './habitFieldDrafts';
import type { HabitFieldDraft } from './partsTypes';

export interface CustomFieldsEditorDraft {
  readonly primaryMetricKey: string;
  readonly fields: readonly HabitFieldDraft[];
}

export const EMPTY_DRAFT: CustomFieldsEditorDraft = {
  primaryMetricKey: '',
  fields: [],
};

export function draftsEqual(
  a: CustomFieldsEditorDraft,
  b: CustomFieldsEditorDraft
): boolean {
  if (a.primaryMetricKey !== b.primaryMetricKey) return false;
  if (a.fields.length !== b.fields.length) return false;
  for (let i = 0; i < a.fields.length; i += 1) {
    const left = a.fields[i];
    const right = b.fields[i];
    if (!left || !right) return false;
    if (
      left.label !== right.label ||
      left.key !== right.key ||
      left.type !== right.type ||
      left.unit !== right.unit ||
      left.required !== right.required ||
      left.optionsText !== right.optionsText
    ) {
      return false;
    }
  }
  return true;
}

export function mergeUntouchedCustomFieldsDraft(
  current: CustomFieldsEditorDraft,
  incoming: CustomFieldsEditorDraft,
  touched: ReadonlySet<string>
): CustomFieldsEditorDraft {
  const nextPrimary = touched.has('primaryMetricKey')
    ? current.primaryMetricKey
    : incoming.primaryMetricKey;

  if (touched.has('fieldsStructure')) {
    return { primaryMetricKey: nextPrimary, fields: current.fields };
  }

  const byKey = new Map<string, HabitFieldDraft>();
  for (const existing of current.fields) {
    byKey.set(existing.originalKey ?? existing.id, existing);
  }

  const mergedFields = incoming.fields.map((incField) => {
    const token = incField.originalKey ?? incField.id;
    const prev = byKey.get(token);
    if (!prev) return incField;
    return {
      ...incField,
      label: touched.has(`${token}:label`) ? prev.label : incField.label,
      key: touched.has(`${token}:key`) ? prev.key : incField.key,
      manualKey: touched.has(`${token}:key`)
        ? prev.manualKey
        : incField.manualKey,
      type: touched.has(`${token}:type`) ? prev.type : incField.type,
      unit: touched.has(`${token}:unit`) ? prev.unit : incField.unit,
      required: touched.has(`${token}:required`)
        ? prev.required
        : incField.required,
      optionsText: touched.has(`${token}:optionsText`)
        ? prev.optionsText
        : incField.optionsText,
    };
  });

  return { primaryMetricKey: nextPrimary, fields: mergedFields };
}

/**
 * The field the habit counts. Two fields can share a key while one is being
 * typed, so a field that was the main one stays it, as `knownId`.
 */
export function mainFieldOf(
  { fields, primaryMetricKey }: CustomFieldsEditorDraft,
  knownId: string | null
): HabitFieldDraft | null {
  const main = finalizeFieldKey(primaryMetricKey);
  return (
    fields.find(({ id }) => id === knownId) ??
    fields.find(({ key }) => finalizeFieldKey(key) === main) ??
    null
  );
}

/** The main metric moves along only with the key of its own field. */
export function withFieldAt(
  current: CustomFieldsEditorDraft,
  index: number,
  field: HabitFieldDraft,
  mainId: string | null
): CustomFieldsEditorDraft {
  const fields = current.fields.map((item, at) =>
    at === index ? field : item
  );
  const key = finalizeFieldKey(field.key);
  const isMain = mainId === null || field.id === mainId;
  return {
    primaryMetricKey: isMain && key ? key : current.primaryMetricKey,
    fields,
  };
}
