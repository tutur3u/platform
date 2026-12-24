import type { Collection } from '../db/store';
import { birthdayOf, isBirthday } from '../domain/birthday';
import type { Field } from '../domain/fields';
import { localDay } from '../facts/dates';
import { en } from '../ui/i18n/en';
import { vi } from '../ui/i18n/vi';
import { choiceLabel, knownChoice } from '../ui/lib/choices';
import { dateLocale, dayOf, momentOf } from '../ui/lib/dates';
import type { Locale } from './types';

/**
 * What a record holds, as the app shows it: a model repeats what it reads. With "start_time" and 2026-12-31 in front of it, it
 * said "start_time is blank" and "Thursday, 2026-12-31". What is stored, searched and sorted stays as it is.
 */
const MESSAGES: Record<Locale, Record<string, string>> = { en, vi };

const formats = new Map<string, Intl.DateTimeFormat>();
function format(language: Locale, options: Intl.DateTimeFormatOptions) {
  const key = `${language} ${Object.keys(options).join()}`;
  let found = formats.get(key);
  if (!found) formats.set(key, found = new Intl.DateTimeFormat(dateLocale(language), { ...options, timeZone: 'UTC' }));
  return found;
}

/** "Thursday, 31 December 2026" for a day written as YYYY-MM-DD, "December 2026" for a month. Anything else stays. */
export function dayWords(text: string, language: Locale) {
  const month = /^\d{4}-\d{2}$/.test(text) ? dayOf(`${text}-01`) : null;
  if (month !== null) return format(language, { month: 'long', year: 'numeric' }).format(month);
  const day = dayOf(text);
  return day === null ? text : `${format(language, { weekday: 'long' }).format(day)}, ${format(language, { day: 'numeric', month: 'long', year: 'numeric' }).format(day)}`;
}

/** The days in a line that Lumen wrote itself. Never for what a person wrote. */
export const daysInWords = (line: string, language: Locale) => line.replace(/(?<![\w-])\d{4}-\d{2}-\d{2}(?![\w-])/g, (day) => dayWords(day, language));

/** A value that is a day or a moment and nothing else. */
function dateValue(value: string, language: Locale) {
  if (dayOf(value) !== null) return dayWords(value.trim(), language);
  const moment = momentOf(value);
  if (moment === null) return value;
  const at = new Date(moment);
  return `${dayWords(localDay(moment), language)}, ${[at.getHours(), at.getMinutes()].map((part) => String(part).padStart(2, '0')).join(':')}`;
}

/** Keeps the stored word when only its capitals would change. */
const shown = (stored: string, words: string) => stored.toLowerCase() === words.toLowerCase() ? stored : words;

export const choiceWords = (value: string, language: Locale) => shown(value, choiceLabel(value, (choice) => MESSAGES[language][`choice.${choice}`]!));

/** What the app calls a field in this language. */
export const fieldWords = (collection: Pick<Collection, 'kind'>, { key, label }: Pick<Field, 'key' | 'label'>, language: Locale) =>
  (collection.kind !== 'dataset' && MESSAGES[language][`field.${key}`]) || label;

export const isEmpty = (value: unknown) => value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length);

/** Names that only differ in capitals, accents or signs are one name to a reader. */
const sameName = (name: string) => name.normalize('NFD').toLowerCase().replaceAll('đ', 'd').replace(/[^\p{L}\p{N}]/gu, '') || name;

/** The names of the fields of a dataset by their keys. No name stands twice in a record, and none is one of `others` that stand there too. */
export function fieldNames(collection: Pick<Collection, 'kind' | 'fields'>, language: Locale, others: readonly string[] = []) {
  const names = new Map<string, string>();
  const taken = new Set<string>();
  const beside = new Set(others.map(sameName));
  for (const field of collection.fields) {
    const name = shown(field.key, fieldWords(collection, field, language));
    let own = name;
    for (let n = 2; taken.has(own) || beside.has(sameName(own)); n += 1) own = `${name} (${n})`;
    taken.add(own);
    names.set(field.key, own);
  }
  return names;
}

/** What is in a record, without its empty fields. */
export function dataWords(collection: Pick<Collection, 'kind' | 'fields'>, names: ReadonlyMap<string, string>, data: object, language: Locale) {
  const fields = new Map(collection.fields.map((field) => [field.key, field]));
  return Object.fromEntries(Object.entries(data).flatMap(([key, value]) => {
    if (isEmpty(value)) return [];
    const field = fields.get(key);
    const birthday = field && isBirthday(collection, field) ? birthdayOf(value) : null;
    const words = typeof value !== 'string' ? value
      : birthday && birthday.year === undefined ? format(language, { day: 'numeric', month: 'long' }).format(Date.UTC(2000, birthday.month - 1, birthday.day))
        : field?.type === 'choice' ? choiceWords(value, language) : dateValue(value, language);
    return [[names.get(key) ?? key, words]];
  }));
}

/** Facts and changes with their days and choices in words, however deep they stand. */
export function wordsInside<T>(item: T, language: Locale): T {
  // A fact does not say that it is a choice, so only those Lumen knows are: "jan_smith" stays what it is.
  if (typeof item === 'string') return (item.includes('_') && knownChoice(item) ? choiceWords(item, language) : dateValue(item, language)) as T;
  if (Array.isArray(item)) return item.map((one) => wordsInside(one, language)) as T;
  if (!item || typeof item !== 'object') return item;
  return Object.fromEntries(Object.entries(item).map(([key, value]) => [daysInWords(key, language),
    (key === 'trueFrom' || key === 'trueUntil') && typeof value === 'string' ? dayWords(value, language) : wordsInside(value, language)])) as T;
}
