import {
  buildHabitEntryBody,
  buildHabitListQueryParams,
  buildHabitTrackerBody,
  buildStreakActionBody,
} from '../builders';
import {
  parseHabitDetailResponse,
  parseHabitListResponse,
  parseHabitTracker,
} from '../parsers';
import {
  validateHabitEntryForm,
  validateHabitTrackerForm,
} from '../validation';

describe('habits/validation', () => {
  test('validates tracker form rules with exact ARB keys', () => {
    expect(
      validateHabitTrackerForm({
        name: '  ',
        targetValueText: '8',
        fields: [
          { key: 'glasses', label: 'Glasses', type: 'number', optionsText: '' },
        ],
        primaryMetricKey: 'glasses',
      })
    ).toEqual({ ok: false, errorKey: 'habitsNameRequired' });

    expect(
      validateHabitTrackerForm({
        name: 'Water',
        targetValueText: '0',
        fields: [
          { key: 'glasses', label: 'Glasses', type: 'number', optionsText: '' },
        ],
        primaryMetricKey: 'glasses',
      })
    ).toEqual({ ok: false, errorKey: 'habitsTargetValueRequired' });

    expect(
      validateHabitTrackerForm({
        name: 'Water',
        targetValueText: '2000',
        fields: [
          { key: 'amount', label: 'A', type: 'number', optionsText: '' },
          { key: 'amount', label: 'B', type: 'number', optionsText: '' },
        ],
        primaryMetricKey: 'amount',
      })
    ).toEqual({ ok: false, errorKey: 'habitsFieldKeysUnique' });

    expect(
      validateHabitTrackerForm({
        name: 'Water',
        targetValueText: '2000',
        fields: [
          { key: 'amount', label: 'Amount', type: 'number', optionsText: '' },
          { key: 'mood', label: 'Mood', type: 'select', optionsText: ' , ' },
        ],
        primaryMetricKey: 'amount',
      })
    ).toEqual({ ok: false, errorKey: 'habitsSelectOptionsRequired' });

    expect(
      validateHabitTrackerForm({
        name: 'Water',
        targetValueText: '2000',
        fields: [
          { key: 'amount', label: 'Amount', type: 'number', optionsText: '' },
        ],
        primaryMetricKey: 'missing',
      })
    ).toEqual({ ok: false, errorKey: 'habitsPrimaryMetricRequired' });
  });

  test('validates entry form for numeric commas, workout blocks, and quick check', () => {
    expect(
      validateHabitEntryForm({
        composerMode: 'measurement',
        primaryMetricKey: 'weight',
        checkValue: false,
        primaryValueText: 'abc',
        workoutBlocks: [],
        noteText: '',
        tagsText: '',
      })
    ).toEqual({ ok: false, errorKey: 'habitsFormInvalidNumber' });

    expect(
      validateHabitEntryForm({
        composerMode: 'measurement',
        primaryMetricKey: 'weight',
        checkValue: false,
        primaryValueText: '1,250.5',
        workoutBlocks: [],
        noteText: '  Buổi sáng  ',
        tagsText: ' sức khỏe , , chạy bộ ',
      })
    ).toEqual({
      ok: true,
      values: { weight: 1250.5 },
      note: 'Buổi sáng',
      tags: ['sức khỏe', 'chạy bộ'],
    });

    expect(
      validateHabitEntryForm({
        composerMode: 'workout_session',
        primaryMetricKey: 'session_count',
        checkValue: false,
        primaryValueText: '',
        workoutBlocks: [],
        noteText: '',
        tagsText: '',
      })
    ).toEqual({ ok: false, errorKey: 'habitsWorkoutBlocksRequired' });

    // Shared reader handles EN/VI comma & dot decimals and pasted grouping without turning 100,50 into 10050.
    for (const decimalSeparator of ['.', ','] as const) {
      const groupingSeparator = decimalSeparator === ',' ? '.' : ',';
      for (const [raw, expected] of [
        ['100.50', 100.5],
        ['100,50', 100.5],
        ['1.250,50', 1250.5],
        ['1,250.50', 1250.5],
      ] as const) {
        expect(
          validateHabitTrackerForm({
            name: 'Water',
            targetValueText: raw,
            fields: [
              { key: 'ml', label: 'ml', type: 'number', optionsText: '' },
            ],
            primaryMetricKey: 'ml',
            decimalSeparator,
            groupingSeparator,
          })
        ).toEqual({ ok: true, targetValue: expected });
        expect(
          validateHabitEntryForm({
            composerMode: 'measurement',
            primaryMetricKey: 'ml',
            checkValue: false,
            primaryValueText: raw,
            workoutBlocks: [],
            noteText: '',
            tagsText: '',
            decimalSeparator,
            groupingSeparator,
          })
        ).toEqual({ ok: true, values: { ml: expected }, note: null, tags: [] });
      }
    }

    expect(
      validateHabitEntryForm({
        composerMode: 'measurement',
        primaryMetricKey: 'ml',
        checkValue: false,
        primaryValueText: '1.250',
        workoutBlocks: [],
        noteText: '',
        tagsText: '',
        decimalSeparator: '.',
        groupingSeparator: ',',
      })
    ).toEqual({ ok: false, errorKey: 'habitsFormInvalidNumber' });
    expect(
      validateHabitEntryForm({
        composerMode: 'measurement',
        primaryMetricKey: 'ml',
        checkValue: false,
        primaryValueText: '1,000',
        workoutBlocks: [],
        noteText: '',
        tagsText: '',
        decimalSeparator: ',',
        groupingSeparator: '.',
      })
    ).toEqual({ ok: false, errorKey: 'habitsFormInvalidNumber' });
  });
});

describe('habits/parsers & builders', () => {
  test('parses tracker list and detail responses including workout exercise blocks', () => {
    const tracker = parseHabitTracker({
      id: 'h1',
      ws_id: 'ws1',
      name: 'Gym',
      color: 'red',
      tracking_mode: 'event_log',
      target_period: 'weekly',
      target_operator: 'gte',
      target_value: 3,
      primary_metric_key: 'session_count',
      aggregation_strategy: 'count_entries',
      composer_mode: 'workout_session',
      start_date: '2026-12-01',
    });
    expect(tracker.color).toBe('RED');
    expect(tracker.targetPeriod).toBe('weekly');
    expect(tracker.aggregationStrategy).toBe('count_entries');

    const list = parseHabitListResponse({
      scope: 'member',
      scopeUserId: 'u2',
      viewer_user_id: 'u1',
      members: [{ user_id: 'u2', display_name: 'Hải Đăng' }],
      trackers: [{ tracker: { id: 'h1', ws_id: 'ws1', name: 'Gym' } }],
    });
    expect(list.scope).toBe('member');
    expect(list.scopeUserId).toBe('u2');
    expect(list.viewerUserId).toBe('u1');

    const detail = parseHabitDetailResponse({
      tracker: { id: 'h1', ws_id: 'ws1', name: 'Gym' },
      entries: [
        {
          id: 'e1',
          ws_id: 'ws1',
          tracker_id: 'h1',
          user_id: 'u1',
          entry_kind: 'event_log',
          entry_date: '2026-12-25',
          values: {
            exercise_blocks: [
              {
                exercise_name: 'Squat',
                sets: 5,
                reps: 5,
                weight: 100,
                unit: 'kg',
              },
            ],
          },
        },
      ],
    });
    expect(detail.entries[0]?.values['exercise_blocks']).toEqual([
      {
        exerciseName: 'Squat',
        sets: 5,
        reps: 5,
        weight: 100,
        unit: 'kg',
        notes: null,
      },
    ]);
  });

  test('builds exact snake_case habit tracker, entry, streak action, and query payloads', () => {
    expect(
      buildHabitTrackerBody({
        name: '  Chạy bộ  ',
        color: 'green',
        icon: 'Footprints',
        trackingMode: 'event_log',
        targetPeriod: 'daily',
        targetOperator: 'gte',
        targetValue: 5,
        primaryMetricKey: 'km',
        aggregationStrategy: 'sum',
        inputSchema: [
          {
            key: 'km',
            label: 'Distance',
            type: 'number',
            unit: 'km',
            required: true,
            options: [],
          },
        ],
        quickAddValues: [1, 3],
      })
    ).toMatchObject({
      name: 'Chạy bộ',
      color: 'GREEN',
      tracking_mode: 'event_log',
      target_period: 'daily',
      target_operator: 'gte',
      target_value: 5,
      primary_metric_key: 'km',
      aggregation_strategy: 'sum',
      quick_add_values: [1, 3],
    });

    expect(
      buildHabitEntryBody({
        entryDate: '2026-12-25',
        entryKind: 'event_log',
        occurredAt: new Date('2026-12-25T07:00:00.000Z'),
        values: { done: true },
        tags: ['morning'],
      })
    ).toEqual({
      entry_kind: 'event_log',
      entry_date: '2026-12-25',
      occurred_at: '2026-12-25T07:00:00.000Z',
      values: { done: true },
      tags: ['morning'],
    });

    expect(
      buildStreakActionBody({ actionType: 'freeze', periodStart: '2026-12-24' })
    ).toEqual({ action_type: 'freeze', period_start: '2026-12-24' });

    expect(buildHabitListQueryParams({ scope: 'self', userId: 'u2' })).toEqual({
      scope: 'self',
    });
    expect(
      buildHabitListQueryParams({ scope: 'member', userId: 'u2' })
    ).toEqual({
      scope: 'member',
      userId: 'u2',
    });
  });
});
