import { pictureProblem } from '../chat-files/types';
import { LumenError } from '../errors';
import { installedProgram } from '../system-programs';
import { redactStoredText } from '../secrets/redact';
import { awakeTimeout } from './awake';
import { LATE, pictureReader, readerReady, run, see, UNREADY } from './picture-run';
import { wholePicture } from './picture-whole';
import { RAW_MAX_TEXT } from './raw-types';
import { SLIDES } from './slide-notes';

export { LATE, pictureReader, UNREADY } from './picture-run';

/** What reading pictures may use, in time the computer is awake. `together` pages of a PDF share one process. */
export const SEE_LIMITS = { side: 3_000, pages: 60, together: 4, ms: 60_000, all: 240_000, bytes: 2 * 1024 * 1024 * 1024 };
/** Below this the reader itself is not sure. Such a line stays, with a mark. */
const SURE = 0.5;
export const UNSURE = '[?]';

/** Whether it also reads the pages of a scanned PDF. Tesseract takes only pictures. */
export const pageReader = () => pictureReader() === 'Apple Vision';

/** One piece of text: what it says, how sure the reader is, and where it is, as parts of the whole from the top left. */
export type Seen = [text: string, sure: number, x: number, y: number, width: number, height: number];
interface SeenPage { page: number; lines?: Seen[] | null; error?: string }

/** The lines of a page as a person reads them: what stands beside each other in a table or a form shares a line. */
export function layOut(seen: readonly Seen[]) {
  const rows: Seen[][] = [];
  for (const piece of seen) {
    const [text, , x, y, width, height] = piece;
    const middle = y + height / 2;
    // Two columns of running text stay apart. Only short pieces are cells.
    const row = rows.findLast((items) => items.every(([other, , left, top, wide, high]) => Math.abs(top + high / 2 - middle) < Math.min(high, height) / 2
      && (left + wide <= x + 0.005 || x + width <= left + 0.005) && (text.length <= 40 || other.length <= 40)));
    if (row) row.push(piece); else rows.push([piece]);
  }
  return rows.map((row) => row.sort((a, b) => a[2] - b[2]).map(([text, sure]) => sure < SURE ? `${text} ${UNSURE}` : text).join('\t'));
}

type Language = 'en' | 'vi';
const here = () => process.platform === 'darwin' ? 'Mac' : 'computer';
const NOTES = {
  en: {
    picture: () => `Text read from the picture on this ${here()}.`,
    page: (page: number) => `Page ${page}: text read from the picture on this ${here()}.`,
    unsure: () => `${UNSURE} marks what is uncertain.`,
    left: (pages: string) => `Pages not read completely: ${pages}.`,
    part: () => 'This picture is damaged and its end is missing, so words can be missing too.',
  },
  vi: {
    picture: () => `Chữ đọc từ hình trên máy ${here() === 'Mac' ? 'Mac' : 'tính'} này.`,
    page: (page: number) => `Trang ${page}: chữ đọc từ hình trên máy ${here() === 'Mac' ? 'Mac' : 'tính'} này.`,
    unsure: () => `${UNSURE} đánh dấu chỗ chưa chắc chắn.`,
    left: (pages: string) => `Các trang chưa đọc được đầy đủ: ${pages}.`,
    part: () => 'Hình này bị hỏng và mất phần cuối, nên có thể thiếu chữ.',
  },
};
const READ = /^\((?:(?:Page \d+: t|T)ext read from the picture on this |(?:Trang \d+: c|C)hữ đọc từ hình trên máy ).*\)$/gmu;
const LEFT = /^\((?:Pages not read completely|Các trang chưa đọc được đầy đủ): ([\d, -]+)\.\)$/gmu;
const PART = /^\((?:This picture is damaged and its end is missing|Hình này bị hỏng và mất phần cuối).*\)$/gmu;
/** A text without the lines Lumen itself wrote into it. The marks stay, so each other line is still found in the record. */
export const withoutNoteLines = (text: string) => [READ, LEFT, SLIDES, PART].reduce((rest, note) => rest.replace(note, ''), text);
/** The same without the marks, for finding out what it is about. */
export const withoutNotes = (text: string) => withoutNoteLines(text).replaceAll(` ${UNSURE}`, '');

/** Whether a program read words of it from a picture or a scanned page. */
export const readHere = (text: string) => text.search(READ) >= 0;

/** What a model has to know about a text, also when it gets only a part of it that does not say so itself. */
export function howRead(text: string) {
  const left = [...text.matchAll(LEFT)][0]?.[1];
  const slides = text.matchAll(SLIDES).next().value?.[1];
  return `${readHere(text) ? ' (words in it were read from a picture by a program, so a letter, a name or a number can be wrong. Say so when the answer depends on one)' : ''}${
    text.search(PART) >= 0 ? ' (the end of this picture is missing, and words with it)' : ''}${left ? ` (pages ${left} of the file are not in this text, or not completely)` : ''}${
    slides ? ` (slides ${slides} of the file are not in this text, or not completely)` : ''}`;
}

/** Pages as a person writes them: 3, 7-12. */
function ranges(pages: readonly number[]) {
  const found: [first: number, last: number][] = [];
  for (const page of [...pages].sort((a, b) => a - b)) {
    const last = found.at(-1);
    if (last && page === last[1] + 1) last[1] = page; else found.push([page, page]);
  }
  return found.map(([first, last]) => first === last ? `${first}` : `${first}-${last}`).join(', ');
}
/** Says first which pages are not in the text, so that it is said however much of the text is kept. */
export const withLeft = (text: string, pages: readonly number[], locale?: string) =>
  pages.length && text.trim() ? `(${NOTES[languageOf(locale)].left(ranges(pages))})\n\n${text}` : text;

/** Every word that was read from a picture comes through here, so a key in it is left out wherever the text goes. */
function told(note: string, lines: string[], language: Language, more = '') {
  return `(${note}${lines.some((line) => line.includes(UNSURE)) ? ` ${NOTES[language].unsure()}` : ''})\n${more}${redactStoredText(lines.join('\n'))}`;
}
const languageOf = (locale?: string): Language => locale === 'vi' ? 'vi' : 'en';

/** The words in one picture, with a line that says where they come from. Empty when there are none, undefined without a program that reads them. */
export async function pictureWords(bytes: Uint8Array, locale?: string, signal?: AbortSignal, limits = SEE_LIMITS): Promise<string | undefined> {
  const reader = pictureReader();
  if (!reader) return undefined;
  const problem = pictureProblem(bytes);
  if (problem) throw new LumenError(problem === 'files.pixels' ? 'data_file_heavy' : 'data_file_invalid');
  const language = languageOf(locale);
  const whole = wholePicture(bytes);
  let lines: string[];
  if (reader === 'Tesseract') {
    const { output, ended, failed } = await run([installedProgram('tesseract')!, 'stdin', 'stdout', '-l', language === 'vi' ? 'vie+eng' : 'eng'], bytes, signal, limits);
    if (ended || failed) throw new LumenError(whyEnded(ended), 502);
    lines = output.trim() ? [output.trim()] : [];
  } else {
    const [page] = await look(bytes, 'picture', [1], signal, limits);
    if (page?.error || !page?.lines) throw new LumenError(page?.error ?? 'data_media_extract_failed', 502);
    lines = layOut(page.lines);
  }
  if (!lines.length && !whole) throw new LumenError('data_file_invalid');
  return lines.length ? told(NOTES[language].picture(), lines, language, whole ? '' : `(${NOTES[language].part()})\n`).slice(0, RAW_MAX_TEXT) : '';
}

const whyEnded = (ended: 'time' | 'memory' | undefined) => ended === 'time' ? LATE : ended ? 'data_file_heavy' : 'data_media_extract_failed';

async function look(bytes: Uint8Array, kind: 'picture' | 'pdf', pages: number[], signal: AbortSignal | undefined, limits: typeof SEE_LIMITS) {
  const once = async (anew: boolean) => {
    await readerReady(signal, anew);
    const { output, ended } = await see(bytes, kind, pages, signal, limits);
    // The last line can be half written when the process was ended.
    return { ended, read: output.split('\n').flatMap((line) => { try { return line ? [JSON.parse(line) as SeenPage] : []; } catch { return []; } }) };
  };
  let { ended, read } = await once(false);
  // It is the file, or macOS cleared away what the reader needs. Then nothing at all could be read.
  if (!ended && !read.some(({ lines }) => lines)) ({ ended, read } = await once(true));
  return read.length ? read : [{ page: pages[0]!, error: whyEnded(ended) } satisfies SeenPage as SeenPage];
}

/**
 * Reads the pages of a PDF that hold no text of their own, or hardly any. What they have stays as it is, and what was seen
 * stands below it. `texts` are the pages with the text they have. `left` are those that were not read, and `late` says that
 * there was only no time for them, and `unready` that the reader did not start.
 */
export async function pageWords(bytes: Uint8Array, texts: readonly string[], bare: readonly number[], locale?: string, signal?: AbortSignal, limits = SEE_LIMITS) {
  const language = languageOf(locale);
  const pages = [...texts];
  const left = new Set(bare);
  let late = false, unready = false;
  let failure = 'data_media_extract_failed';
  /** Only the reader failed, or its time was over. What is typed on the other pages is there all the same. */
  const without = (error: unknown) => {
    signal?.throwIfAborted();
    if (!(error instanceof LumenError)) throw error;
    failure = error.code;
    late = failure === LATE;
    unready = failure === UNREADY;
  };
  // The wait for macOS does not count for the file.
  await readerReady(signal).catch(without);
  const stop = awakeTimeout(() => { late = true; }, limits.all);
  try {
    const asked = bare.slice(0, limits.pages);
    for (let at = 0; at < asked.length && !late && !unready; at += limits.together) {
      const some = asked.slice(at, at + limits.together);
      for (const { page, lines, error } of await look(bytes, 'pdf', some, signal, limits).catch((error) => { without(error); return []; })) {
        if (!lines) { failure = error ?? failure; late ||= failure === LATE; continue; }
        left.delete(page);
        const typed = pages[page - 1]!;
        if (lines.length) pages[page - 1] = `${typed.trim() ? `${typed}\n` : ''}${told(NOTES[language].page(page), layOut(lines), language)}`;
      }
    }
  } finally { stop(); }
  const text = pages.join('\n\n');
  if (left.size && !text.trim()) throw new LumenError(late ? LATE : failure);
  return { text, left: [...left], late, unready };
}
