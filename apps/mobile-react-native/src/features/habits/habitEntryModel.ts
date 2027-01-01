import { formatMessage, type Locale, type Messages } from '../../l10n';
import type {
  HabitEntryValue,
  HabitFieldSchema,
  HabitTracker,
} from '../../logic/habits';
import type {
  HabitEntryDeleteTarget,
  HabitEntryDraft,
  HabitEntryDroppedField,
  HabitEntryExistingRecord,
  HabitEntryFieldErrors,
  HabitEntrySavePayload,
  HabitNumericFieldBounds,
} from './entryTypes';
import {
  formatEditableHabitNumber,
  MAX_HABIT_ENTRY_NOTE_LENGTH,
  MAX_HABIT_ENTRY_TAG_LENGTH,
  MAX_HABIT_ENTRY_TAGS,
  parseHabitEntryNumber,
  validateHabitEntryDate,
} from './habitEntryValidation';
import {
  formatHabitFieldValue,
  resolvePrimaryMetricForPreview,
} from './habitTemplates';

export {
  applyHabitQuickIncrement,
  formatEditableHabitNumber,
  formatPeriodLabel,
  formatZonedTimeOfDay,
  MAX_HABIT_ENTRY_DATE,
  MAX_HABIT_ENTRY_NOTE_LENGTH,
  MAX_HABIT_ENTRY_NUMBER,
  MAX_HABIT_ENTRY_TAG_LENGTH,
  MAX_HABIT_ENTRY_TAGS,
  MIN_HABIT_ENTRY_DATE,
  parseHabitEntryNumber,
  resolveDefaultTimeZone,
  resolveHabitEntryToday,
  validateHabitEntryDate,
  type ParseHabitEntryNumberResult,
} from './habitEntryValidation';

/**
 * Returns the fields rendered by the entry composer:
 * - `advanced_custom`: all fields in `tracker.inputSchema`.
 * - `quick_check`, `quick_increment`, `measurement`: primary metric field plus any
 *   additional `required: true` schema fields so the server will not reject saves.
 */
export function getVisibleEntryFields(
  tracker: HabitTracker
): readonly HabitFieldSchema[] {
  if (tracker.composerMode === 'advanced_custom') {
    return tracker.inputSchema;
  }
  const primary = resolvePrimaryMetricForPreview(tracker);
  const result: HabitFieldSchema[] = [];
  if (primary) {
    result.push(primary);
  }
  for (const field of tracker.inputSchema) {
    if (field.key === primary?.key) continue;
    if (field.required) {
      result.push(field);
    }
  }
  return result;
}

/**
 * Identifies values on an existing entry that `sanitizeEntryValues` on the server
 * (`apps/tasks/src/lib/habit-trackers/service.ts:415-465`) will drop on save:
 * keys removed from `tracker.inputSchema` (excluding `exercise_blocks`) and
 * `select` values no longer present in `field.options`.
 */
export function computeServerDroppedEntryFields(
  tracker: HabitTracker | null,
  initialEntry: HabitEntryExistingRecord | null | undefined,
  currentSelectFields?: Readonly<Record<string, string | null>>
): readonly HabitEntryDroppedField[] {
  if (!tracker || !initialEntry) return [];
  const schemaByKey = new Map(
    tracker.inputSchema.map((field) => [field.key, field] as const)
  );
  const dropped: HabitEntryDroppedField[] = [];

  for (const [key, rawValue] of Object.entries(initialEntry.values)) {
    if (rawValue === undefined || rawValue === null) continue;
    if (key === 'exercise_blocks') continue;

    const field = schemaByKey.get(key);
    if (!field) {
      dropped.push({ key, label: key, reason: 'removed_from_schema' });
      continue;
    }

    if (
      field.type === 'select' &&
      typeof rawValue === 'string' &&
      rawValue.length > 0
    ) {
      const activeSelection = currentSelectFields?.[key];
      const valueToCheck =
        activeSelection !== undefined ? activeSelection : rawValue;
      const isValidOption =
        typeof valueToCheck === 'string' &&
        field.options.some((opt) => opt.value === valueToCheck);
      if (!isValidOption && valueToCheck !== null) {
        dropped.push({
          key,
          label: field.label || key,
          reason: 'invalid_select_option',
        });
      }
    }
  }

  return dropped;
}

export function buildInitialEntryDraft(input: {
  readonly tracker: HabitTracker | null;
  readonly initialEntry?: HabitEntryExistingRecord | null;
  readonly currentPeriodTotal: number;
  readonly todayDateKey: string;
  readonly locale: Locale;
}): HabitEntryDraft {
  const { tracker, initialEntry, currentPeriodTotal, todayDateKey, locale } =
    input;
  const entryDate = initialEntry?.entryDate.trim() || todayDateKey;
  // Saving replaces the total only where a day has one entry. Anywhere else a
  // filled-in total would be counted a second time.
  const startsFromTotal =
    !initialEntry &&
    tracker?.composerMode === 'quick_increment' &&
    tracker.trackingMode === 'daily_summary' &&
    tracker.targetPeriod === 'daily' &&
    currentPeriodTotal > 0;
  const fieldTexts: Record<string, string> = {};
  const booleanFields: Record<string, boolean> = {};
  const selectFields: Record<string, string | null> = {};
  let checkValue = false;

  if (tracker) {
    const primaryKey = tracker.primaryMetricKey;
    const rawPrimary = initialEntry?.values[primaryKey];
    checkValue = rawPrimary === true;

    for (const field of tracker.inputSchema) {
      const existing = initialEntry?.values[field.key];
      switch (field.type) {
        case 'boolean':
          booleanFields[field.key] = existing === true;
          break;
        case 'select':
          selectFields[field.key] =
            typeof existing === 'string' && existing.trim().length > 0
              ? existing
              : null;
          break;
        case 'number':
        case 'duration':
          if (typeof existing === 'number' && Number.isFinite(existing)) {
            fieldTexts[field.key] = formatEditableHabitNumber(existing, locale);
          } else if (startsFromTotal && field.key === primaryKey) {
            fieldTexts[field.key] = formatEditableHabitNumber(
              currentPeriodTotal,
              locale
            );
          } else {
            fieldTexts[field.key] = '';
          }
          break;
        case 'text':
          fieldTexts[field.key] = typeof existing === 'string' ? existing : '';
          break;
      }
    }

    if (tracker.inputSchema.length === 0) {
      if (typeof rawPrimary === 'number' && Number.isFinite(rawPrimary)) {
        fieldTexts[primaryKey] = formatEditableHabitNumber(rawPrimary, locale);
      } else if (startsFromTotal) {
        fieldTexts[primaryKey] = formatEditableHabitNumber(
          currentPeriodTotal,
          locale
        );
      } else {
        fieldTexts[primaryKey] = '';
      }
    }
  }

  return {
    entryDate,
    checkValue,
    fieldTexts,
    booleanFields,
    selectFields,
    note: initialEntry?.note ?? '',
    tagsText: initialEntry?.tags ? initialEntry.tags.join(', ') : '',
  };
}

function recordEquals<T>(
  a: Readonly<Record<string, T>>,
  b: Readonly<Record<string, T>>
): boolean {
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  return aKeys.every((key) => Object.is(a[key], b[key]));
}

export function entryDraftEquals(
  a: HabitEntryDraft,
  b: HabitEntryDraft
): boolean {
  return (
    a.entryDate === b.entryDate &&
    a.checkValue === b.checkValue &&
    a.note === b.note &&
    a.tagsText === b.tagsText &&
    recordEquals(a.fieldTexts, b.fieldTexts) &&
    recordEquals(a.booleanFields, b.booleanFields) &&
    recordEquals(a.selectFields, b.selectFields)
  );
}

/** Merges fresh server source into current draft, keeping touched fields intact. */
export function mergeUntouchedEntryDraft(
  current: HabitEntryDraft,
  fresh: HabitEntryDraft,
  touchedKeys: ReadonlySet<string>
): HabitEntryDraft {
  const nextFieldTexts: Record<string, string> = { ...fresh.fieldTexts };
  for (const key of Object.keys(current.fieldTexts)) {
    if (touchedKeys.has(`field:${key}`))
      nextFieldTexts[key] = current.fieldTexts[key] ?? '';
  }

  const nextBooleans: Record<string, boolean> = { ...fresh.booleanFields };
  for (const key of Object.keys(current.booleanFields)) {
    if (touchedKeys.has(`field:${key}`))
      nextBooleans[key] = current.booleanFields[key] ?? false;
  }

  const nextSelects: Record<string, string | null> = { ...fresh.selectFields };
  for (const key of Object.keys(current.selectFields)) {
    if (touchedKeys.has(`field:${key}`))
      nextSelects[key] = current.selectFields[key] ?? null;
  }

  return {
    entryDate: touchedKeys.has('entryDate')
      ? current.entryDate
      : fresh.entryDate,
    checkValue: touchedKeys.has('checkValue')
      ? current.checkValue
      : fresh.checkValue,
    fieldTexts: nextFieldTexts,
    booleanFields: nextBooleans,
    selectFields: nextSelects,
    note: touchedKeys.has('note') ? current.note : fresh.note,
    tagsText: touchedKeys.has('tagsText') ? current.tagsText : fresh.tagsText,
  };
}

export type HabitEntryValidationResult =
  | { readonly ok: true; readonly payload: HabitEntrySavePayload }
  | {
      readonly ok: false;
      readonly fieldErrors: HabitEntryFieldErrors;
      readonly formError: string | null;
    };

export function validateAndBuildHabitEntryPayload(input: {
  readonly tracker: HabitTracker;
  readonly draft: HabitEntryDraft;
  readonly initialEntry?: HabitEntryExistingRecord | null;
  readonly locale: Locale;
  readonly messages: Messages;
  readonly fieldBounds?: Readonly<Record<string, HabitNumericFieldBounds>>;
}): HabitEntryValidationResult {
  const {
    tracker,
    draft,
    initialEntry,
    locale,
    messages: m,
    fieldBounds,
  } = input;

  const fieldErrorsMap: Record<string, string> = {};
  const entryDateError = validateHabitEntryDate(draft.entryDate, m);

  // Preserve unshown inputSchema values and exercise_blocks when editing an old entry.
  const schemaByKey = new Map(
    tracker.inputSchema.map((field) => [field.key, field] as const)
  );
  const values: Record<string, HabitEntryValue> = {};

  if (initialEntry) {
    for (const [key, existingValue] of Object.entries(initialEntry.values)) {
      if (key === 'exercise_blocks' || schemaByKey.has(key)) {
        values[key] = existingValue;
      }
    }
  }

  const primaryKey = tracker.primaryMetricKey;
  const visibleFields = getVisibleEntryFields(tracker);

  const validateSingleField = (
    field: HabitFieldSchema,
    forceRequired: boolean
  ) => {
    const isRequired = field.required || forceRequired;
    switch (field.type) {
      case 'boolean':
        values[field.key] = draft.booleanFields[field.key] === true;
        break;
      case 'number':
      case 'duration': {
        const raw = (draft.fieldTexts[field.key] ?? '').trim();
        if (raw.length === 0) {
          if (isRequired)
            fieldErrorsMap[field.key] = m.habitsQuickLogValueRequired;
          else delete values[field.key];
          break;
        }
        const parsed = parseHabitEntryNumber(
          raw,
          locale,
          fieldBounds?.[field.key],
          m
        );
        if (!parsed.ok) fieldErrorsMap[field.key] = parsed.error;
        else values[field.key] = parsed.value;
        break;
      }
      case 'text': {
        const raw = (draft.fieldTexts[field.key] ?? '').trim();
        if (raw.length === 0) {
          if (isRequired) fieldErrorsMap[field.key] = m.habitsFormRequiredField;
          else delete values[field.key];
        } else {
          values[field.key] = raw;
        }
        break;
      }
      case 'select': {
        const selected = draft.selectFields[field.key] ?? null;
        if (!selected) {
          if (isRequired) fieldErrorsMap[field.key] = m.habitsFormRequiredField;
          else delete values[field.key];
        } else if (!field.options.some((opt) => opt.value === selected)) {
          if (isRequired) {
            fieldErrorsMap[field.key] = m.habitsEntrySelectInvalid;
          } else {
            delete values[field.key];
          }
        } else {
          values[field.key] = selected;
        }
        break;
      }
    }
  };

  if (tracker.composerMode === 'quick_check') {
    values[primaryKey] = draft.checkValue;
    for (const field of visibleFields) {
      if (field.key !== primaryKey) validateSingleField(field, false);
    }
  } else if (
    tracker.composerMode === 'quick_increment' ||
    tracker.composerMode === 'measurement'
  ) {
    const parsedPrimary = parseHabitEntryNumber(
      (draft.fieldTexts[primaryKey] ?? '').trim(),
      locale,
      fieldBounds?.[primaryKey],
      m
    );
    if (!parsedPrimary.ok) fieldErrorsMap[primaryKey] = parsedPrimary.error;
    else values[primaryKey] = parsedPrimary.value;

    for (const field of visibleFields) {
      if (field.key !== primaryKey) validateSingleField(field, false);
    }
  } else if (tracker.composerMode === 'advanced_custom') {
    if (visibleFields.length === 0) {
      const parsedPrimary = parseHabitEntryNumber(
        draft.fieldTexts[primaryKey] ?? '',
        locale,
        fieldBounds?.[primaryKey],
        m
      );
      if (!parsedPrimary.ok) fieldErrorsMap[primaryKey] = parsedPrimary.error;
      else values[primaryKey] = parsedPrimary.value;
    } else {
      for (const field of visibleFields) {
        validateSingleField(field, field.key === primaryKey);
      }
    }
  }

  const trimmedNote = draft.note.trim();
  const noteError =
    trimmedNote.length > MAX_HABIT_ENTRY_NOTE_LENGTH
      ? formatMessage(m.habitsEntryNoteTooLong, {
          max: MAX_HABIT_ENTRY_NOTE_LENGTH,
        })
      : undefined;

  const tags = draft.tagsText
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

  let tagsError: string | undefined;
  if (tags.length > MAX_HABIT_ENTRY_TAGS) {
    tagsError = formatMessage(m.habitsEntryTagsTooMany, {
      max: MAX_HABIT_ENTRY_TAGS,
    });
  } else if (tags.some((tag) => tag.length > MAX_HABIT_ENTRY_TAG_LENGTH)) {
    tagsError = formatMessage(m.habitsEntryTagTooLong, {
      max: MAX_HABIT_ENTRY_TAG_LENGTH,
    });
  }

  if (
    entryDateError ||
    Object.keys(fieldErrorsMap).length > 0 ||
    noteError ||
    tagsError
  ) {
    return {
      ok: false,
      fieldErrors: {
        ...(entryDateError ? { entryDate: entryDateError } : {}),
        fields: fieldErrorsMap,
        ...(noteError ? { note: noteError } : {}),
        ...(tagsError ? { tags: tagsError } : {}),
      },
      formError: null,
    };
  }

  const droppedFields = computeServerDroppedEntryFields(
    tracker,
    initialEntry,
    draft.selectFields
  );

  return {
    ok: true,
    payload: {
      ...(initialEntry ? { entryId: initialEntry.id } : {}),
      entryDate: draft.entryDate.trim(),
      values,
      note: trimmedNote.length > 0 ? trimmedNote : null,
      tags,
      serverDroppedKeys: droppedFields.map((item) => item.key),
      ...(initialEntry?.unknownFields
        ? { preservedFields: initialEntry.unknownFields }
        : {}),
    },
  };
}

/** Builds a clear delete-confirmation target naming habit, day, and formatted value. */
export function buildEntryDeleteTarget(
  tracker: HabitTracker,
  entry: HabitEntryExistingRecord,
  m: Messages
): HabitEntryDeleteTarget {
  const primaryField = resolvePrimaryMetricForPreview(tracker);
  const rawValue = entry.values[tracker.primaryMetricKey];
  const valueLabel = formatHabitFieldValue(primaryField, rawValue, m);
  return {
    entryId: entry.id,
    habitName: tracker.name,
    entryDate: entry.entryDate,
    valueLabel,
  };
}

export function resolveErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  return fallback;
}
