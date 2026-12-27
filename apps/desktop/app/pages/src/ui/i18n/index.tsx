import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useSyncExternalStore,
} from 'react';
import { DEFAULT_COLLECTIONS } from '../../domain/templates';
import { ApiError } from '../api';
import { readPreference, writePreference } from '../preferences';
import { choiceLabel } from '../lib/choices';
import { LIBRARY } from '../../mind/types';
import type { Collection, Field } from '../types';
import { en, type MessageKey } from './en';
import { vi } from './vi';

export const LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'vi', label: 'Tiếng Việt' },
] as const;
export type Language = (typeof LANGUAGES)[number]['id'];

const MESSAGES: Record<Language, Record<MessageKey, string>> = { en, vi };

function initialLanguage(): Language {
  const stored = readPreference('lumen.language');
  if (stored === 'en' || stored === 'vi') return stored;
  return navigator.language.startsWith('vi') ? 'vi' : 'en';
}

function createTranslator(language: Language) {
  const messages = MESSAGES[language];
  const known = (key: string): key is MessageKey => key in messages;
  const t = (key: MessageKey, values: Record<string, string | number> = {}) =>
    messages[key].replace(/\{(\w+)\}/g, (_, name) =>
      String(values[name] ?? '')
    );

  return {
    t,
    /** Built-in names are translated until the user renames them. */
    collectionName(collection: Pick<Collection, 'id' | 'name'>) {
      // Stored as "Library". A library is a group of projects here, so the place for files is shown as "Files".
      if (collection.id === LIBRARY && collection.name === 'Library')
        return messages['files.place'];
      const key = collection.id.replace(/^default-/, 'collection.');
      // Changing the icon also changes `updatedAt`, so the name itself says whether it was renamed.
      const untouched = DEFAULT_COLLECTIONS.some(
        (item) => item.id === collection.id && item.name === collection.name
      );
      return untouched && known(key) ? messages[key] : collection.name;
    },
    fieldLabel(collection: Collection, field: Field) {
      const key = `field.${field.key}`;
      return collection.kind !== 'dataset' && known(key)
        ? messages[key]
        : field.label;
    },
    /** A status or another choice as it is read. The stored value stays what it was. */
    optionLabel: (_: Collection | undefined, option: string) =>
      choiceLabel(option, (choice) => messages[`choice.${choice}`]),
    errorMessage(error: unknown) {
      if (!(error instanceof ApiError)) return messages['error.generic'];
      const key = `error.${error.code}`;
      const base = known(key) ? messages[key] : messages['error.generic'];
      // Details name the field or limit involved.
      const detailed = [
        'invalid_record',
        'invalid_fields',
        'limit_reached',
        'insecure_key_file',
        'provider_rejected',
        'provider_error',
        'voice_refused',
      ].includes(error.code);
      return detailed && error.detail ? `${base}: ${error.detail}` : base;
    },
  };
}

type I18n = ReturnType<typeof createTranslator> & {
  language: Language;
  setLanguage: (language: Language) => void;
};

const Context = createContext<I18n | null>(null);

let chosen: Language | null = null;
const listeners = new Set<() => void>();
const languageShown = () => chosen ?? initialLanguage();
/** From outside of the page's own choices, such as the app around it. */
export function showLanguage(next: Language) {
  if (next === languageShown()) return;
  chosen = next;
  writePreference('lumen.language', next);
  for (const run of [...listeners]) run();
}
const watchLanguage = (run: () => void) => {
  listeners.add(run);
  return () => void listeners.delete(run);
};

export function I18nProvider({ children }: { children: ReactNode }) {
  const language = useSyncExternalStore(
    watchLanguage,
    languageShown,
    languageShown
  );
  const value = useMemo<I18n>(() => {
    document.documentElement.lang = language;
    return {
      ...createTranslator(language),
      language,
      setLanguage: showLanguage,
    };
  }, [language]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** For what is not drawn by React. */
const languageNow = (): Language =>
  document.documentElement.lang === 'vi' ? 'vi' : 'en';
export const textNow = (key: MessageKey) => MESSAGES[languageNow()][key];
export const errorNow = (error: unknown) =>
  createTranslator(languageNow()).errorMessage(error);

export function useI18n() {
  const value = useContext(Context);
  if (!value) throw new Error('I18nProvider is missing');
  return value;
}
