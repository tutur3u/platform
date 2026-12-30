import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { formatMessage, getMessages } from '../../l10n';
import type { HabitTracker } from '../../logic/habits';
import { ThemeProvider } from '../../ui';
import { HabitEntrySheet } from './HabitEntrySheet';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

function makeTracker(overrides: Partial<HabitTracker> = {}): HabitTracker {
  return {
    id: 'tracker-1',
    wsId: 'ws-1',
    name: 'Water',
    description: 'Daily hydration',
    color: 'CYAN',
    icon: 'Droplets',
    trackingMode: 'daily_summary',
    targetPeriod: 'daily',
    targetOperator: 'gte',
    targetValue: 8,
    primaryMetricKey: 'glasses',
    aggregationStrategy: 'sum',
    inputSchema: [
      {
        key: 'glasses',
        label: 'Glasses',
        type: 'number',
        unit: 'glass',
        required: true,
        options: [],
      },
    ],
    quickAddValues: [1, 2, 3],
    freezeAllowance: 1,
    recoveryWindowPeriods: 1,
    useCase: 'counter',
    templateCategory: 'health',
    composerMode: 'quick_increment',
    composerConfig: {
      unit: 'glass',
      supportedUnits: [],
      suggestedIncrements: [1, 2, 3],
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

describe('HabitEntrySheet — composers and validation', () => {
  it('supports quick_check toggle, zoned midnight date, and omits delete action on create', async () => {
    const en = getMessages('en');
    const onSave = jest.fn();
    const tracker = makeTracker({
      id: 'h-stretch',
      name: 'Stretching',
      primaryMetricKey: 'done',
      composerMode: 'quick_check',
      inputSchema: [
        {
          key: 'done',
          label: 'Done',
          type: 'boolean',
          unit: null,
          required: true,
          options: [],
        },
      ],
    });

    const screen = await renderWithTheme(
      <HabitEntrySheet
        scopeKey="acct-1:ws-1"
        tracker={tracker}
        canManage
        now={new Date('2026-12-26T00:30:00.000Z')}
        timeZone="America/Los_Angeles"
        onSave={onSave}
        onDeleteEntry={jest.fn()}
      />
    );

    expect(screen.queryByTestId('habit-entry-sheet-delete')).toBeNull();
    expect(
      screen.getByTestId('habit-entry-sheet-date').props.accessibilityValue.text
    ).toBe('2026-12-25');

    expect(screen.getByText(en.habitsMarkDone)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('habit-entry-sheet-check-toggle'));
    expect(screen.getByText(en.habitsMarkedDone)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        entryDate: '2026-12-25',
        values: { done: true },
        note: null,
        tags: [],
      })
    );
  });

  it('supports quick_increment prefill, chips, comma/dot decimals, and refuses invalid or out-of-range values at the field', async () => {
    const vi = getMessages('vi');
    const onSave = jest.fn();
    const tracker = makeTracker({
      name: 'Steps',
      primaryMetricKey: 'steps',
      targetValue: 6000,
      inputSchema: [
        {
          key: 'steps',
          label: 'Steps',
          type: 'number',
          unit: null,
          required: true,
          options: [],
        },
      ],
      quickAddValues: [500, 1000],
      composerConfig: {
        unit: null,
        supportedUnits: [],
        suggestedIncrements: [500, 1000],
        progressVariant: 'ring',
        suggestedExercises: [],
        defaultSets: null,
        defaultReps: null,
        defaultWeightUnit: null,
      },
    });

    const screen = await renderWithTheme(
      <HabitEntrySheet
        scopeKey="acct-1:ws-1"
        tracker={tracker}
        canManage
        currentPeriodTotal={1500}
        now={new Date('2026-03-10T10:00:00.000Z')}
        timeZone="Asia/Ho_Chi_Minh"
        locale="vi"
        fieldBounds={{ steps: { min: 0, max: 50000 } }}
        onSave={onSave}
      />
    );

    expect(
      screen.getByTestId('habit-entry-sheet-primary-input').props.value
    ).toBe('1500');

    await fireEvent.press(screen.getByTestId('habit-entry-sheet-increment-0'));
    expect(
      screen.getByTestId('habit-entry-sheet-primary-input').props.value
    ).toBe('2000');

    // Invalid text is never guessed when tapping chip
    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-primary-input'),
      '2000steps'
    );
    await fireEvent.press(screen.getByTestId('habit-entry-sheet-increment-0'));
    expect(
      screen.getByTestId('habit-entry-sheet-primary-input').props.value
    ).toBe('2000steps');
    expect(screen.getByText(vi.habitsFormInvalidNumber)).toBeTruthy();

    // Out-of-range max explained at the field
    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-primary-input'),
      '60000'
    );
    await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(
      screen.getByText(formatMessage(vi.habitsEntryNumberMax, { max: '50K' }))
    ).toBeTruthy();

    // Comma decimal accepted
    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-primary-input'),
      '12,5'
    );
    await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        entryDate: '2026-03-10',
        values: { steps: 12.5 },
      })
    );
  });

  it('supports measurement and advanced_custom all-fields (boolean, number, duration, text, select)', async () => {
    const en = getMessages('en');
    const onSave = jest.fn();
    const customTracker = makeTracker({
      id: 'h-custom',
      name: 'Study Session',
      primaryMetricKey: 'minutes',
      composerMode: 'advanced_custom',
      inputSchema: [
        {
          key: 'minutes',
          label: 'Minutes',
          type: 'duration',
          unit: 'min',
          required: true,
          options: [],
        },
        {
          key: 'pages',
          label: 'Pages',
          type: 'number',
          unit: null,
          required: false,
          options: [],
        },
        {
          key: 'focused',
          label: 'Focused',
          type: 'boolean',
          unit: null,
          required: false,
          options: [],
        },
        {
          key: 'topic',
          label: 'Topic',
          type: 'text',
          unit: null,
          required: true,
          options: [],
        },
        {
          key: 'difficulty',
          label: 'Difficulty',
          type: 'select',
          unit: null,
          required: true,
          options: [
            { label: 'Easy', value: 'easy' },
            { label: 'Hard', value: 'hard' },
          ],
        },
      ],
    });

    const screen = await renderWithTheme(
      <HabitEntrySheet
        scopeKey="acct-1:ws-1"
        tracker={customTracker}
        canManage
        now={new Date('2026-03-15T12:00:00.000Z')}
        timeZone="UTC"
        onSave={onSave}
      />
    );

    await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(en.habitsQuickLogValueRequired)).toBeTruthy();

    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-field-minutes'),
      '45.5'
    );
    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-field-pages'),
      '12,5'
    );
    await fireEvent.press(
      screen.getByTestId('habit-entry-sheet-field-focused')
    );
    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-field-topic'),
      'Linear Algebra'
    );
    await fireEvent.press(
      screen.getByTestId('habit-entry-sheet-field-difficulty')
    );
    await fireEvent.press(screen.getByText('Hard'));

    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-note'),
      'Finished chapter 3'
    );
    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-tags'),
      'math, focus'
    );
    await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        entryDate: '2026-03-15',
        values: {
          minutes: 45.5,
          pages: 12.5,
          focused: true,
          topic: 'Linear Algebra',
          difficulty: 'hard',
        },
        note: 'Finished chapter 3',
        tags: ['math', 'focus'],
      })
    );
  });

  it('saves an entry for a day before the habit started', async () => {
    const onSave = jest.fn();
    const onPickEntryDate = jest.fn().mockResolvedValue('2026-02-28');
    const tracker = makeTracker({
      startDate: '2026-03-01',
      composerMode: 'measurement',
      primaryMetricKey: 'weight',
      inputSchema: [
        {
          key: 'weight',
          label: 'Weight',
          type: 'number',
          unit: 'kg',
          required: true,
          options: [],
        },
      ],
    });

    const screen = await renderWithTheme(
      <HabitEntrySheet
        scopeKey="acct-1:ws-1"
        tracker={tracker}
        canManage
        now={new Date('2026-03-10T10:00:00.000Z')}
        timeZone="UTC"
        onPickEntryDate={onPickEntryDate}
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-primary-input'),
      '70.5'
    );
    await fireEvent.press(screen.getByTestId('habit-entry-sheet-date'));
    await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(onSave.mock.calls[0])).toContain('2026-02-28');
  });
});
