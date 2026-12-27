import { composed } from '../mind/names';
import { tidy } from './mail-text';
import { RAW_MAX_TEXT } from './raw-types';

/** One line without marks that turn its direction around. */
const line = (text: string, most: number) => tidy(text).replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, most);
/** A long row of spaces would cost a pattern the square of its length. */
export const oneLine = (text: string) => text.split('\n').map((part) => part.trim()).filter(Boolean).join(' ');
/** A link in words. One inside the document leads nowhere outside it. */
export const linked = (text: string, address: string) => {
  const to = address.trim();
  return !/^(?:https?|mailto|tel|ftp):/i.test(to) || text.includes(to.replace(/^(?:mailto|tel):/i, '')) ? text : `${text} (${to.slice(0, 2_000)})`;
};

interface Known { title?: string; about?: string; keywords?: string; author?: string; last?: string; created?: string; changed?: string }
/** The same few lines for every kind of file, without what only says the same again. */
export const known = ({ title, about, keywords, author, last, created, changed }: Known): [string, string | undefined][] => [
  ['Title', title], ['About', about], ['Keywords', keywords], ['Author', author || last], ['Changed by', author && last?.trim() !== author.trim() ? last : ''], ['Created', created], ['Changed', changed === created ? '' : changed],
];

/** The words that Lumen's own lines begin with. */
const OWN = ['title', 'about', 'keywords', 'author', 'changed', 'created', 'notread', 'sheets', 'publisher', 'published', 'language', 'isbn', 'company', 'manager', 'category'];
/** Something a file says about itself in words of its own choice. It cannot pass for one of Lumen's lines. */
export const property = (label: string, value: string): [string, string] => {
  const letters = label.slice(0, 200).normalize('NFKC').toLowerCase().replace(/\P{L}+/gu, '');
  return [OWN.some((word) => letters.startsWith(word)) ? `Property "${line(label, 80)}"` : label, value];
};

/** What could not be read, by name. It stands above the text, where no limit cuts it off. */
export const notRead = (parts: string[]): [string, string] => ['Not read', parts.slice(0, 10).join(', ') + (parts.length > 10 ? `, and ${parts.length - 10} more` : '')];
/** What a file shows besides words. A picture somebody described is read by its description. */
export const unread = (pictures: number, objects: number) => [
  ...(pictures ? [`${pictures} ${pictures === 1 ? 'picture' : 'pictures'} without a description`] : []),
  ...(objects ? [`${objects} embedded ${objects === 1 ? 'object' : 'objects'} (such as a chart or a formula)`] : []),
];

/** What a file says about itself, above its text. Without a text it says nothing, so that a file without words is still told apart. */
export function withAbout(about: [label: string, value: string | undefined][], text: string) {
  const words = tidy(text);
  if (!words) return '';
  const lines = about.flatMap(([label, value]) => value && line(value, 500) ? [`${line(label, 100)}: ${line(value, 500)}`] : []);
  // Some write a letter and its accent apart. Searching finds only one of the two ways.
  return composed([...lines, ...(lines.length ? [''] : []), words].join('\n')).slice(0, RAW_MAX_TEXT);
}

/** The day of `2026-11-15T03:00:00Z`. */
export function day(value?: string | null) {
  const [, year, month, date] = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(value?.trim() ?? '') ?? [];
  return year && Number(year) > 1900 ? `${year}-${month}-${date}` : undefined;
}

/** What somebody wrote beside the text, and at which place. */
export function comment(words: string, ...about: (string | undefined)[]) {
  const line = (text: string, most: number) => text.replace(/\s+/g, ' ').trim().slice(0, most);
  const from = about.map((part) => line(part ?? '', 100)).filter(Boolean).join(', ');
  return words.trim() ? [`Comment${from && ` (${from})`}: ${line(words, 4_000)}`] : [];
}
