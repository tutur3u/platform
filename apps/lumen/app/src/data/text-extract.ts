import { dirname, join } from 'node:path';
import { checkedWorker, workerEnvironment } from '../desktop/verified';
import { LumenError } from '../errors';
import { canSwitch, OFFLINE, offlineIn } from '../net/offline';
import { standalone } from '../standalone';
import { awakeTimeout } from './awake';
import { codeMime, languageOf, NOTEBOOK } from './code-types';
import { parseCode } from './code-parse';
import { bare, type TextResult } from './document-parse';
import { slidesLeft as english } from './en-slides';
import { slidesLeft as vietnamese } from './vi-slides';
import { MAIL } from './mail-notes';
import { DOCX, EPUB, ODP, ODS, ODT, OLD_OFFICE, PPTX, RTF, XLSX } from './office-types';
import { pageReader, pageWords, SEE_LIMITS, withLeft } from './picture-words';
import { RAW_MAX_TEXT } from './raw-types';

export { checkOfficeZip } from './document-parse';

export const MEDIA_MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
};

const FILE_MIME: Record<string, string> = {
  ...MEDIA_MIME, txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json',
  html: 'text/html', htm: 'text/html', pdf: 'application/pdf',
  docx: DOCX,
  xlsx: XLSX,
  pptx: PPTX,
  odt: ODT,
  ods: ODS,
  rtf: RTF,
  odp: ODP,
  epub: EPUB,
  eml: MAIL,
};

/** Those whose bytes are read apart from Lumen, by a reader of their own. The others are text as they are. */
const READ_APART = new Set(['text/html', 'application/pdf', DOCX, XLSX, PPTX, ODT, ODS, RTF, ODP, EPUB, MAIL, NOTEBOOK]);

export function classifyFile(name: string) {
  const extension = name.toLowerCase().split('.').at(-1) ?? '';
  const mime = FILE_MIME[extension] ?? codeMime(name);
  if (!mime) throw new LumenError(OLD_OFFICE.has(extension) ? 'data_file_old' : 'data_file_format', 415);
  return { mime, extension, media: Boolean(MEDIA_MIME[extension]) };
}

/** What reading one document may use, in time the computer is awake. A file that needs more is refused, whatever its size. */
export const READ_LIMITS = { ms: 60_000, bytes: 1024 * 1024 * 1024 };
/** The hidden command that makes the built app read one document from its input. */
export const READ_COMMAND = 'read-document';
const AT_ONCE = 2;

let reading = 0;
const queue: (() => void)[] = [];
async function turn(signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (reading < AT_ONCE) { reading += 1; return; }
  await new Promise<void>((resolve, reject) => {
    const go = () => { signal?.removeEventListener('abort', leave); resolve(); };
    const leave = () => { queue.splice(queue.indexOf(go), 1); reject(signal!.reason); };
    queue.push(go);
    signal?.addEventListener('abort', leave, { once: true });
  });
}
function next() {
  const waiting = queue.shift();
  if (waiting) waiting();
  else reading -= 1;
}

/** Waits until few enough files are read at once, whichever program reads them. */
export async function inTurn<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  await turn(signal);
  try { return await work(); } finally { next(); }
}

/**
 * `looked` says that a program that sees pictures went over the pages without text. `unseen` says that there are such pages and
 * nothing looked at them, `plain` is also the text that is there without looking, `whole` that this is all of a plain text, `late` that there was no time for some of them, and `unready` that the reader did not start.
 */
export interface ReadResult extends Omit<TextResult, 'pages' | 'of' | 'slides'> { whole?: true; looked?: true; unseen?: true; late?: true; unready?: true }
/** How pages without text are read. With `see` false they are left as they are. */
export interface Seeing { locale?: string; ms?: number; see?: boolean; noteLimit?: number }

function slideText(text: string, { ends, missing }: NonNullable<TextResult['slides']>, { locale, noteLimit = RAW_MAX_TEXT }: Seeing) {
  const say = locale === 'vi' ? vietnamese : english;
  let above = '';
  // The note itself can move another slide past the end of the record.
  for (;;) {
    const cut = ends.filter(([, end]) => end + above.length > noteLimit).map(([n]): [number, number] => [n, n]);
    const ranges: [number, number][] = [];
    for (const [start, end] of [...missing, ...cut].sort(([a], [b]) => a - b)) {
      const last = ranges.at(-1);
      if (last && last[1] + 1 === start) last[1] = end;
      else ranges.push([start, end]);
    }
    if (!ranges.length) return { text };
    const numbers = ranges.map(([a, b]) => a === b ? String(a) : `${a}-${b}`).join(', ');
    const note = `(${say(numbers)})\n\n`;
    if (note.length <= above.length) return { text: (note + text).slice(0, RAW_MAX_TEXT), plain: text, chars: 0 };
    above = note;
  }
}

/**
 * Reads a document's text in a process of its own, so a file that never ends, or fills the memory,
 * ends that process and not Lumen. It gets the file, and nothing from Lumen's environment or data.
 */
export async function extractDocument(bytes: Buffer, mime: string, signal?: AbortSignal, limits = READ_LIMITS, seeing: Seeing = {}): Promise<ReadResult> {
  const language = languageOf(mime);
  // All of a file with code is searched for keys. A long one is searched apart, so that Lumen goes on meanwhile.
  if (language && bytes.length <= RAW_MAX_TEXT) return { text: parseCode(bytes, language) };
  if (!language && !READ_APART.has(mime)) {
    const text = bytes.toString('utf8');
    return { text: text.slice(0, RAW_MAX_TEXT), ...(text.length > RAW_MAX_TEXT ? { chars: text.length } : { whole: true }) };
  }
  const { pages, of, slides, ...read } = await readApart<TextResult>(bytes, mime, signal, limits);
  if (slides && read.text) return slideText(read.text, slides, seeing);
  if (!pages) return read;
  const { locale, ms, see = true } = seeing;
  const beyond = Array.from({ length: (of ?? pages.length) - pages.length }, (_, index) => pages.length + index + 1);
  const empty = pages.flatMap((page, index) => bare(page) ? [index + 1] : []);
  if (!empty.length || !pageReader()) return { ...read, text: withLeft(read.text, beyond, locale) };
  const plain = withLeft(read.text, [...empty, ...beyond], locale);
  if (!see) return { ...read, text: plain, unseen: true };
  const { text, left, late, unready } = await inTurn(() => pageWords(bytes, pages, empty, locale, signal, { ...SEE_LIMITS, ms: Math.min(ms ?? SEE_LIMITS.ms, SEE_LIMITS.ms), all: ms ?? SEE_LIMITS.all }), signal);
  return { ...read, text: withLeft(text, [...left, ...beyond], locale), plain, looked: true, ...(late && { late }), ...(unready && { unready }) };
}

/** What that process says about one file: `what` is a type of document, `picture:<side>` for a small copy, `table:csv` and `table:xlsx`, `view:word` for a preview, or `pdf-facts`. */
export async function readApart<T extends object>(bytes: Buffer, what: string, signal?: AbortSignal, limits = READ_LIMITS): Promise<T> {
  await turn(signal);
  try {
    signal?.throwIfAborted();
    // With Lumen's process number it can end when Lumen does, however that happens.
    const args = [what, String(limits.ms), String(limits.bytes), String(process.pid)];
    const env = Object.fromEntries(['TMPDIR', 'TEMP', 'TMP', 'SystemRoot'].flatMap((key) => process.env[key] ? [[key, process.env[key]]] : []));
    // An empty value counts as on, so it goes along as well.
    if (process.env[OFFLINE] !== undefined) env[OFFLINE] = process.env[OFFLINE];
    // The switch cannot reach a process that runs already, and reading a file needs no network.
    if (canSwitch() && !offlineIn(env[OFFLINE])) env[OFFLINE] = '1';
    const verified = workerEnvironment();
    const child = verified
      ? await checkedWorker('document', Buffer.concat([Buffer.from(JSON.stringify([...args, bytes.length]) + '\n'), bytes]), signal, limits.ms + 5000)
      : Bun.spawn(standalone ? [process.execPath, READ_COMMAND, ...args] : [process.execPath, join(import.meta.dir, 'document-child.ts'), ...args], {
      cwd: standalone ? dirname(process.execPath) : import.meta.dir, env, windowsHide: true, stdin: bytes, stdout: 'pipe', stderr: 'ignore',
    });
    const end = () => child.kill('SIGKILL');
    // The child ends itself at its limits. This is for one that can no longer do that.
    const stop = verified ? () => {} : awakeTimeout(end, limits.ms + 5_000);
    signal?.addEventListener('abort', end, { once: true });
    if (signal?.aborted) end();
    try {
      const answer = await new Response(child.stdout).text();
      await child.exited;
      signal?.throwIfAborted();
      if (child.exitCode !== 0) throw new LumenError('data_file_heavy', 413);
      const result = JSON.parse(answer) as T | { error: string };
      if ('error' in result) throw new LumenError(String(result.error));
      return result;
    } finally {
      stop();
      signal?.removeEventListener('abort', end);
    }
  } finally {
    next();
  }
}
