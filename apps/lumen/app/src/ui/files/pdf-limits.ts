/** What one PDF may use. A file from outside can claim any size, so everything it says is held against these. */
export const PDF_LIMITS = {
  pages: 500,
  /** Pixels of one picture in it: a sheet of A3 scanned with 600 dots an inch. How much memory it takes is limited by `answer`. */
  picture: 72_000_000,
  /** Pixels of one drawn page. */
  page: 16_000_000,
  /** The longest side of a drawn page. */
  side: 8_192,
  /** One stream of the file may unpack to this much. Some files unpack a few kilobytes to many gigabytes. */
  piece: 256 * 1024 * 1024,
  /** Everything one answer takes, such as all pictures of a page together. A scanned page of A4 in color takes about half of it. */
  answer: 768 * 1024 * 1024,
  /** Steps of drawing one page. Large plans have about a million, and each one takes memory. */
  steps: 3_000_000,
  /** What one answer may read of what is written in the file, once unpacked. The largest plans have about this much on a page. */
  letters: 32_000_000,
  /** Entries of lists and tables made out of it. Each takes about a hundred bytes. */
  values: 4_000_000,
  /** Entries that all long lists of one answer grow by, whichever part of pdf.js builds them. The steps of a page take two each. */
  entries: 8_000_000,
  /** MB that the whole window may grow by while a PDF is open. Only the desktop app can tell. A browser then takes up to two seconds to stop a busy worker, so this is well below what a window can take. */
  window: 1_000,
  /** Letters of one page that are searched, and places found in one page. */
  text: 200_000,
  found: 200,
  /** Pieces of text that are kept for the next search. */
  pieces: 300_000,
  /** One answer of the worker. After that a new one takes its place, without what took so long, and this often. */
  ms: 20_000,
  restarts: 3,
} as const;

/** The name of the worker's file, which the server sends with rules of its own. */
export const PDF_WORKER = '/assets/pdf-worker.js';

/** Where something stands on a page, as parts of its width and height. */
export interface Place { left: number; top: number; width: number; height: number }
export interface PageSize { width: number; height: number }

export type PdfRequest =
  | { op: 'open'; bytes: ArrayBuffer }
  | { op: 'draw'; page: number; width: number }
  | { op: 'find'; page: number; query: string };
export interface PdfAnswers {
  open: { total: number; sizes: PageSize[] };
  /** `left`: something on the page was too large or damaged, so it is not on the picture. */
  draw: { picture: ImageBitmap; left: boolean };
  find: { places: Place[][] };
}
/** `text`: the file has words in a font that it does not contain. They are neither drawn nor found. */
export interface PdfReply { id: number; value?: unknown; error?: PdfError; text?: boolean }
export type PdfError = 'damaged' | 'locked' | 'heavy';
