// The stored choice of a server, on a phone that may refuse to store it.
import * as SecureStore from 'expo-secure-store';

jest.mock('expo-secure-store', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
}));

const read = jest.mocked(SecureStore.getItem);
const write = jest.mocked(SecureStore.setItem);

/** The store as a fresh start of the app finds it. */
function start(stored: string | null) {
  read.mockReset().mockReturnValue(stored);
  write.mockReset();
  let store!: typeof import('../src/ui/preferences').stagingStore;
  jest.isolateModules(() => {
    store = require('../src/ui/preferences').stagingStore;
  });
  return store;
}

const refuse = () => {
  throw new Error('synthetic');
};

test('leaving staging counts even when the phone cannot store it', () => {
  const store = start('account-a');
  expect(store.stagingFor()).toBe('account-a');
  write.mockImplementation(refuse);
  store.setStagingFor(null);
  expect(store.stagingFor()).toBeNull();
  expect(store.stagingFor()).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

test('choosing staging counts even when the phone cannot store it', () => {
  const store = start(null);
  write.mockImplementation(refuse);
  store.setStagingFor('account-a');
  expect(store.stagingFor()).toBe('account-a');
});

test('a choice is stored, and leaving clears it', () => {
  const store = start('');
  expect(store.stagingFor()).toBeNull();
  store.setStagingFor('account-a');
  store.setStagingFor(null);
  expect(write.mock.calls.map(([, value]) => value)).toEqual(['account-a', '']);
});
