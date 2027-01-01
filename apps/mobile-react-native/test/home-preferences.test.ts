import * as store from 'expo-secure-store';
import { Settings } from 'react-native';
import { homePreferences } from '../src/features/dashboard/homePreferences';
import type { HomeLayout } from '../src/features/dashboard/homeLayout';

jest.mock('react-native/Libraries/Settings/Settings', () => {
  const values = new Map<string, unknown>();
  return {
    __esModule: true,
    default: {
      get: (key: string) => values.get(key),
      set: (settings: Record<string, unknown>) => {
        for (const [key, value] of Object.entries(settings))
          values.set(key, value);
      },
    },
  };
});

jest.mock('expo-secure-store', () => {
  const saved = new Map<string, string>();
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
    getItemAsync: jest.fn(async (key: string) => saved.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) =>
      saved.set(key, value)
    ),
  };
});

const initial: HomeLayout = [{ id: 'tasks', wide: false }];
const user = '11111111-1111-4111-8111-111111111111';

test('an empty layout survives restart without hiding cards in another workspace or account', async () => {
  const first = homePreferences(user, 'one', initial);
  await first.save?.([]);
  expect(await homePreferences(user, 'one', initial).load()).toEqual([]);
  expect(await homePreferences(user, 'two', initial).load()).toEqual(initial);
  expect(
    await homePreferences(
      '22222222-2222-4222-8222-222222222222',
      'one',
      initial
    ).load()
  ).toEqual(initial);
});

test('an invalid scope never writes shared preferences', async () => {
  const invalid = homePreferences(user, '../one', initial);
  expect(invalid.save).toBeUndefined();
  expect(await invalid.load()).toEqual(initial);
});

test('reinstall ignores every earlier workspace and saving one cannot revive another', async () => {
  const markers = new Map<string, unknown>();
  const read = jest
    .spyOn(Settings, 'get')
    .mockImplementation((key) => markers.get(key));
  const write = jest.spyOn(Settings, 'set').mockImplementation((values) => {
    for (const [key, value] of Object.entries(values)) markers.set(key, value);
  });
  try {
    const one = homePreferences(user, 'one', initial);
    const two = homePreferences(user, 'two', initial);
    await one.save?.([]);
    await two.save?.([]);
    expect(store.setItemAsync).toHaveBeenCalledWith(two.scope, '[]', {
      keychainAccessible: 6,
    });
    expect(await two.load()).toEqual([]);
    expect(store.getItemAsync).toHaveBeenCalledWith(two.scope, {
      keychainAccessible: 6,
    });
    markers.clear();
    jest.mocked(store.getItemAsync).mockClear();
    expect(await one.load()).toEqual(initial);
    await one.save?.([]);
    expect(await two.load()).toEqual(initial);
    expect(store.getItemAsync).not.toHaveBeenCalled();
  } finally {
    read.mockRestore();
    write.mockRestore();
  }
});
