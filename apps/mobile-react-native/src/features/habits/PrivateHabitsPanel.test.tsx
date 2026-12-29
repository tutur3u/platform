import { fireEvent, render } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import React from 'react';
import { ThemeProvider } from '../../ui';
import { HabitsScreen } from './HabitsScreen';
import { privateHabitStore, usePrivateHabits } from './usePrivateHabits';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
}));

const person = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const shared = jest.fn();

function Screen({ id }: { id: string }) {
  const controller = usePrivateHabits(id);
  return (
    <ThemeProvider mode="light">
      <HabitsScreen
        locale="vi"
        status="no-permission"
        offline
        privateHabits={controller}
        activeTab="overview"
        onTabChange={jest.fn()}
        habits={[]}
        searchQuery=""
        onSearchChange={jest.fn()}
        onQuickCheck={shared}
        onLogEntry={shared}
      />
    </ThemeProvider>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
  jest.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined);
});

it('logs privately without workspace access and isolates account changes', async () => {
  const screen = await render(<Screen id={person} />);
  await fireEvent.press(screen.getByTestId('private-habits-open'));
  await fireEvent.press(await screen.findByTestId('private-water-250'));
  expect(await screen.findByText('Nước · 250 mL')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('private-undo-water'));
  expect(await screen.findByText('Nước · 0 mL')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('private-water-500'));
  expect(await screen.findByText('Nước · 500 mL')).toBeTruthy();
  await screen.rerender(<Screen id={other} />);
  expect(await screen.findByText('Nước · 0 mL')).toBeTruthy();
  expect(screen.queryByText('Nước · 500 mL')).toBeNull();
  expect(shared).not.toHaveBeenCalled();
  expect(SecureStore.getItemAsync).toHaveBeenCalledWith(
    'habits.local.v1.' + other
  );
});

it('blocks duplicate taps and requires a read after an uncertain save', async () => {
  const store = privateHabitStore(person);
  await store.reload();
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error());
  const first = store.apply({ type: 'water', ml: 250 });
  expect(await store.apply({ type: 'water', ml: 250 })).toBe(false);
  expect(await first).toBe(false);
  expect(store.getSnapshot()).toMatchObject({ data: null, error: 'storage' });
  expect(await store.apply({ type: 'start' })).toBe(false);
  expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
  await store.reload();
  expect(store.getSnapshot().data?.days).toEqual({});
});

it('never falls back to a shared guest key', async () => {
  const store = privateHabitStore('');
  await store.reload();
  expect(store.getSnapshot().error).toBe('storage');
  expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
});
