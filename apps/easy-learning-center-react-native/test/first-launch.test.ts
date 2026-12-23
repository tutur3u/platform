// Synthetic values only.
import { forgetEarlierInstall } from '../src/auth/first-launch';

const KEY = 'test-session';

function build({ installed = false, removable = true } = {}) {
  const items = new Map([[KEY, 'earlier']]);
  const marker = {
    value: installed,
    isSet: () => marker.value,
    set: () => {
      marker.value = true;
    },
    clear: () => {
      marker.value = false;
    },
  };
  const storage = forgetEarlierInstall(
    {
      getItem: async (key) => items.get(key) ?? null,
      setItem: async (key, value) => void items.set(key, value),
      removeItem: async (key) => {
        if (!removable) throw new Error('keychain unavailable');
        items.delete(key);
      },
    },
    marker
  );
  return { items, marker, storage };
}

test('the first launch after a reinstall drops the earlier session', async () => {
  const { items, marker, storage } = build();
  // The auth client and the app read at the same time.
  expect(
    await Promise.all([storage.getItem(KEY), storage.getItem(KEY)])
  ).toEqual([null, null]);
  expect(items.size).toBe(0);
  expect(marker.value).toBe(true);
});

test('later launches keep the session', async () => {
  const { storage } = build({ installed: true });
  expect(await storage.getItem(KEY)).toBe('earlier');
});

test('a session saved after the first launch is kept', async () => {
  const { storage } = build();
  await storage.getItem(KEY);
  await storage.setItem(KEY, 'new');
  expect(await storage.getItem(KEY)).toBe('new');
});

test('a sign-out the keychain ignored is finished by the next launch', async () => {
  const { marker, storage } = build({ installed: true, removable: false });
  expect(await storage.getItem(KEY)).toBe('earlier');
  await expect(storage.removeItem(KEY)).rejects.toThrow('keychain');
  expect(marker.value).toBe(false);
});

test('an entry that cannot be removed is never read', async () => {
  const { marker, storage } = build({ removable: false });
  expect(await storage.getItem(KEY)).toBeNull();
  // The next launch tries again.
  expect(marker.value).toBe(false);
  await storage.setItem(KEY, 'new');
  expect(await storage.getItem(KEY)).toBe('new');
  expect(marker.value).toBe(true);
});
