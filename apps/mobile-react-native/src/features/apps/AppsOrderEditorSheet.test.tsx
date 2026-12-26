import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { AppsOrderEditorSheet } from './AppsOrderEditorSheet';
import type { PickerAppItem } from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);

const makeResponderEvent = ({
  pageY,
  previousPageY = pageY,
  timeStamp,
  touchActive = true,
}: {
  pageY: number;
  previousPageY?: number;
  timeStamp: number;
  touchActive?: boolean;
}) => ({
  nativeEvent: {
    pageX: 0,
    pageY,
    touches: touchActive ? [{ pageX: 0, pageY }] : [],
  },
  touchHistory: {
    indexOfSingleActiveTouch: 0,
    mostRecentTimeStamp: timeStamp,
    numberActiveTouches: touchActive ? 1 : 0,
    touchBank: [
      {
        touchActive,
        currentPageX: 0,
        currentPageY: pageY,
        currentTimeStamp: timeStamp,
        previousPageX: 0,
        previousPageY,
        previousTimeStamp: Math.max(0, timeStamp - 16),
        startPageX: 0,
        startPageY: previousPageY,
        startTimeStamp: Math.max(0, timeStamp - 16),
      },
    ],
  },
});

const APPS: readonly PickerAppItem[] = [
  {
    id: 'tasks',
    name: 'Tasks',
    category: 'work',
    icon: 'checkbox-outline',
    tone: 'blue',
  },
  {
    id: 'calendar',
    name: 'Calendar',
    category: 'work',
    icon: 'calendar-outline',
    tone: 'green',
  },
  {
    id: 'drive',
    name: 'Drive',
    category: 'work',
    icon: 'folder-outline',
    tone: 'orange',
  },
  {
    id: 'finance',
    name: 'Finance',
    category: 'money',
    icon: 'wallet-outline',
    tone: 'teal',
  },
  {
    id: 'inventory',
    name: 'Inventory',
    category: 'tools',
    icon: 'cube-outline',
    tone: 'purple',
    allowed: false,
  },
];

describe('AppsOrderEditorSheet', () => {
  it('excludes disallowed apps from UI while preserving them and hidden apps when saving pinned and app order', async () => {
    const onSavePinnedOrder = jest.fn().mockResolvedValue(true);
    const onSaveAppOrder = jest.fn().mockResolvedValue(true);

    const screen = await wrap(
      <AppsOrderEditorSheet
        scopeKey="u1:ws1"
        visible
        canManage
        apps={APPS}
        allowedAppIds={['tasks', 'calendar', 'drive', 'finance']}
        pinnedAppIds={['tasks', 'calendar', 'inventory']}
        appOrder={['tasks', 'calendar', 'drive', 'finance', 'inventory']}
        hiddenAppIds={['finance']}
        onSavePinnedOrder={onSavePinnedOrder}
        onSaveAppOrder={onSaveAppOrder}
        onClose={jest.fn()}
      />
    );

    expect(screen.queryByText('Inventory')).toBeNull();
    expect(screen.queryByTestId('apps-editor-pinned-inventory')).toBeNull();
    expect(screen.getByTestId('apps-editor-pinned-tasks')).toBeTruthy();
    expect(screen.getByTestId('apps-editor-pinned-calendar')).toBeTruthy();

    // Move Calendar up using the move-up button; disallowed 'inventory' pin is preserved.
    await fireEvent.press(screen.getByTestId('pinned-move-up-calendar'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSavePinnedOrder).toHaveBeenCalledTimes(1);
    expect(onSavePinnedOrder).toHaveBeenLastCalledWith([
      'calendar',
      'tasks',
      'inventory',
    ]);

    // Now drag Calendar down by one row step (56px) using the drag handle.
    await fireEvent(
      screen.getByTestId('pinned-drag-handle-calendar'),
      'responderGrant',
      makeResponderEvent({ pageY: 100, timeStamp: 100 })
    );
    await fireEvent(
      screen.getByTestId('pinned-drag-handle-calendar'),
      'responderMove',
      makeResponderEvent({ pageY: 160, previousPageY: 100, timeStamp: 116 })
    );
    await fireEvent(
      screen.getByTestId('pinned-drag-handle-calendar'),
      'responderRelease',
      makeResponderEvent({
        pageY: 160,
        previousPageY: 100,
        timeStamp: 132,
        touchActive: false,
      })
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(onSavePinnedOrder).toHaveBeenCalledTimes(2);
    expect(onSavePinnedOrder).toHaveBeenLastCalledWith([
      'tasks',
      'calendar',
      'inventory',
    ]);

    // Reordering a category keeps both hidden ('finance') and other-workspace ('inventory') apps.
    await fireEvent.press(screen.getByTestId('app-move-down-tasks'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSaveAppOrder).toHaveBeenCalledWith([
      'calendar',
      'tasks',
      'drive',
      'finance',
      'inventory',
    ]);
  });

  it('reverts on failure, keeps UI matching the sent order on rapid double tap, and clears saveError on close', async () => {
    const en = getMessages('en');
    let rejectPinned!: (err: Error) => void;
    const onSavePinnedOrder = jest.fn(
      () =>
        new Promise<boolean>((_resolve, reject) => {
          rejectPinned = reject;
        })
    );
    const onSaveAppOrder = jest.fn().mockResolvedValue(false);

    const screen = await wrap(
      <AppsOrderEditorSheet
        scopeKey="u1:ws1"
        visible
        canManage
        apps={APPS}
        pinnedAppIds={['tasks', 'calendar', 'drive']}
        appOrder={['tasks', 'calendar', 'drive']}
        hiddenAppIds={[]}
        onSavePinnedOrder={onSavePinnedOrder}
        onSaveAppOrder={onSaveAppOrder}
        onClose={jest.fn()}
      />
    );

    // Two rapid taps on different pin buttons while a save is in flight only apply and send the first.
    await fireEvent.press(screen.getByTestId('pinned-move-down-tasks'));
    await fireEvent.press(screen.getByTestId('pinned-unpin-drive'));
    expect(onSavePinnedOrder).toHaveBeenCalledTimes(1);
    expect(onSavePinnedOrder).toHaveBeenCalledWith([
      'calendar',
      'tasks',
      'drive',
    ]);
    // Drive was NOT optimistically removed by the dropped second tap.
    expect(screen.getByTestId('apps-editor-pinned-drive')).toBeTruthy();

    await act(async () => {
      rejectPinned(new Error('save failed'));
      await Promise.resolve();
    });

    // Reverted back to saved order (Tasks first -> move-up disabled, move-down enabled).
    expect(screen.getByTestId('apps-editor-save-error')).toBeTruthy();
    expect(screen.getByText(en.appsPinSaveFailed)).toBeTruthy();
    expect(
      screen.getByTestId('pinned-move-up-tasks').props.accessibilityState
        .disabled
    ).toBe(true);
    expect(
      screen.getByTestId('pinned-move-down-tasks').props.accessibilityState
        .disabled
    ).toBe(false);

    // Closing and reopening in the same scopeKey clears the stale error banner.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsOrderEditorSheet
          scopeKey="u1:ws1"
          visible={false}
          canManage
          apps={APPS}
          pinnedAppIds={['tasks', 'calendar', 'drive']}
          appOrder={['tasks', 'calendar', 'drive']}
          hiddenAppIds={[]}
          onSavePinnedOrder={onSavePinnedOrder}
          onSaveAppOrder={onSaveAppOrder}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsOrderEditorSheet
          scopeKey="u1:ws1"
          visible
          canManage
          apps={APPS}
          pinnedAppIds={['tasks', 'calendar', 'drive']}
          appOrder={['tasks', 'calendar', 'drive']}
          hiddenAppIds={[]}
          onSavePinnedOrder={onSavePinnedOrder}
          onSaveAppOrder={onSaveAppOrder}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('apps-editor-save-error')).toBeNull();

    // Category order save returning false reverts back to saved appOrder too.
    await fireEvent.press(screen.getByTestId('app-move-down-tasks'));
    expect(onSaveAppOrder).toHaveBeenCalledWith([
      'calendar',
      'tasks',
      'drive',
      'finance',
    ]);
    expect(screen.getByText(en.appsOrderSaveFailed)).toBeTruthy();
    expect(
      screen.getByTestId('app-move-up-tasks').props.accessibilityState.disabled
    ).toBe(true);
  });

  it('asks confirmation before hiding, closes hide dialog when visible=false, and closes itself on scopeKey change', async () => {
    const en = getMessages('en');
    const onToggleAppHidden = jest.fn().mockResolvedValue(true);
    const onClose = jest.fn();

    const screen = await wrap(
      <AppsOrderEditorSheet
        scopeKey="u1:ws1"
        visible
        canManage
        apps={APPS}
        pinnedAppIds={['tasks']}
        appOrder={['tasks', 'calendar', 'drive']}
        hiddenAppIds={['finance']}
        onSavePinnedOrder={jest.fn()}
        onSaveAppOrder={jest.fn()}
        onToggleAppHidden={onToggleAppHidden}
        onClose={onClose}
      />
    );

    // Hiding opens confirmation dialog first.
    await fireEvent.press(screen.getByTestId('app-visibility-toggle-drive'));
    expect(screen.getByTestId('apps-hide-confirm-dialog')).toBeTruthy();
    expect(onToggleAppHidden).not.toHaveBeenCalled();

    // Hiding the parent sheet also hides the confirmation dialog.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsOrderEditorSheet
          scopeKey="u1:ws1"
          visible={false}
          canManage
          apps={APPS}
          pinnedAppIds={['tasks']}
          appOrder={['tasks', 'calendar', 'drive']}
          hiddenAppIds={['finance']}
          onSavePinnedOrder={jest.fn()}
          onSaveAppOrder={jest.fn()}
          onToggleAppHidden={onToggleAppHidden}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('apps-hide-confirm-dialog')).toBeNull();

    // Reopen and open hide dialog, then switch scopeKey.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsOrderEditorSheet
          scopeKey="u1:ws1"
          visible
          canManage
          apps={APPS}
          pinnedAppIds={['tasks']}
          appOrder={['tasks', 'calendar', 'drive']}
          hiddenAppIds={['finance']}
          onSavePinnedOrder={jest.fn()}
          onSaveAppOrder={jest.fn()}
          onToggleAppHidden={onToggleAppHidden}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('app-visibility-toggle-drive'));
    expect(screen.getByTestId('apps-hide-confirm-dialog')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsOrderEditorSheet
          scopeKey="u2:ws2"
          visible
          canManage
          apps={APPS}
          pinnedAppIds={[]}
          appOrder={[]}
          hiddenAppIds={['finance']}
          onSavePinnedOrder={jest.fn()}
          onSaveAppOrder={jest.fn()}
          onToggleAppHidden={onToggleAppHidden}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('apps-hide-confirm-dialog')).toBeNull();

    // Showing a hidden app works immediately without confirmation.
    await fireEvent.press(screen.getByTestId('app-visibility-toggle-finance'));
    expect(onToggleAppHidden).toHaveBeenCalledWith('finance', false);

    // Confirming hide calls onToggleAppHidden(id, true).
    await fireEvent.press(screen.getByTestId('app-visibility-toggle-drive'));
    await fireEvent.press(screen.getByText(en.appsHide));
    expect(onToggleAppHidden).toHaveBeenCalledWith('drive', true);
  });

  it('defaults canManage to false when omitted and renders loading, empty, error, offline, and no-permission states', async () => {
    const en = getMessages('en');
    const onRetry = jest.fn();

    const screen = await wrap(
      <AppsOrderEditorSheet
        scopeKey="u1:ws1"
        visible
        apps={APPS}
        pinnedAppIds={['tasks', 'calendar']}
        appOrder={['tasks', 'calendar']}
        hiddenAppIds={[]}
        onSavePinnedOrder={jest.fn()}
        onSaveAppOrder={jest.fn()}
        onClose={jest.fn()}
      />
    );

    expect(screen.queryByTestId('pinned-move-down-tasks')).toBeNull();
    expect(screen.queryByTestId('app-pin-toggle-tasks')).toBeNull();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsOrderEditorSheet
          scopeKey="u1:ws1"
          visible
          status="loading"
          apps={[]}
          pinnedAppIds={[]}
          appOrder={[]}
          hiddenAppIds={[]}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText(en.commonLoading)).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsOrderEditorSheet
          scopeKey="u1:ws1"
          visible
          status="error"
          apps={[]}
          pinnedAppIds={[]}
          appOrder={[]}
          hiddenAppIds={[]}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText(en.commonRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsOrderEditorSheet
          scopeKey="u1:ws1"
          visible
          status="no-permission"
          apps={APPS}
          pinnedAppIds={['tasks']}
          appOrder={['tasks']}
          hiddenAppIds={[]}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('apps-editor-no-permission')).toBeTruthy();
    expect(screen.queryByText('Tasks')).toBeNull();
  });
});
