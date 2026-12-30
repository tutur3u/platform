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

export function normalizeManualFieldKeyInput(rawKey: string): string {
  return rawKey.toLowerCase().replace(/[^a-z0-9_]+/g, '_');
}

export function finalizeFieldKey(rawKey: string): string {
  return normalizeManualFieldKeyInput(rawKey).replace(/^_+|_+$/g, '');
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
        ? normalizeSelectOptions(draft.optionsText).map(
            (option) =>
              draft.originalOptions?.find(
                (known) => optionLabel(known).trim() === option.label
              ) ?? option
          )
        : [],
  };
  return { ...draft.unknownFields, ...base };
}

export function createNextCustomFieldDraft(
  existing: readonly HabitFieldDraft[],
  m: Messages
): HabitFieldDraft {
  const usedKeys = new Set(existing.map((item) => item.key.trim()));
  let index = existing.length + 1;
  while (usedKeys.has(`field_${index}`)) {
    index += 1;
  }
  return {
    id: `field-new-${index}-${existing.length}`,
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

export function applyFieldLabelChange(
  draft: HabitFieldDraft,
  nextLabel: string
): HabitFieldDraft {
  return {
    ...draft,
    label: nextLabel,
    key: draft.manualKey ? draft.key : slugifyHabitFieldKey(nextLabel),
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

export function getFieldTypeChangeWarnings(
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
