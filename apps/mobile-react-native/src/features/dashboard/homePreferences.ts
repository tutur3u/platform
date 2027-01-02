import * as store from 'expo-secure-store';
import { Platform, Settings } from 'react-native';
import { readLayout, type HomeLayout } from './homeLayout';

export interface HomePreferences {
  scope: string;
  initial?: HomeLayout;
  load: () => Promise<HomeLayout>;
  /** Left out where the layout cannot be changed. */
  save?: (layout: HomeLayout) => Promise<void>;
}

/** Only layout choices are persisted. Use the authenticated account UUID. */
export function homePreferences(
  userId: string,
  workspaceId: string,
  initial: HomeLayout
): HomePreferences {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(userId))
    return { scope: 'readonly', load: async () => initial };
  if (!/^[a-z0-9_-]{1,128}$/iu.test(workspaceId))
    return { scope: 'readonly', load: async () => initial };
  const scope = 'home.connected.v1.' + userId.toLowerCase() + '.' + workspaceId;
  const options = { keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  // Each workspace needs its own marker because keychain entries survive removal.
  const marker = scope + '.installed';
  return {
    scope,
    initial,
    async load() {
      if (Platform.OS === 'ios' && !Settings.get(marker)) return initial;
      return readLayout(await store.getItemAsync(scope, options), initial);
    },
    async save(layout) {
      await store.setItemAsync(scope, JSON.stringify(layout), options);
      if (Platform.OS === 'ios') Settings.set({ [marker]: 1 });
    },
  };
}
