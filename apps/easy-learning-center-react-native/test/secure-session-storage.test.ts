// Synthetic values only.
import * as SecureStore from 'expo-secure-store';
import { secureSessionStorage } from '../src/auth/secure-session-storage';

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const read = jest.mocked(SecureStore.getItemAsync);
const remove = () => secureSessionStorage.removeItem('test-session');

test('a deleted entry is gone', async () => {
  read.mockResolvedValue(null);
  await expect(remove()).resolves.toBeUndefined();
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledTimes(1);
});

test('a delete that reports success but leaves the entry fails', async () => {
  read.mockResolvedValue('kept');
  await expect(remove()).rejects.toThrow('kept the session');
});

test('a delete that cannot be checked fails', async () => {
  read.mockRejectedValue(new Error('keychain unavailable'));
  await expect(remove()).rejects.toThrow('keychain unavailable');
  // The same error on a normal read opens signed out.
  expect(await secureSessionStorage.getItem('test-session')).toBeNull();
});
