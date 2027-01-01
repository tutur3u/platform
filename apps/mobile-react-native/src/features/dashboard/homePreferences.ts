import { readLayout, type HomeLayout } from './homeLayout';

export interface HomePreferences {
  scope: string;
  load: () => Promise<HomeLayout>;
  /** Left out where the layout cannot be changed. */
  save?: (layout: HomeLayout) => Promise<void>;
}

/** Only layout choices are persisted. Use the authenticated account UUID. */
export function homePreferences(userId: string): HomePreferences {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(userId))
    throw new Error('Invalid Home account');
  const scope = 'home.layout.v1.' + userId.toLowerCase();
  return {
    scope,
    async load() {
      const store = await import('expo-secure-store');
      return readLayout(await store.getItemAsync(scope));
    },
    async save(layout) {
      const store = await import('expo-secure-store');
      await store.setItemAsync(scope, JSON.stringify(layout));
    },
  };
}
