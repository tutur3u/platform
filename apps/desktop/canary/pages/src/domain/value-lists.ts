import { ORGANIZATIONS, PROFILES } from '../mind/types';
import { type PlainOptions, plainText, plainWords, shorten } from './plain-text';

/** What the values of a field are. `links` are records that a text names and nothing else. */
export type ListKind = 'names' | 'people' | 'projects' | 'links';
/** Built-in fields that hold one value on each line. */
const LISTS: Readonly<Record<string, Exclude<ListKind, 'links'>>> = { other_names: 'names', people: 'people', projects: 'projects' };
const ONLY_LINK = /^\s*\[\[[^[\]\n|]*[^[\]\n|\s][^[\]\n|]*(?:\|[^[\]\n]*)?\]\]\s*$/;
const BREAK = /\r\n|\r|\n/;

/** What a built-in field lists, also while it is empty. */
export const listField = (collection: string | undefined, field: string) => (collection === ORGANIZATIONS || collection === PROFILES ? LISTS[field] : undefined);

/** A field whose text is a list of values, one on each line. Decided by the field, or by lines that are only links, never by words. */
export function listKind(collection: string | undefined, field: string, text: string): ListKind | null {
  const own = listField(collection, field);
  if (own) return text.trim() ? own : null;
  if (!text.includes('[[')) return null;
  const lines = text.split(BREAK).filter((line) => line.trim());
  return lines.length && lines.every((line) => ONLY_LINK.test(line)) ? 'links' : null;
}

/** The lines that hold something. Other names can also be apart by a semicolon, as they are read everywhere else. */
export const listLines = (kind: ListKind, text: string) => text.split(kind === 'names' ? /[\r\n;]+/ : BREAK).filter((line) => line.trim());
/** One line of a list as it is read, without the sign of a list item. */
export const listWords = (line: string) => plainWords(line.replace(/^\s*[-*•–]\s+/, ''));

/** The values on one line with a point between them, or nothing when the text is not a list. */
export function listInLine(collection: string | undefined, field: string, text: string) {
  const kind = listKind(collection, field, text);
  return kind && listLines(kind, text).map(listWords).filter(Boolean).join(' · ');
}

/** A long text on one line, where a list keeps its values apart. */
export const textInLine = (collection: string | undefined, field: string, text: string, options?: PlainOptions) => listInLine(collection, field, text) ?? plainText(text, options);
/** The first words of it. Only the start is read, so a very long text costs no more. */
export const startInLine = (collection: string | undefined, field: string, text: string, most: number, options?: PlainOptions) =>
  shorten(textInLine(collection, field, text.length > most * 8 ? text.slice(0, most * 8) : text, options), most);
