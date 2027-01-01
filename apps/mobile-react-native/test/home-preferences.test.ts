import { homePreferences } from '../src/features/dashboard/homePreferences';
import type { HomeLayout } from '../src/features/dashboard/homeLayout';

jest.mock('expo-secure-store', () => {
  const saved = new Map<string, string>();
  return {
    getItemAsync: async (key: string) => saved.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => saved.set(key, value),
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
