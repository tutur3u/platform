import type { TablePreview } from '../previews/table-types';

/** What is drawn of one Word file. Anything beyond is left out, and the preview says so. */
export const OFFICE_LIMITS = {
  /** Of a Word file: letters, blocks, pictures, their longest side, and the size of all of them together. */
  letters: 400_000, blocks: 8_000, pictures: 60, side: 1_000, pictureBytes: 12_000_000,
  /** Of a Word file, too: everything that takes a place of its own in the page, such as cells, with all rows and columns they cover, and words with a look. */
  pieces: 60_000,
  /** Tables in tables, and the columns of one. Word itself ends at 63. */
  depth: 4, columns: 100,
} as const;

/** How words look: bold, italic, underlined, crossed out, raised, lowered, or a link, which is shown and leads nowhere. */
export type WordLook = 'b' | 'i' | 'u' | 's' | 'sup' | 'sub' | 'a';
export type WordPart =
  | string
  | { t: string; as: WordLook[] }
  /** By its place in `pictures`. */
  | { picture: number; alt?: string }
  /** A picture that is not in the file but somewhere else, or of a kind that is not drawn. */
  | { missing: 'outside' | 'kind' }
  | { checked: boolean }
  /** The number of a footnote. */
  | { note: number };
export interface WordText {
  kind: 'text';
  /** 1 to 6 for a heading. */
  level?: number;
  /** An item of a list: how deep it is, and its number as Word writes it, such as "3." or "2.1 (a)". Without one it has a dot, and with an empty one nothing. */
  item?: { depth: number; mark?: string };
  align?: 'center' | 'end';
  parts: WordPart[];
}
export interface WordTable { kind: 'table'; rows: { head?: true; cells: { across?: number; down?: number; blocks: WordBlock[] }[] }[] }
export type WordBlock = WordText | WordTable;
export interface WordFile { kind: 'word'; blocks: WordBlock[]; notes: WordBlock[][]; pictures: { src: string; width: number; height: number }[]; cut: boolean; /** An item has no number here, because it is not certain which one Word shows. */ unsure?: true }

/** An Excel file as tables, the same as for a CSV file. */
export type SheetFile = TablePreview & { kind: 'sheet' };
/** An email as Lumen writes it down. Who sent it and what is missing stand on top. */
export interface MailFile { kind: 'mail'; text: string }
/** A file that Lumen does not draw. These are the words that were read out of it. */
export interface WordsFile { kind: 'words'; text: string }
export type OfficeFile = WordFile | SheetFile | MailFile | WordsFile;
