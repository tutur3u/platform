import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';
import { ApiError } from '../api';
import { readPreference, writePreference } from '../preferences';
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
    messages[key].replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''));

  return {
    t,
    /** Built-in names are translated until the user renames them. */
    collectionName(collection: Collection) {
      const key = `collection.${collection.kind}`;
      const untouched = collection.id.startsWith('default-') && collection.updatedAt === 0;
      return untouched && known(key) ? messages[key] : collection.name;
    },
    fieldLabel(collection: Collection, field: Field) {
      const key = `field.${field.key}`;
      return collection.kind !== 'dataset' && known(key) ? messages[key] : field.label;
    },
    optionLabel(collection: Collection, option: string) {
      const key = `option.${option}`;
      return collection.kind !== 'dataset' && known(key) ? messages[key] : option;
    },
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

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setState] = useState<Language>(initialLanguage);
  const value = useMemo<I18n>(() => {
    document.documentElement.lang = language;
    return {
      ...createTranslator(language),
      language,
      setLanguage(next) {
        writePreference('lumen.language', next);
        setState(next);
      },
    };
  }, [language]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useI18n() {
  const value = useContext(Context);
  if (!value) throw new Error('I18nProvider is missing');
  return value;
}
