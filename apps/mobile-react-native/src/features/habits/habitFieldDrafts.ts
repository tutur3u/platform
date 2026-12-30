import { formatMessage, type Messages } from '../../l10n';
import {
  slugifyHabitFieldKey,
  type HabitFieldOption,
  type HabitFieldSchema,
  type HabitFieldType,
} from '../../logic/habits';
import type { HabitFieldDraft, HabitFieldSchemaWithExtras } from './partsTypes';

export const MAX_HABIT_CUSTOM_FIELDS = 4;

const KNOWN_FIELD_SCHEMA_KEYS = new Set([
  'key',
  'label',
  'type',
  'unit',
  'required',
  'options',
]);

function extractUnknownFieldProps(
  field: HabitFieldSchemaWithExtras
): Readonly<Record<string, unknown>> | undefined {
  const extras: Record<string, unknown> = {};
  let hasExtras = false;
  for (const [key, value] of Object.entries(field)) {
    if (!KNOWN_FIELD_SCHEMA_KEYS.has(key)) {
      extras[key] = value;
      hasExtras = true;
    }
  }
  return hasExtras ? extras : undefined;
}

export function fieldSchemaToDraft(
  schema: HabitFieldSchemaWithExtras,
  index: number,
  keepKey = false
): HabitFieldDraft {
  return {
    id: `field-${index}-${schema.key}`,
    originalKey: schema.key,
    originalType: schema.type,
    label: schema.label,
    key: schema.key,
    type: schema.type,
    unit: schema.unit ?? '',
    originalUnit: schema.unit ?? '',
    required: schema.required,
    optionsText: schema.options.map(optionLabel).join(', '),
    manualKey: keepKey,
    originalOptions: schema.options,
    unknownFields: extractUnknownFieldProps(schema),
  };
}

const optionLabel = ({ label, value }: HabitFieldOption) => label || value;

export function normalizeSelectOptions(
  optionsText: string
): readonly HabitFieldOption[] {
  return optionsText
    .split(',')
    .map((raw) => raw.trim())
    .filter((raw) => raw.length > 0)
    .map((label) => ({
      label,
      value: label.toLowerCase().replace(/\s+/g, '_'),
    }));
}

/**
 * Entries store an option's value. An option whose name alone was changed, in
 * the same place of the list, therefore keeps its value.
 */
function draftOptions({
  optionsText,
  originalOptions = [],
}: HabitFieldDraft): readonly {
  readonly option: HabitFieldOption;
  /** Its name before, where it changed. */
  readonly before?: string;
}[] {
  const typed = normalizeSelectOptions(optionsText).map((option) => ({
    option,
    known: originalOptions.find(
      (known) => optionLabel(known).trim() === option.label
    ),
  }));
  const used = new Set(typed.flatMap(({ known }) => known?.value ?? []));
  const stored = new Set(originalOptions.map(({ value }) => value));
  const matched = typed.map(({ option, known }, index) => {
    if (known) return { option: known };
    const before = originalOptions[index];
    if (!before || used.has(before.value)) return { option };
    used.add(before.value);
    return {
      option: { ...option, value: before.value },
      before: optionLabel(before).trim(),
    };
  });
  return matched.map((item, index) => {
    if (item.before !== undefined || typed[index]?.known) return item;
    const value = uniqueName(item.option.value, stored);
    return { ...item, option: { ...item.option, value } };
  });
}

function uniqueName(name: string, taken: ReadonlySet<string>): string {
  let unique = name;
  for (let count = 2; taken.has(unique); count += 1)
    unique = `${name}_${count}`;
  return unique;
}

export function normalizeManualFieldKeyInput(rawKey: string): string {
  return rawKey.toLowerCase().replace(/[^a-z0-9_]+/g, '_');
}

export function finalizeFieldKey(rawKey: string): string {
  const key = normalizeManualFieldKeyInput(rawKey);
  let start = 0;
  let end = key.length;
  while (key[start] === '_') start += 1;
  while (end > start && key[end - 1] === '_') end -= 1;
  return key.slice(start, end);
}

export function fieldDraftToSchema(
  draft: HabitFieldDraft
): HabitFieldSchemaWithExtras {
  const base: HabitFieldSchema = {
    key: finalizeFieldKey(draft.key),
    label: draft.label.trim(),
    type: draft.type,
    unit: draft.unit.trim().length > 0 ? draft.unit.trim() : null,
    required: draft.required,
    options:
      draft.type === 'select'
        ? draftOptions(draft).map(({ option }) => option)
        : [],
  };
  return { ...draft.unknownFields, ...base };
}

export function createNextCustomFieldDraft(
  existing: readonly HabitFieldDraft[],
  m: Messages
): HabitFieldDraft {
  const used = new Set(existing.flatMap(({ id, key }) => [id, key.trim()]));
  let index = existing.length + 1;
  while (used.has(`field_${index}`) || used.has(`field-new-${index}`)) {
    index += 1;
  }
  return {
    id: `field-new-${index}`,
    originalKey: null,
    originalType: null,
    label: formatMessage(m.habitsFieldCardTitle, { count: index }),
    key: `field_${index}`,
    type: 'number',
    unit: '',
    required: false,
    optionsText: '',
    manualKey: false,
  };
}

/** The key follows the name, unless it was typed or the name gives none. */
export function applyFieldLabelChange(
  draft: HabitFieldDraft,
  nextLabel: string,
  otherKeys: readonly string[] = []
): HabitFieldDraft {
  return {
    ...draft,
    label: nextLabel,
    key: draft.manualKey
      ? draft.key
      : uniqueName(
          slugifyHabitFieldKey(nextLabel, draft.key),
          new Set(otherKeys)
        ),
  };
}

export function applyFieldKeyChange(
  draft: HabitFieldDraft,
  nextRawKey: string
): HabitFieldDraft {
  return {
    ...draft,
    key: normalizeManualFieldKeyInput(nextRawKey),
    manualKey: true,
  };
}

/**
 * Changes the field type without clearing `optionsText` or `unit`, so typed
 * values are never silently dropped if the user switches types.
 */
export function applyFieldTypeChange(
  draft: HabitFieldDraft,
  nextType: HabitFieldType
): HabitFieldDraft {
  return {
    ...draft,
    type: nextType,
  };
}

export function getFieldChangeWarnings(
  draft: HabitFieldDraft,
  hasExistingEntries: boolean,
  m: Messages
): readonly string[] {
  const warnings: string[] = [];
  if (draft.type !== 'select' && draft.optionsText.trim().length > 0) {
    warnings.push(m.habitsFieldTypeChangeOptionsKept);
  }
  if (draft.type === 'boolean' && draft.unit.trim().length > 0) {
    warnings.push(m.habitsFieldTypeChangeUnitKept);
  }
  if (
    hasExistingEntries &&
    draft.originalType !== null &&
    draft.originalType !== draft.type
  ) {
    warnings.push(m.habitsFieldTypeChangeExistingEntries);
  }
  if (
    hasExistingEntries &&
    draft.originalUnit !== undefined &&
    draft.originalUnit.trim() !== draft.unit.trim()
  ) {
    warnings.push(m.habitsUnitChangeExistingEntries);
  }
  if (hasExistingEntries && draft.type === 'select') {
    for (const { option, before } of draftOptions(draft)) {
      if (before === undefined) continue;
      warnings.push(
        formatMessage(m.habitsOptionRenameExistingEntries, {
          before,
          after: option.label,
        })
      );
    }
  }
  return warnings;
}

export type CustomFieldsValidationResult =
  | {
      readonly ok: true;
      readonly schemas: readonly HabitFieldSchemaWithExtras[];
    }
  | {
      readonly ok: false;
      readonly errorMessage: string;
      readonly fieldIndex?: number;
      readonly fieldErrorTarget?: 'label' | 'key' | 'options' | 'primary';
    };

export function validateCustomFieldDrafts(
  drafts: readonly HabitFieldDraft[],
  primaryMetricKey: string,
  m: Messages
): CustomFieldsValidationResult {
  if (drafts.length === 0) {
    return { ok: false, errorMessage: m.habitsFieldsRequired };
  }

  const seenKeys = new Set<string>();
  const schemas: HabitFieldSchemaWithExtras[] = [];

  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index];
    if (!draft) continue;
    const key = finalizeFieldKey(draft.key);
    const label = draft.label.trim();

    if (label.length === 0) {
      return {
        ok: false,
        errorMessage: m.habitsFieldsRequired,
        fieldIndex: index,
        fieldErrorTarget: 'label',
      };
    }
    if (key.length === 0) {
      return {
        ok: false,
        errorMessage: m.habitsFieldsRequired,
        fieldIndex: index,
        fieldErrorTarget: 'key',
      };
    }
    if (seenKeys.has(key)) {
      return {
        ok: false,
        errorMessage: m.habitsFieldKeysUnique,
        fieldIndex: index,
        fieldErrorTarget: 'key',
      };
    }
    if (
      draft.type === 'select' &&
      normalizeSelectOptions(draft.optionsText).length === 0
    ) {
      return {
        ok: false,
        errorMessage: m.habitsSelectOptionsRequired,
        fieldIndex: index,
        fieldErrorTarget: 'options',
      };
    }

    seenKeys.add(key);
    schemas.push(fieldDraftToSchema(draft));
  }

  if (!seenKeys.has(finalizeFieldKey(primaryMetricKey))) {
    return {
      ok: false,
      errorMessage: m.habitsPrimaryMetricRequired,
      fieldErrorTarget: 'primary',
    };
  }

  return { ok: true, schemas };
}
