import { formatMessage, getMessages } from '../../l10n';
import type { HabitTracker } from '../../logic/habits';
import type { HabitEntryExistingRecord } from './entryTypes';
import {
  applyHabitQuickIncrement,
  buildEntryDeleteTarget,
  buildInitialEntryDraft,
  computeServerDroppedEntryFields,
  formatEditableHabitNumber,
  formatZonedTimeOfDay,
  MAX_HABIT_ENTRY_NOTE_LENGTH,
  MAX_HABIT_ENTRY_TAG_LENGTH,
  MAX_HABIT_ENTRY_TAGS,
  mergeUntouchedEntryDraft,
  parseHabitEntryNumber,
  resolveHabitEntryToday,
  validateAndBuildHabitEntryPayload,
  validateHabitEntryDate,
} from './habitEntryModel';

function makeTracker(overrides: Partial<HabitTracker> = {}): HabitTracker {
  return {
    id: 'tracker-1',
    wsId: 'ws-1',
    name: 'Body Weight',
    description: null,
    color: 'INDIGO',
    icon: 'SlidersHorizontal',
    trackingMode: 'daily_summary',
    targetPeriod: 'daily',
    targetOperator: 'gte',
    targetValue: 70,
    primaryMetricKey: 'weight',
    aggregationStrategy: 'max',
    inputSchema: [
      {
        key: 'weight',
        label: 'Weight',
        type: 'number',
        unit: 'kg',
        required: true,
        options: [],
      },
      {
        key: 'note',
        label: 'Note',
        type: 'text',
        unit: null,
        required: false,
        options: [],
      },
    ],
    quickAddValues: [],
    freezeAllowance: 1,
    recoveryWindowPeriods: 1,
    useCase: 'body_weight',
    templateCategory: 'health',
    composerMode: 'measurement',
    composerConfig: {
      unit: 'kg',
      supportedUnits: ['kg', 'lb'],
      suggestedIncrements: [],
      progressVariant: 'ring',
      suggestedExercises: [],
      defaultSets: null,
      defaultReps: null,
      defaultWeightUnit: null,
    },
    startDate: '2026-03-01',
    createdBy: 'user-1',
    isActive: true,
    archivedAt: null,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('habitEntryModel — zoned dates, midnight, DST, and date limits', () => {
  const en = getMessages('en');

  it('resolves entry day around midnight in the person’s own time zone', () => {
    const justAfterUtcMidnight = new Date('2026-12-26T00:30:00.000Z');
    expect(
      resolveHabitEntryToday(justAfterUtcMidnight, 'America/Los_Angeles')
    ).toBe('2026-12-25');
    expect(resolveHabitEntryToday(justAfterUtcMidnight, 'UTC')).toBe(
      '2026-12-26'
    );
    expect(
      resolveHabitEntryToday(justAfterUtcMidnight, 'Asia/Ho_Chi_Minh')
    ).toBe('2026-12-26');

    const lateUtcEvening = new Date('2026-12-25T23:30:00.000Z');
    expect(resolveHabitEntryToday(lateUtcEvening, 'UTC')).toBe('2026-12-25');
    expect(resolveHabitEntryToday(lateUtcEvening, 'Asia/Ho_Chi_Minh')).toBe(
      '2026-12-26'
    );
  });

  it('resolves entry day and time accurately across DST spring-forward and fall-back clock changes', () => {
    // America/New_York spring forward: 2026-03-08 02:00 EST -> 03:00 EDT
    expect(
      resolveHabitEntryToday(
        new Date('2026-03-08T04:30:00.000Z'),
        'America/New_York'
      )
    ).toBe('2026-03-07');
    expect(
      formatZonedTimeOfDay('2026-03-08T04:30:00.000Z', 'America/New_York')
    ).toBe('23:30');
    expect(
      resolveHabitEntryToday(
        new Date('2026-03-08T05:00:00.000Z'),
        'America/New_York'
      )
    ).toBe('2026-03-08');
    expect(
      formatZonedTimeOfDay('2026-03-08T07:30:00.000Z', 'America/New_York')
    ).toBe('03:30');

    // America/New_York fall back: 2026-11-01 01:00-01:59 occurs twice (EDT then EST)
    expect(
      resolveHabitEntryToday(
        new Date('2026-11-01T04:30:00.000Z'),
        'America/New_York'
      )
    ).toBe('2026-11-01');
    expect(
      formatZonedTimeOfDay('2026-11-01T05:30:00.000Z', 'America/New_York')
    ).toBe('01:30');
    expect(
      formatZonedTimeOfDay('2026-11-01T06:30:00.000Z', 'America/New_York')
    ).toBe('01:30');
    expect(
      resolveHabitEntryToday(
        new Date('2026-11-02T04:30:00.000Z'),
        'America/New_York'
      )
    ).toBe('2026-11-01');
    expect(
      resolveHabitEntryToday(
        new Date('2026-11-02T05:00:00.000Z'),
        'America/New_York'
      )
    ).toBe('2026-11-02');

    // Europe/Berlin spring forward: 2026-03-29 01:00 UTC -> 03:00 CEST
    expect(
      resolveHabitEntryToday(
        new Date('2026-03-28T23:30:00.000Z'),
        'Europe/Berlin'
      )
    ).toBe('2026-03-29');
    expect(
      formatZonedTimeOfDay('2026-03-29T01:30:00.000Z', 'Europe/Berlin')
    ).toBe('03:30');
  });

  it('refuses invalid calendar dates and accepts leap days', () => {
    expect(validateHabitEntryDate('2024-02-29', en)).toBeNull();
    expect(validateHabitEntryDate('2020-01-01', en)).toBeNull();
    for (const refused of ['2026-02-29', '2019-12-31', '2101-01-01']) {
      expect(validateHabitEntryDate(refused, en)).toBe(
        en.habitsEntryDateInvalid
      );
    }
  });
});

describe('habitEntryModel — shared number parser, bounds, and increments', () => {
  const en = getMessages('en');
  const vi = getMessages('vi');

  it('parses comma and dot decimals through the shared parser and never guesses invalid strings', () => {
    expect(parseHabitEntryNumber('100.50', 'en', undefined, en)).toEqual({
      ok: true,
      value: 100.5,
    });
    expect(parseHabitEntryNumber('100,50', 'en', undefined, en)).toEqual({
      ok: true,
      value: 100.5,
    });
    expect(parseHabitEntryNumber('100,50', 'vi', undefined, vi)).toEqual({
      ok: true,
      value: 100.5,
    });
    expect(parseHabitEntryNumber('100.50', 'vi', undefined, vi)).toEqual({
      ok: true,
      value: 100.5,
    });
    expect(parseHabitEntryNumber('1,000.25', 'en', undefined, en)).toEqual({
      ok: true,
      value: 1000.25,
    });
    expect(parseHabitEntryNumber('1.000,25', 'vi', undefined, vi)).toEqual({
      ok: true,
      value: 1000.25,
    });
    expect(parseHabitEntryNumber('0,0', 'vi', undefined, vi)).toEqual({
      ok: true,
      value: 0,
    });

    // Never guesses garbage or partial numbers
    expect(parseHabitEntryNumber('60kg', 'en', undefined, en)).toEqual({
      ok: false,
      error: en.habitsFormInvalidNumber,
    });
    expect(parseHabitEntryNumber('1..5', 'en', undefined, en)).toEqual({
      ok: false,
      error: en.habitsFormInvalidNumber,
    });
    expect(parseHabitEntryNumber('-abc', 'en', undefined, en)).toEqual({
      ok: false,
      error: en.habitsFormInvalidNumber,
    });
  });

  it('explains values outside habit or server bounds at the field', () => {
    expect(parseHabitEntryNumber('-5', 'en', undefined, en)).toEqual({
      ok: false,
      error: formatMessage(en.habitsEntryNumberMin, { min: '0' }),
    });
    expect(
      parseHabitEntryNumber('0', 'en', { min: 0, minExclusive: true }, en)
    ).toEqual({
      ok: false,
      error: formatMessage(en.habitsEntryNumberGreaterThan, { min: '0' }),
    });
    expect(
      parseHabitEntryNumber('350', 'en', { min: 20, max: 300 }, en)
    ).toEqual({
      ok: false,
      error: formatMessage(en.habitsEntryNumberMax, { max: '300' }),
    });
    expect(
      parseHabitEntryNumber('-5', 'en', { min: -20, max: 50 }, en)
    ).toEqual({
      ok: true,
      value: -5,
    });
  });

  it('applies quick increments using the shared parser and refuses unparseable text without guessing', () => {
    expect(applyHabitQuickIncrement('', 2.5, 'vi', undefined, vi)).toEqual({
      ok: true,
      nextText: '2,5',
      value: 2.5,
    });
    expect(applyHabitQuickIncrement('0,1', 0.2, 'vi', undefined, vi)).toEqual({
      ok: true,
      nextText: '0,3',
      value: 0.3,
    });
    expect(
      applyHabitQuickIncrement('not-a-number', 1, 'en', undefined, en)
    ).toEqual({ ok: false, error: en.habitsFormInvalidNumber });
    expect(formatEditableHabitNumber(1500, 'en')).toBe('1500');
    expect(formatEditableHabitNumber(70.5, 'vi')).toBe('70,5');
  });
});

describe('habitEntryModel — edit preservation, server-dropped fields, and payload limits', () => {
  const en = getMessages('en');

  it('preserves unshown inputSchema values and detects values the server will drop on save', () => {
    const tracker = makeTracker();
    const oldEntry: HabitEntryExistingRecord = {
      id: 'entry-42',
      entryDate: '2026-03-10',
      values: {
        weight: 71.5,
        note: 'fasted morning check',
        removed_bmi: 22.4,
      },
      note: 'Good week',
      tags: ['morning'],
      unknownFields: { clientSource: 'import' },
    };

    const dropped = computeServerDroppedEntryFields(tracker, oldEntry);
    expect(dropped).toEqual([
      {
        key: 'removed_bmi',
        label: 'removed_bmi',
        reason: 'removed_from_schema',
      },
    ]);

    const draft = buildInitialEntryDraft({
      tracker,
      initialEntry: oldEntry,
      currentPeriodTotal: 71.5,
      todayDateKey: '2026-03-26',
      locale: 'en',
    });
    const editedDraft = {
      ...draft,
      fieldTexts: { ...draft.fieldTexts, weight: '71,2' },
    };

    const result = validateAndBuildHabitEntryPayload({
      tracker,
      draft: editedDraft,
      initialEntry: oldEntry,
      locale: 'en',
      messages: en,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.entryId).toBe('entry-42');
      expect(result.payload.values).toEqual({
        weight: 71.2,
        note: 'fasted morning check',
      });
      expect(result.payload.serverDroppedKeys).toEqual(['removed_bmi']);
      expect(result.payload.preservedFields).toEqual({
        clientSource: 'import',
      });
    }
  });

  it('enforces server note length and tag count/length bounds and builds delete target with habit, day, and value', () => {
    const tracker = makeTracker();
    const baseDraft = buildInitialEntryDraft({
      tracker,
      currentPeriodTotal: 0,
      todayDateKey: '2026-03-20',
      locale: 'en',
    });

    const tooManyTags = Array.from(
      { length: MAX_HABIT_ENTRY_TAGS + 1 },
      (_, i) => `t${i}`
    ).join(', ');
    const invalid = validateAndBuildHabitEntryPayload({
      tracker,
      draft: {
        ...baseDraft,
        fieldTexts: { weight: '70' },
        note: 'a'.repeat(MAX_HABIT_ENTRY_NOTE_LENGTH + 1),
        tagsText: tooManyTags,
      },
      locale: 'en',
      messages: en,
    });

    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.fieldErrors.note).toBe(
        formatMessage(en.habitsEntryNoteTooLong, {
          max: MAX_HABIT_ENTRY_NOTE_LENGTH,
        })
      );
      expect(invalid.fieldErrors.tags).toBe(
        formatMessage(en.habitsEntryTagsTooMany, { max: MAX_HABIT_ENTRY_TAGS })
      );
    }

    const longTag = validateAndBuildHabitEntryPayload({
      tracker,
      draft: {
        ...baseDraft,
        fieldTexts: { weight: '70' },
        tagsText: 'x'.repeat(MAX_HABIT_ENTRY_TAG_LENGTH + 1),
      },
      locale: 'en',
      messages: en,
    });
    expect(longTag.ok).toBe(false);
    if (!longTag.ok) {
      expect(longTag.fieldErrors.tags).toBe(
        formatMessage(en.habitsEntryTagTooLong, {
          max: MAX_HABIT_ENTRY_TAG_LENGTH,
        })
      );
    }

    const deleteTarget = buildEntryDeleteTarget(
      tracker,
      {
        id: 'entry-9',
        entryDate: '2026-03-10',
        values: { weight: 71.5 },
      },
      en
    );
    expect(deleteTarget).toEqual({
      entryId: 'entry-9',
      habitName: 'Body Weight',
      entryDate: '2026-03-10',
      valueLabel: '71.5 kg',
    });
  });

  it('starts from the total only where saving replaces it', () => {
    const amount = (changes: Partial<HabitTracker>) =>
      buildInitialEntryDraft({
        tracker: makeTracker({ composerMode: 'quick_increment', ...changes }),
        currentPeriodTotal: 1500,
        todayDateKey: '2026-03-20',
        locale: 'en',
      }).fieldTexts['weight'];

    expect(amount({ trackingMode: 'daily_summary' })).toBe('1500');
    // Every entry adds to the total, so 1500 would be counted twice.
    expect(amount({ trackingMode: 'event_log' })).toBe('');
    // A week's total is not what one day replaces.
    expect(
      amount({ trackingMode: 'daily_summary', targetPeriod: 'weekly' })
    ).toBe('');
  });

  it('merges fresh server updates into untouched fields while keeping touched fields', () => {
    const tracker = makeTracker();
    const current = {
      ...buildInitialEntryDraft({
        tracker,
        currentPeriodTotal: 70,
        todayDateKey: '2026-03-20',
        locale: 'en',
      }),
      fieldTexts: { weight: '70', note: '' },
      note: 'My typed note',
    };
    const fresh = {
      ...buildInitialEntryDraft({
        tracker,
        currentPeriodTotal: 72,
        todayDateKey: '2026-03-20',
        locale: 'en',
      }),
      fieldTexts: { weight: '72', note: '' },
      note: 'Server refreshed note',
      tagsText: 'morning',
    };
    const merged = mergeUntouchedEntryDraft(current, fresh, new Set(['note']));
    expect(merged.note).toBe('My typed note');
    expect(merged.fieldTexts['weight']).toBe('72');
    expect(merged.tagsText).toBe('morning');
  });

  it('drops an obsolete optional select value on save while still refusing an obsolete required select value', () => {
    const optionalSelectTracker = makeTracker({
      composerMode: 'advanced_custom',
      inputSchema: [
        {
          key: 'weight',
          label: 'Weight',
          type: 'number',
          unit: 'kg',
          required: true,
          options: [],
        },
        {
          key: 'mood',
          label: 'Mood',
          type: 'select',
          unit: null,
          required: false,
          options: [{ label: 'Calm', value: 'calm' }],
        },
      ],
    });
    const oldEntry: HabitEntryExistingRecord = {
      id: 'entry-opt-select',
      entryDate: '2026-03-10',
      values: { weight: 70, mood: 'removed_option' },
    };
    const draft = buildInitialEntryDraft({
      tracker: optionalSelectTracker,
      initialEntry: oldEntry,
      currentPeriodTotal: 70,
      todayDateKey: '2026-03-10',
      locale: 'en',
    });

    const optResult = validateAndBuildHabitEntryPayload({
      tracker: optionalSelectTracker,
      draft,
      initialEntry: oldEntry,
      locale: 'en',
      messages: en,
    });
    expect(optResult.ok).toBe(true);
    if (optResult.ok) {
      expect(optResult.payload.values).toEqual({ weight: 70 });
      expect(optResult.payload.serverDroppedKeys).toEqual(['mood']);
    }

    const requiredSelectTracker = makeTracker({
      composerMode: 'advanced_custom',
      inputSchema: [
        optionalSelectTracker.inputSchema[0]!,
        { ...optionalSelectTracker.inputSchema[1]!, required: true },
      ],
    });
    const reqResult = validateAndBuildHabitEntryPayload({
      tracker: requiredSelectTracker,
      draft,
      initialEntry: oldEntry,
      locale: 'en',
      messages: en,
    });
    expect(reqResult.ok).toBe(false);
    if (!reqResult.ok) {
      expect(reqResult.fieldErrors.fields['mood']).toBe(
        en.habitsEntrySelectInvalid
      );
    }
  });
});
