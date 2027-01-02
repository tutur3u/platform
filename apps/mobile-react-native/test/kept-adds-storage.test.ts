import * as SecureStore from 'expo-secure-store';
import { forgetEarlierInstall } from '../src/auth/first-launch';
import { KeptAdds } from '../src/data/kept-adds';
import { keptAddsEntry, keptAddsStorage } from '../src/data/kept-adds-storage';

jest.mock('expo-secure-store', () => {
  const items = new Map<string, string>();
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'unlocked, this phone only',
    getItemAsync: jest.fn(async (key: string) => items.get(key) ?? null),
    setItemAsync: jest.fn(
      async (key: string, value: string) => void items.set(key, value)
    ),
    deleteItemAsync: jest.fn(async (key: string) => void items.delete(key)),
  };
});

const add = {
  body: JSON.stringify({
    requestId: 'id-1',
    connectionId: 'c-1',
    title: 'Review',
    description: '',
    location: '',
    start_at: '2027-01-04T02:00:00.000Z',
    end_at: '2027-01-04T03:00:00.000Z',
  }),
  calendar: {
    connectionId: 'c-1',
    name: 'Work',
    accountEmail: 'me@example.test',
  },
  timeZone: 'UTC',
  sentAt: Date.now(),
};

/** Nobody left the account that adds. */
const open = new AbortController().signal;

test('the entry is for the unlocked phone alone', async () => {
  const kept = new KeptAdds(keptAddsEntry(keptAddsStorage));
  await kept.for('user-1', 'mine').write(add, open);
  expect(await kept.for('user-1', 'mine').read()).toEqual(add);
  await kept.forget('user-1');
  const { getItemAsync, setItemAsync, deleteItemAsync } =
    jest.mocked(SecureStore);
  for (const call of [
    ...getItemAsync.mock.calls,
    ...setItemAsync.mock.calls,
    ...deleteItemAsync.mock.calls,
  ]) {
    expect(call.at(-1)).toEqual({
      keychainAccessible: 'unlocked, this phone only',
    });
  }
  expect(setItemAsync).toHaveBeenCalled();
});

test('the first start after a new installation deletes what is left', async () => {
  const earlier = new KeptAdds(keptAddsEntry(keptAddsStorage));
  await earlier.for('user-1', 'mine').write(add, open);
  let set = false;
  const storage = forgetEarlierInstall(keptAddsStorage, {
    isSet: () => set,
    set: () => {
      set = true;
    },
    clear: () => {
      set = false;
    },
  });
  const kept = new KeptAdds(keptAddsEntry(storage));
  await kept.tidy();
  expect(await earlier.for('user-1', 'mine').read()).toBeNull();
  await kept.for('user-1', 'mine').write(add, open);
  expect(await kept.for('user-1', 'mine').read()).toEqual(add);
});
