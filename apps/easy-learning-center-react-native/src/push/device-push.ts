import { Platform } from 'react-native';
import {
  disabledPush,
  type PushClient,
  type PushPermission,
} from './push-client';

type Notifications = typeof import('expo-notifications');

/** Also named by the server, so Android files every alert under it. */
const CHANNEL = 'updates';
/** How long a new token waits for the old one to be given back. */
const FORGET_MS = 2_000;

/**
 * Alerts through the system's own service: APNs on iOS, Firebase on Android.
 * A build made without push support has no entitlement or Firebase project, so
 * the module is not even loaded there.
 */
export function createPush(enabled: boolean, channelName: string): PushClient {
  if (!enabled) return disabledPush;
  let api: Notifications;
  try {
    api = require('expo-notifications') as Notifications;
  } catch {
    // The installed build is older than this JavaScript.
    return disabledPush;
  }
  api.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
  /** Android 13 asks its question only once a channel exists. */
  const prepare = async () => {
    if (Platform.OS !== 'android') return;
    await api.setNotificationChannelAsync(CHANNEL, {
      name: channelName,
      importance: api.AndroidImportance.HIGH,
      lockscreenVisibility: api.AndroidNotificationVisibility.PUBLIC,
    });
  };
  let forgetting: Promise<unknown> = Promise.resolve();
  const read = (status: {
    granted: boolean;
    canAskAgain: boolean;
  }): PushPermission =>
    status.granted ? 'granted' : status.canAskAgain ? 'ask' : 'denied';

  return {
    permission: async () => read(await api.getPermissionsAsync()),
    request: async () => {
      await prepare();
      return read(
        await api.requestPermissionsAsync({
          ios: { allowAlert: true, allowSound: true, allowBadge: false },
        })
      );
    },
    token: async () => {
      // Until then the phone would hand out the token that is about to end.
      const waitedFor = forgetting;
      await waitedFor;
      if (waitedFor !== forgetting) throw new Error('signed out meanwhile');
      await prepare();
      const { data } = await api.getDevicePushTokenAsync();
      return {
        token: String(data),
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
      };
    },
    forget: async () => {
      const work = Promise.all([
        api.unregisterForNotificationsAsync(),
        api.dismissAllNotificationsAsync(),
      ]);
      forgetting = Promise.race([
        work.catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, FORGET_MS)),
      ]);
      await work;
    },
    onChange: (listener) => {
      const received = api.addNotificationReceivedListener(() => listener());
      const renewed = api.addPushTokenListener(() => listener());
      return () => {
        received.remove();
        renewed.remove();
      };
    },
    onTap: (listener) => {
      const opened = () => {
        api.clearLastNotificationResponse();
        listener();
      };
      const subscription = api.addNotificationResponseReceivedListener(opened);
      if (api.getLastNotificationResponse()) opened();
      return () => subscription.remove();
    },
  };
}
