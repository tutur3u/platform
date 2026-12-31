import * as Notifications from 'expo-notifications';
import { createPush } from '../src/push/device-push';

jest.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PUBLIC: 1 },
  dismissAllNotificationsAsync: jest.fn(async () => undefined),
  getDevicePushTokenAsync: jest.fn(async () => ({ data: 'synthetic-token' })),
  setNotificationChannelAsync: jest.fn(async () => null),
  setNotificationHandler: jest.fn(),
  unregisterForNotificationsAsync: jest.fn(async () => undefined),
}));

const unregister = jest.mocked(Notifications.unregisterForNotificationsAsync);
const deviceToken = jest.mocked(Notifications.getDevicePushTokenAsync);

beforeEach(() => {
  jest.useFakeTimers();
  deviceToken.mockClear();
});
afterEach(() => jest.useRealTimers());

test('a token is asked for only after the old one was given back', async () => {
  let finish = () => {};
  unregister.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(undefined);
      })
  );
  const push = createPush(true, 'Updates');
  const forgotten = push.forget();
  const asked = push.token();
  await jest.advanceTimersByTimeAsync(1_000);
  expect(deviceToken).not.toHaveBeenCalled();
  finish();
  await forgotten;
  expect((await asked).token).toBe('synthetic-token');
});

test('a phone that cannot give it back delays the next one only briefly', async () => {
  unregister.mockImplementationOnce(() => new Promise(() => {}));
  const push = createPush(true, 'Updates');
  void push.forget();
  const asked = push.token();
  await jest.advanceTimersByTimeAsync(2_000);
  expect((await asked).token).toBe('synthetic-token');

  unregister.mockRejectedValueOnce(new Error('synthetic'));
  await expect(push.forget()).rejects.toThrow('synthetic');
  expect((await push.token()).token).toBe('synthetic-token');
});

test('a sign-out during the wait ends the request for a token', async () => {
  let finish = () => {};
  unregister.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(undefined);
      })
  );
  const push = createPush(true, 'Updates');
  void push.forget();
  const refused = expect(push.token()).rejects.toThrow('signed out');
  await push.forget();
  finish();
  await refused;
  expect(deviceToken).not.toHaveBeenCalled();
  expect((await push.token()).token).toBe('synthetic-token');
});
