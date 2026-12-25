import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';
import { DEFAULT_COLLECTIONS } from '../../domain/templates';
import { ApiError } from '../api';
import { readPreference, writePreference } from '../preferences';
import { choiceLabel } from '../lib/choices';
import { usd } from '../lib/usd';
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

export function createTranslator(language: Language) {
  const messages = MESSAGES[language];
  const known = (key: string): key is MessageKey => key in messages;
  const t = (key: MessageKey, values: Record<string, string | number> = {}) =>
    messages[key].replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''));

  return {
    t,
    /** Built-in names are translated until the user renames them. */
    collectionName(collection: Pick<Collection, 'id' | 'name'>) {
      const key = collection.id.replace(/^default-/, 'collection.');
      // Changing the icon also changes `updatedAt`, so the name itself says whether it was renamed.
      const untouched = DEFAULT_COLLECTIONS.some((item) => item.id === collection.id && item.name === collection.name);
      return untouched && known(key) ? messages[key] : collection.name;
    },
    fieldLabel(collection: Collection, field: Field) {
      const key = `field.${field.key}`;
      return collection.kind !== 'dataset' && known(key) ? messages[key] : field.label;
    },
    /** A status or another choice as it is read. The stored value stays what it was. */
    optionLabel: (_: Collection | undefined, option: string) => choiceLabel(option, (choice) => messages[`choice.${choice}`]),
    errorMessage(error: unknown) {
      if (!(error instanceof ApiError)) return messages['error.generic'];
      const { spent } = error;
      // One that cost nothing is only asked again.
      const key = spent && spent.costUsd !== 0 && error.code === 'generation_empty' ? 'error.noAnswer' : `error.${error.code}`;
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
        'project_database_missing',
      ].includes(error.code);
      const said = detailed && error.detail ? `${base}: ${error.detail}` : base;
      if (!spent || spent.costUsd === 0) return said;
      const cost = spent.costUsd === null ? t('error.costUnknown') : t('error.cost', { cost: t(spent.atLeast ? 'usage.atLeast' : 'usage.estimate', { amount: usd(spent.costUsd, language) }) });
      return `${/[.!?]$/.test(said) ? said : `${said}.`} ${cost}`;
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

/** For what is not drawn by React. */
const languageNow = (): Language => document.documentElement.lang === 'vi' ? 'vi' : 'en';
export const textNow = (key: MessageKey) => MESSAGES[languageNow()][key];
export const errorNow = (error: unknown) => createTranslator(languageNow()).errorMessage(error);

export function useI18n() {
  const value = useContext(Context);
  if (!value) throw new Error('I18nProvider is missing');
  return value;
}
