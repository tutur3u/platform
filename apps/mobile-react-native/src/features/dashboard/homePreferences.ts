import * as store from 'expo-secure-store';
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
  return {
    scope,
    initial,
    async load() {
      return readLayout(await store.getItemAsync(scope), initial);
    },
    async save(layout) {
      await store.setItemAsync(scope, JSON.stringify(layout));
    },
  };
}
