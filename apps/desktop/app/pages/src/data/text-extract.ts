import { dirname, join } from 'node:path';
import { LumenError } from '../errors';
import { standalone } from '../standalone';
import { awakeTimeout } from './awake';
import type { TextResult } from './document-parse';
import { MAIL } from './mail-notes';
import { DOCX, EPUB, ODP, ODS, ODT, OLD_OFFICE, PPTX, RTF, XLSX } from './office-types';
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
const READ_APART = new Set(['text/html', 'application/pdf', DOCX, XLSX, PPTX, ODT, ODS, RTF, ODP, EPUB, MAIL]);

export function classifyFile(name: string) {
  const extension = name.toLowerCase().split('.').at(-1) ?? '';
  const mime = FILE_MIME[extension];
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

/**
 * Reads a document's text in a process of its own, so a file that never ends, or fills the memory,
 * ends that process and not Lumen. It gets the file, and nothing from Lumen's environment or data.
 */
export async function extractDocument(bytes: Buffer, mime: string, signal?: AbortSignal, limits = READ_LIMITS): Promise<TextResult> {
  if (!READ_APART.has(mime)) return { text: bytes.toString('utf8').slice(0, RAW_MAX_TEXT) };
  return readApart<TextResult>(bytes, mime, signal, limits);
}

/** What that process says about one file: `what` is a type of document, `picture:<side>` for a small copy, `table:csv` and `table:xlsx`, `view:word` for a preview, or `pdf-facts`. */
export async function readApart<T extends object>(bytes: Buffer, what: string, signal?: AbortSignal, limits = READ_LIMITS): Promise<T> {
  await turn(signal);
  try {
    signal?.throwIfAborted();
    // With Lumen's process number it can end when Lumen does, however that happens.
    const args = [what, String(limits.ms), String(limits.bytes), String(process.pid)];
    const env = Object.fromEntries(['TMPDIR', 'TEMP', 'TMP', 'SystemRoot'].flatMap((key) => process.env[key] ? [[key, process.env[key]]] : []));
    const child = Bun.spawn(standalone ? [process.execPath, READ_COMMAND, ...args] : [process.execPath, join(import.meta.dir, 'document-child.ts'), ...args], {
      cwd: standalone ? dirname(process.execPath) : import.meta.dir, env, windowsHide: true, stdin: bytes, stdout: 'pipe', stderr: 'ignore',
    });
    const end = () => child.kill('SIGKILL');
    // The child ends itself at its limits. This is for one that can no longer do that.
    const stop = awakeTimeout(end, limits.ms + 5_000);
    signal?.addEventListener('abort', end, { once: true });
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
