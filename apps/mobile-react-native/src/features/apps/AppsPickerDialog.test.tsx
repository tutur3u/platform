import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { AppLauncherPins } from './AppLauncherPins';
import { AppsPickerDialog } from './AppsPickerDialog';
import { computePinnedColumns, type PickerAppItem } from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);

const SAMPLE_APPS: readonly PickerAppItem[] = [
  {
    id: 'tasks',
    name: 'Tasks',
    description: 'Manage work',
    category: 'work',
    icon: 'checkbox-outline',
    tone: 'blue',
  },
  {
    id: 'calendar',
    name: 'Calendar',
    description: 'Upcoming events',
    category: 'work',
    icon: 'calendar-outline',
    tone: 'green',
  },
  {
    id: 'documents',
    name: 'Documents',
    description: 'Edit docs',
    category: 'work',
    icon: 'document-text-outline',
    tone: 'purple',
  },
  {
    id: 'finance',
    name: 'Finance',
    description: 'Wallets and budgets',
    category: 'money',
    icon: 'wallet-outline',
    tone: 'orange',
    hidden: true,
  },
  {
    id: 'inventory',
    name: 'Inventory',
    description: 'Stock and products',
    category: 'tools',
    icon: 'cube-outline',
    tone: 'teal',
    allowed: false,
  },
  {
    id: 'cms',
    name: 'CMS',
    description: 'Publishing',
    category: 'tools',
    icon: 'newspaper-outline',
    tone: 'pink',
    workspaceEnabled: false,
  },
  {
    id: 'settings',
    name: 'Settings',
    description: 'Preferences',
    category: 'tools',
    icon: 'settings-outline',
    tone: 'gray',
  },
];

describe('AppsPickerDialog & AppLauncherPins', () => {
  it('hides apps the person may not use in sections and search, and launches unique match on submit', async () => {
    const onOpenApp = jest.fn();
    const screen = await wrap(
      <AppsPickerDialog
        scopeKey="user-1:ws-1"
        visible
        apps={SAMPLE_APPS}
        allowedAppIds={['tasks', 'calendar', 'documents', 'finance']}
        pinnedAppIds={['tasks', 'inventory', 'cms']}
        recentAppIds={['calendar', 'inventory']}
        onOpenApp={onOpenApp}
        onClose={jest.fn()}
      />
    );

    expect(screen.getByTestId('pinned-tasks')).toBeTruthy();
    expect(screen.queryByTestId('pinned-inventory')).toBeNull();
    expect(screen.queryByTestId('pinned-cms')).toBeNull();
    expect(screen.queryByText('Inventory')).toBeNull();
    expect(screen.queryByText('CMS')).toBeNull();
    expect(screen.queryByText('Settings')).toBeNull();

    const search = screen.getByTestId('apps-picker-search');

    // Searching for a disallowed app finds nothing and does not launch.
    await fireEvent.changeText(search, 'inventory');
    expect(screen.getByTestId('apps-picker-no-matches')).toBeTruthy();
    await fireEvent(search, 'submitEditing');
    expect(onOpenApp).not.toHaveBeenCalled();

    // Searching "Notes" matches Documents (matching Flutter apps_hub_results.dart).
    await fireEvent.changeText(search, 'Notes');
    expect(screen.getByTestId('apps-picker-result-documents')).toBeTruthy();
    await fireEvent(search, 'submitEditing');
    expect(onOpenApp).toHaveBeenCalledTimes(1);
    expect(onOpenApp).toHaveBeenCalledWith(SAMPLE_APPS[2]);

    // Hidden matches appear under Hidden apps but cannot be launched from the dialog.
    await fireEvent.changeText(search, 'finance');
    expect(screen.getByTestId('apps-picker-hidden-finance')).toBeTruthy();
    await fireEvent(search, 'submitEditing');
    expect(onOpenApp).toHaveBeenCalledTimes(1);
  });

  it('clears search and closes on scopeKey change, clears search on close/reopen, and blocks launch while a draft is active', async () => {
    const onOpenApp = jest.fn();
    const onClose = jest.fn();
    const screen = await wrap(
      <AppsPickerDialog
        scopeKey="user-1:ws-1"
        visible
        apps={SAMPLE_APPS}
        hasBlockingDraft
        onOpenApp={onOpenApp}
        onClose={onClose}
      />
    );

    const search = screen.getByTestId('apps-picker-search');
    await fireEvent.changeText(search, 'calendar');
    await fireEvent(search, 'submitEditing');
    expect(onOpenApp).not.toHaveBeenCalled();

    // Closing and reopening in the same scopeKey clears the stale search query.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsPickerDialog
          scopeKey="user-1:ws-1"
          visible={false}
          apps={SAMPLE_APPS}
          onOpenApp={onOpenApp}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsPickerDialog
          scopeKey="user-1:ws-1"
          visible
          apps={SAMPLE_APPS}
          onOpenApp={onOpenApp}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('apps-picker-search').props.value).toBe('');

    await fireEvent.changeText(
      screen.getByTestId('apps-picker-search'),
      'tasks'
    );
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsPickerDialog
          scopeKey="user-2:ws-2"
          visible
          apps={SAMPLE_APPS}
          onOpenApp={onOpenApp}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('apps-picker-search').props.value).toBe('');
  });

  it('defaults canManagePins and AppLauncherPins canManage to false and moves Add pin to header when permitted', async () => {
    expect(computePinnedColumns(358, 1)).toBe(5);
    expect(computePinnedColumns(786, 1)).toBe(8);
    expect(computePinnedColumns(358, 2)).toBe(2);
    expect(computePinnedColumns(0, 1)).toBe(1);

    const onManage = jest.fn();
    const threeApps = SAMPLE_APPS.slice(0, 3);

    // Omitting canManage hides Add pin controls.
    const defaultPins = await wrap(
      <AppLauncherPins
        title="Pinned"
        apps={threeApps}
        containerWidth={358}
        onSelectApp={jest.fn()}
        onManage={onManage}
      />
    );
    expect(defaultPins.queryByTestId('pinned-add-tile')).toBeNull();
    expect(defaultPins.queryByTestId('pinned-add-header')).toBeNull();
    await defaultPins.unmount();

    const defaultPicker = await wrap(
      <AppsPickerDialog
        scopeKey="user-1:ws-1"
        visible
        apps={SAMPLE_APPS}
        pinnedAppIds={['tasks']}
        onOpenApp={jest.fn()}
        onManagePins={onManage}
        onClose={jest.fn()}
      />
    );
    expect(defaultPicker.queryByTestId('pinned-add-tile')).toBeNull();
    await defaultPicker.unmount();

    const screen = await wrap(
      <AppLauncherPins
        title="Pinned"
        apps={threeApps}
        canManage
        containerWidth={358}
        onSelectApp={jest.fn()}
        onManage={onManage}
      />
    );

    expect(screen.getByTestId('pinned-add-tile')).toBeTruthy();
    expect(screen.queryByTestId('pinned-add-header')).toBeNull();

    const fiveApps: PickerAppItem[] = [
      ...threeApps,
      {
        id: 'chat',
        name: 'Chat',
        category: 'communication',
        icon: 'chatbubble-outline',
      },
      {
        id: 'drive',
        name: 'Drive',
        category: 'work',
        icon: 'folder-outline',
      },
    ];

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppLauncherPins
          title="Pinned"
          apps={fiveApps}
          canManage
          containerWidth={358}
          onSelectApp={jest.fn()}
          onManage={onManage}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('pinned-add-tile')).toBeNull();
    expect(screen.getByTestId('pinned-add-header')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('pinned-add-header'));
    expect(onManage).toHaveBeenCalledTimes(1);
  });

  it('renders loading, empty, error with retry, offline, and no-permission states', async () => {
    const en = getMessages('en');
    const onRetry = jest.fn();

    const screen = await wrap(
      <AppsPickerDialog
        scopeKey="user-1:ws-1"
        visible
        status="loading"
        apps={[]}
        onOpenApp={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(screen.getByLabelText(en.commonLoading)).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsPickerDialog
          scopeKey="user-1:ws-1"
          visible
          status="error"
          apps={[]}
          onOpenApp={jest.fn()}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('apps-picker-error')).toBeTruthy();
    await fireEvent.press(screen.getByText(en.commonRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsPickerDialog
          scopeKey="user-1:ws-1"
          visible
          status="ready"
          offline
          apps={SAMPLE_APPS}
          onOpenApp={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('apps-picker-offline-banner')).toBeTruthy();
    expect(screen.getByTestId('apps-picker-item-tasks')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AppsPickerDialog
          scopeKey="user-1:ws-1"
          visible
          status="no-permission"
          apps={SAMPLE_APPS}
          onOpenApp={jest.fn()}
          onManagePins={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('apps-picker-no-permission')).toBeTruthy();
    expect(screen.queryByTestId('apps-picker-search')).toBeNull();
    expect(screen.queryByText('Tasks')).toBeNull();
  });
});
