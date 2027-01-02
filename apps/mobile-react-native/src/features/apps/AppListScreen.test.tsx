import React from 'react';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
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

  test('joins the rows of a section and shows the logo of each app', async () => {
    const shown = sampleApps.map(({ id, name, category, icon }) => ({
      id,
      name,
      category,
      icon,
    }));
    await render(
      <ThemeProvider reducedMotion>
        <AppListScreen
          status="ready"
          apps={shown}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onSelectApp={jest.fn()}
        />
      </ThemeProvider>
    );
    const row = screen.getByTestId('app-item-category-work-tasks');
    const next = screen.getByTestId('app-item-category-work-calendar');
    for (const [item, logo] of [
      [row, 'app-logo-tasks'],
      [next, 'app-logo-calendar'],
    ] as const) {
      expect(
        within(item).getByTestId(logo, { includeHiddenElements: true })
      ).toBeTruthy();
    }
    // Any space here would also come between two rows that belong together.
    const spaces = [];
    for (let view = row.parent; view; view = view.parent) {
      const { gap, rowGap } = StyleSheet.flatten(view.props.style) ?? {};
      if (gap || rowGap) spaces.push(gap ?? rowGap);
    }
    expect(spaces).toEqual([]);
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
