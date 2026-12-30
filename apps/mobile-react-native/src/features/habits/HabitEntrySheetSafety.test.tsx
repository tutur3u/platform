import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { formatMessage, getMessages } from '../../l10n';
import type { HabitTracker } from '../../logic/habits';
import { ThemeProvider } from '../../ui';
import type { HabitEntryExistingRecord } from './entryTypes';
import { HabitEntrySheet } from './HabitEntrySheet';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

function makeTracker(overrides: Partial<HabitTracker> = {}): HabitTracker {
  return {
    id: 'tracker-1',
    wsId: 'ws-1',
    name: 'Water',
    description: null,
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

describe('HabitEntrySheet — safety, locks, edit preservation, delete, scopeKey, and states', () => {
  it('prevents double-tap save and keeps form open with typed values when save fails', async () => {
    let rejectSave: ((err: Error) => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject;
        })
    );
    const onClose = jest.fn();
    const tracker = makeTracker();

    const screen = await renderWithTheme(
      <HabitEntrySheet
        scopeKey="acct-1:ws-1"
        tracker={tracker}
        canManage
        now={new Date('2026-03-10T10:00:00.000Z')}
        timeZone="UTC"
        onSave={onSave}
        onClose={onClose}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-primary-input'),
      '4'
    );
    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-note'),
      'Morning glasses'
    );

    await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
    await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectSave?.(new Error('Server unavailable'));
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getByTestId('habit-entry-sheet-primary-input').props.value
    ).toBe('4');
    expect(screen.getByTestId('habit-entry-sheet-note').props.value).toBe(
      'Morning glasses'
    );
    expect(screen.getByText('Server unavailable')).toBeTruthy();
  });

  it('edits old entry preserving unshown values, warns about server-dropped fields, and asks habit/day/value on delete', async () => {
    const en = getMessages('en');
    const onSave = jest.fn();
    const onDeleteEntry = jest.fn();
    const tracker = makeTracker({
      id: 'h-weight',
      name: 'Body Weight',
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
        {
          key: 'note',
          label: 'Schema Note',
          type: 'text',
          unit: null,
          required: false,
          options: [],
        },
      ],
    });

    const initialEntry: HabitEntryExistingRecord = {
      id: 'entry-old-1',
      entryDate: '2026-03-09',
      values: {
        weight: 71.5,
        note: 'fasted',
        old_metric: 99,
      },
      note: 'Weekly check-in',
      tags: ['morning'],
    };

    const screen = await renderWithTheme(
      <HabitEntrySheet
        scopeKey="acct-1:ws-1"
        tracker={tracker}
        canManage
        initialEntry={initialEntry}
        now={new Date('2026-03-10T10:00:00.000Z')}
        timeZone="UTC"
        onSave={onSave}
        onDeleteEntry={onDeleteEntry}
      />
    );

    expect(
      screen.getByTestId('habit-entry-sheet-dropped-fields-warning')
    ).toBeTruthy();
    expect(
      screen.getByText(
        formatMessage(en.habitsEntryDroppedFieldsDescription, {
          fields: 'old_metric',
        })
      )
    ).toBeTruthy();

    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-primary-input'),
      '71.2'
    );
    await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        entryId: 'entry-old-1',
        values: { weight: 71.2, note: 'fasted' },
        serverDroppedKeys: ['old_metric'],
      })
    );

    await fireEvent.press(screen.getByTestId('habit-entry-sheet-delete'));
    const deleteDialog = screen.getByTestId('habit-entry-sheet-delete-dialog');
    expect(
      within(deleteDialog).getByText(/Body Weight · 2026-03-09 · 71\.5 kg/)
    ).toBeTruthy();
    await fireEvent.press(
      within(deleteDialog).getByText(en.habitsDeleteEntryAction)
    );
    expect(onDeleteEntry).toHaveBeenCalledWith('entry-old-1');
  });

  it('resets state on scopeKey, tracker, or entry change, ignores late errors, and keeps touched fields on fresh data', async () => {
    let rejectStale: ((err: Error) => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectStale = reject;
        })
    );
    const trackerA = makeTracker({ id: 'h-1', name: 'Water' });
    const trackerB = makeTracker({
      id: 'h-2',
      name: 'Push-Ups',
      primaryMetricKey: 'count',
      inputSchema: [
        {
          key: 'count',
          label: 'Count',
          type: 'number',
          unit: null,
          required: true,
          options: [],
        },
      ],
    });

    const screen = await renderWithTheme(
      <HabitEntrySheet
        scopeKey="acct-1:ws-1"
        tracker={trackerA}
        canManage
        currentPeriodTotal={2}
        now={new Date('2026-03-10T10:00:00.000Z')}
        timeZone="UTC"
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-note'),
      'Keep my note'
    );
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitEntrySheet
          scopeKey="acct-1:ws-1"
          tracker={trackerA}
          canManage
          currentPeriodTotal={5}
          now={new Date('2026-03-10T10:00:00.000Z')}
          timeZone="UTC"
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('habit-entry-sheet-note').props.value).toBe(
      'Keep my note'
    );
    expect(
      screen.getByTestId('habit-entry-sheet-primary-input').props.value
    ).toBe('5');

    await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitEntrySheet
          scopeKey="acct-2:ws-2"
          tracker={trackerB}
          canManage
          currentPeriodTotal={0}
          now={new Date('2026-03-10T10:00:00.000Z')}
          timeZone="UTC"
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('habit-entry-sheet-note').props.value).toBe('');
    expect(
      screen.getByTestId('habit-entry-sheet-primary-input').props.value
    ).toBe('');

    await act(async () => {
      rejectStale?.(new Error('Stale account error'));
    });
    expect(screen.queryByText('Stale account error')).toBeNull();
  });

  it('prompts discard on Android BackHandler and enforces loading, empty, error, offline, no-permission, and canManage', async () => {
    const en = getMessages('en');
    const onBack = jest.fn();
    const onRetry = jest.fn();
    let hardwareBackCallback: (() => boolean) | undefined;
    const backSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        hardwareBackCallback = handler as () => boolean;
        return { remove: jest.fn() };
      });

    try {
      const tracker = makeTracker({ name: 'Private Habit' });
      const screen = await renderWithTheme(
        <HabitEntrySheet
          scopeKey="acct-1:ws-1"
          tracker={tracker}
          canManage
          now={new Date('2026-03-10T10:00:00.000Z')}
          timeZone="UTC"
          onBack={onBack}
          onSave={jest.fn()}
        />
      );

      await fireEvent.changeText(
        screen.getByTestId('habit-entry-sheet-note'),
        'Unsaved draft'
      );
      await act(async () => {
        hardwareBackCallback?.();
      });
      expect(onBack).not.toHaveBeenCalled();
      expect(
        screen.getByTestId('habit-entry-sheet-discard-dialog')
      ).toBeTruthy();

      await fireEvent.press(
        within(
          screen.getByTestId('habit-entry-sheet-discard-dialog')
        ).getByText(en.guestDiscardAction)
      );
      expect(onBack).toHaveBeenCalledTimes(1);

      await screen.rerender(
        <ThemeProvider reducedMotion>
          <HabitEntrySheet
            status="no-permission"
            scopeKey="acct-1:ws-1"
            tracker={tracker}
            now={new Date('2026-03-10T10:00:00.000Z')}
            timeZone="UTC"
            onSave={jest.fn()}
          />
        </ThemeProvider>
      );
      expect(screen.getByText(en.habitsTitle)).toBeTruthy();
      expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
      expect(screen.queryByText(/Private Habit/)).toBeNull();
      expect(screen.queryByTestId('habit-entry-sheet-save')).toBeNull();
      expect(screen.queryByTestId('habit-entry-sheet-footer')).toBeNull();

      await screen.rerender(
        <ThemeProvider reducedMotion>
          <HabitEntrySheet
            status="error"
            scopeKey="acct-1:ws-1"
            tracker={null}
            timeZone="UTC"
            onRetry={onRetry}
          />
        </ThemeProvider>
      );
      await fireEvent.press(screen.getByText(en.commonRetry));
      expect(onRetry).toHaveBeenCalledTimes(1);

      await screen.rerender(
        <ThemeProvider reducedMotion>
          <HabitEntrySheet
            status="ready"
            offline
            canManage={false}
            scopeKey="acct-1:ws-1"
            tracker={tracker}
            now={new Date('2026-03-10T10:00:00.000Z')}
            timeZone="UTC"
            onSave={jest.fn()}
          />
        </ThemeProvider>
      );
      expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
      expect(screen.queryByTestId('habit-entry-sheet-save')).toBeNull();

      await screen.rerender(
        <ThemeProvider reducedMotion>
          <HabitEntrySheet
            status="loading"
            scopeKey="acct-1:ws-1"
            tracker={null}
            timeZone="UTC"
          />
        </ThemeProvider>
      );
      expect(screen.getByLabelText(en.commonLoading)).toBeTruthy();
    } finally {
      backSpy.mockRestore();
    }
  });

  it('keeps typed text during momentary tracker=null reload, keeps edits made during save, calls onBack on clean screen save, closes sheet on scope change, defaults canManage false, and avoids stale baseline / midnight freeze', async () => {
    let resolveSave: (() => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    const onBack = jest.fn();
    const onClose = jest.fn();
    const trackerA = makeTracker({ id: 'h-1', name: 'Water' });
    const trackerB = makeTracker({ id: 'h-2', name: 'Stretch' });

    // Omitted canManage defaults to false
    const screen = await renderWithTheme(
      <HabitEntrySheet
        scopeKey="acct-1:ws-1"
        tracker={trackerA}
        timeZone="UTC"
        now={new Date('2026-03-10T10:00:00.000Z')}
        onSave={onSave}
        onBack={onBack}
      />
    );
    expect(screen.queryByTestId('habit-entry-sheet-save')).toBeNull();

    // Enable canManage, type note, then simulate momentary loading reload passing tracker={null}
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitEntrySheet
          scopeKey="acct-1:ws-1"
          tracker={trackerA}
          canManage
          currentPeriodTotal={2}
          timeZone="UTC"
          now={new Date('2026-03-10T10:00:00.000Z')}
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );
    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-note'),
      'Typed before reload'
    );
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitEntrySheet
          scopeKey="acct-1:ws-1"
          status="loading"
          tracker={null}
          canManage
          timeZone="UTC"
          now={new Date('2026-03-10T10:00:00.000Z')}
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );
    // Leaving during reload still asks before discarding
    await fireEvent.press(screen.getByLabelText('Back'));
    expect(screen.getByTestId('habit-entry-sheet-discard-dialog')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Cancel'));

    // Reload finishes with fresh untouched total=5; typed note survives
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitEntrySheet
          scopeKey="acct-1:ws-1"
          status="ready"
          tracker={trackerA}
          canManage
          currentPeriodTotal={5}
          timeZone="UTC"
          now={new Date('2026-03-10T10:00:00.000Z')}
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('habit-entry-sheet-note').props.value).toBe(
      'Typed before reload'
    );

    // Reverting note back to '' leaves sheet clean (baseline updated with untouched total=5)
    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-note'),
      ''
    );
    await fireEvent.press(screen.getByLabelText('Back'));
    expect(onBack).toHaveBeenCalledTimes(1);

    // Typing during in-flight save keeps text and does not dismiss
    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-note'),
      'First save'
    );
    await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
    await fireEvent.changeText(
      screen.getByTestId('habit-entry-sheet-note'),
      'Typed while saving'
    );
    await act(async () => {
      resolveSave?.();
      await Promise.resolve();
    });
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('habit-entry-sheet-note').props.value).toBe(
      'Typed while saving'
    );

    // Clean save in screen mode dismisses via onBack
    onSave.mockResolvedValueOnce(undefined);
    await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
    expect(onBack).toHaveBeenCalledTimes(2);

    // Sheet mode closes itself when tracker changes while visible, and recomputes today on reopen
    await screen.unmount();
    jest.useFakeTimers({
      doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'],
    });
    try {
      jest.setSystemTime(new Date('2026-03-10T23:59:00.000Z'));
      const sheet = await render(
        <ThemeProvider reducedMotion>
          <HabitEntrySheet
            presentation="sheet"
            visible
            scopeKey="acct-1:ws-1"
            tracker={trackerA}
            canManage
            timeZone="UTC"
            onClose={onClose}
            onSave={onSave}
          />
        </ThemeProvider>
      );
      expect(
        sheet.getByTestId('habit-entry-sheet-date').props.accessibilityValue
          .text
      ).toBe('2026-03-10');

      await sheet.rerender(
        <ThemeProvider reducedMotion>
          <HabitEntrySheet
            presentation="sheet"
            visible
            scopeKey="acct-1:ws-1"
            tracker={trackerB}
            canManage
            timeZone="UTC"
            onClose={onClose}
            onSave={onSave}
          />
        </ThemeProvider>
      );
      expect(onClose).toHaveBeenCalledTimes(1);

      // Hide then reopen after midnight => today updates to 2026-03-11
      await sheet.rerender(
        <ThemeProvider reducedMotion>
          <HabitEntrySheet
            presentation="sheet"
            visible={false}
            scopeKey="acct-1:ws-1"
            tracker={trackerB}
            canManage
            timeZone="UTC"
            onClose={onClose}
            onSave={onSave}
          />
        </ThemeProvider>
      );
      jest.setSystemTime(new Date('2026-03-11T00:05:00.000Z'));
      await sheet.rerender(
        <ThemeProvider reducedMotion>
          <HabitEntrySheet
            presentation="sheet"
            visible
            scopeKey="acct-1:ws-1"
            tracker={trackerB}
            canManage
            timeZone="UTC"
            onClose={onClose}
            onSave={onSave}
          />
        </ThemeProvider>
      );
      expect(
        sheet.getByTestId('habit-entry-sheet-date').props.accessibilityValue
          .text
      ).toBe('2026-03-11');
    } finally {
      jest.useRealTimers();
    }
  });
});
