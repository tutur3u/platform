import en from '../../messages/en.json';
import vi from '../../messages/vi.json';

export const WORLDS_LOCALES = ['en', 'vi'] as const;
export type WorldsLocale = (typeof WORLDS_LOCALES)[number];
export const DEFAULT_WORLDS_LOCALE: WorldsLocale = 'en';

export type WorldsMessages = typeof en;

type MessageKeys<T, Prefix extends string = ''> = {
  [Key in keyof T & string]: T[Key] extends string
    ? `${Prefix}${Key}`
    : MessageKeys<T[Key], `${Prefix}${Key}.`>;
}[keyof T & string];

export type WorldsMessageKey = MessageKeys<WorldsMessages>;
export type WorldsMessageParams = Record<string, string | number>;
export type WorldsTranslator = (
  key: WorldsMessageKey,
  params?: WorldsMessageParams
) => string;

// Typing `vi` against the English shape fails type-check when a key is missing.
const bundles: Record<WorldsLocale, WorldsMessages> = { en, vi };

export function isWorldsLocale(value: unknown): value is WorldsLocale {
  return WORLDS_LOCALES.some((locale) => locale === value);
}

export function resolveWorldsLocale(value: unknown): WorldsLocale {
  return isWorldsLocale(value) ? value : DEFAULT_WORLDS_LOCALE;
}

export function getWorldsMessages(locale: WorldsLocale): WorldsMessages {
  return bundles[locale];
}

function lookup(messages: WorldsMessages, key: string): string | undefined {
  let node: unknown = messages;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

export function formatWorldsMessage(
  template: string,
  params?: WorldsMessageParams
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match
  );
}

export function createWorldsTranslator(locale: WorldsLocale): WorldsTranslator {
  const messages = getWorldsMessages(locale);
  const fallback = getWorldsMessages(DEFAULT_WORLDS_LOCALE);
  return (key, params) =>
    formatWorldsMessage(
      lookup(messages, key) ?? lookup(fallback, key) ?? key,
      params
    );
}

/** Flattens a bundle into dotted keys, for parity checks and search indexes. */
export function flattenWorldsMessages(
  value: unknown,
  prefix = ''
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { [prefix]: value };
  }
  return Object.entries(value).reduce<Record<string, unknown>>(
    (flat, [key, child]) =>
      Object.assign(
        flat,
        flattenWorldsMessages(child, prefix ? `${prefix}.${key}` : key)
      ),
    {}
  );
}
