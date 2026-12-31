import { useState } from 'react';
import { useColorScheme } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { Language } from '../l10n/strings';

export type ThemeChoice = 'system' | 'light' | 'dark';
const languageKey = 'easy.ui.language';
const themeKey = 'easy.ui.theme';

type PreferenceStore = {
  read: (key: string) => string | null;
  write: (key: string, value: string) => void;
};

const deviceStore: PreferenceStore = {
  read: (key) => {
    try {
      return SecureStore.getItem(key);
    } catch {
      return null;
    }
  },
  write: (key, value) => SecureStore.setItem(key, value),
};

const stagingKey = 'easy.server.staging';
/** Undefined until it is read once: what the app holds then counts. */
let stagingFor: string | null | undefined;

/** The account that chose staging. One that cannot be stored lasts until the app closes. */
export const stagingStore = {
  stagingFor: () => {
    if (stagingFor === undefined) {
      stagingFor = deviceStore.read(stagingKey) || null;
    }
    return stagingFor;
  },
  setStagingFor: (accountId: string | null) => {
    if (accountId === stagingStore.stagingFor()) return;
    stagingFor = accountId;
    try {
      deviceStore.write(stagingKey, accountId ?? '');
    } catch {}
  },
};

/** Choices that start from `from` and are forgotten with the page. */
export function useUnsavedPreferences(from: Preferences): Preferences {
  const [store] = useState((): PreferenceStore => ({
    read: (key) => (key === themeKey ? from.theme : from.language),
    write: () => {},
  }));
  return usePreferences(from.language, store);
}

export function usePreferences(
  deviceLanguage: Language,
  store: PreferenceStore = deviceStore
) {
  const [picked, setPicked] = useState<Language | null>(() => {
    const value = store.read(languageKey);
    return value === 'en' || value === 'vi' ? value : null;
  });
  const [theme, setTheme] = useState<ThemeChoice>(() => {
    const value = store.read(themeKey);
    return value === 'dark' || value === 'light' ? value : 'system';
  });
  const [failed, setFailed] = useState<string[]>([]);
  const deviceScheme = useColorScheme();
  const persist = (key: string, value: string) => {
    try {
      store.write(key, value);
      setFailed((old) => old.filter((item) => item !== key));
    } catch {
      setFailed((old) => (old.includes(key) ? old : [...old, key]));
    }
  };
  return {
    language: picked ?? deviceLanguage,
    theme,
    scheme:
      theme === 'system'
        ? deviceScheme === 'dark'
          ? ('dark' as const)
          : ('light' as const)
        : theme,
    saveFailed: failed.length > 0,
    onLanguage: (value: Language) => {
      setPicked(value);
      persist(languageKey, value);
    },
    onTheme: (value: ThemeChoice) => {
      setTheme(value);
      persist(themeKey, value);
    },
  };
}
export type Preferences = ReturnType<typeof usePreferences>;
