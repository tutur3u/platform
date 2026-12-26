import React from 'react';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { AppListScreen, type AppModuleItem } from './AppListScreen';

const sampleApps: AppModuleItem[] = [
  {
    id: 'tasks',
    name: 'Tasks',
    description: 'Manage your work',
    category: 'work',
    icon: 'checkbox-outline',
    tone: 'blue',
    pinned: true,
  },
  {
    id: 'calendar',
    name: 'Calendar',
    description: 'Schedule events',
    category: 'work',
    icon: 'calendar-outline',
    tone: 'green',
    recent: true,
  },
  {
    id: 'finance',
    name: 'Finance',
    description: 'Track budgets',
    category: 'money',
    icon: 'wallet-outline',
    tone: 'orange',
    hidden: true,
  },
];

describe('AppListScreen', () => {
  test('renders pinned, recents, and category sections and selects an app', async () => {
    const onSelectApp = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <AppListScreen
          status="ready"
          apps={sampleApps}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onSelectApp={onSelectApp}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Pinned')).toBeOnTheScreen();
    expect(screen.getByText('Recents')).toBeOnTheScreen();
    expect(screen.getByText('Work')).toBeOnTheScreen();
    expect(screen.queryByText('Finance')).toBeNull();

    await fireEvent.press(screen.getByTestId('app-item-pinned-tasks'));
    expect(onSelectApp).toHaveBeenCalledWith(sampleApps[0]);
  });

  test('reveals hidden matches during search and clears when no matches exist', async () => {
    const onSearchQueryChange = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <AppListScreen
          status="ready"
          apps={sampleApps}
          searchQuery="finance"
          onSearchQueryChange={onSearchQueryChange}
          onSelectApp={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByRole('header', { name: 'Hidden apps' })
    ).toBeOnTheScreen();
    const hiddenFinanceRow = screen.getByTestId('app-item-hidden-finance');
    expect(hiddenFinanceRow).toBeOnTheScreen();
    expect(within(hiddenFinanceRow).getByText('Hidden apps')).toBeOnTheScreen();
    expect(screen.getByText('Finance')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <AppListScreen
          status="ready"
          apps={sampleApps}
          searchQuery="nope"
          onSearchQueryChange={onSearchQueryChange}
          onSelectApp={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('No matching apps')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Clear search'));
    expect(onSearchQueryChange).toHaveBeenCalledWith('');
  });

  test('keeps saved apps visible while offline and renders loading and no-permission states', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <AppListScreen
          status="ready"
          offline
          apps={sampleApps}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onSelectApp={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByTestId('app-item-recent-calendar')).toBeOnTheScreen();
    const workCalendarRow = screen.getByTestId(
      'app-item-category-work-calendar'
    );
    expect(workCalendarRow).toBeOnTheScreen();
    expect(within(workCalendarRow).getByText('Calendar')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <AppListScreen
          status="loading"
          apps={[]}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onSelectApp={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <AppListScreen
          status="no-permission"
          apps={[]}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onSelectApp={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
  });
});
