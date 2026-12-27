import { useState } from 'react';
import { useColorScheme } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { Language } from '../l10n/strings';

export type ThemeChoice = 'system' | 'light' | 'dark';
const languageKey = 'easy.ui.language';
const themeKey = 'easy.ui.theme';

function read(key: string) {
  try {
    return SecureStore.getItem(key);
  } catch {
    return null;
  }
}

export function usePreferences(deviceLanguage: Language) {
  const [picked, setPicked] = useState<Language | null>(() => {
    const value = read(languageKey);
    return value === 'en' || value === 'vi' ? value : null;
  });
  const [theme, setTheme] = useState<ThemeChoice>(() => {
    const value = read(themeKey);
    return value === 'dark' || value === 'light' ? value : 'system';
  });
  const [failed, setFailed] = useState<string[]>([]);
  const deviceScheme = useColorScheme();
  const persist = (key: string, value: string) => {
    try {
      SecureStore.setItem(key, value);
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
