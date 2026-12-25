import { codeMime } from '../data/code-types';
import { MAIL } from '../data/mail-notes';
import { DOCX, EPUB, ODP, ODS, ODT, OLD_OFFICE, PPTX, RTF, XLSX } from '../data/office-types';
import { isMediaName, mediaMime } from './media';

/** What one question takes, and what is drawn. Each limit is named when it is reached. */
export const FILE_LIMITS = {
  /** Files with one question. */
  files: 5,
  /** The same as for one original in Explorer. */
  bytes: 20 * 1024 * 1024,
  /** Of a picture: a small file can hold one that needs gigabytes once it is drawn. */
  pixels: 50_000_000,
  side: 16_384,
} as const;

export type FileKind = 'picture' | 'pdf' | 'word' | 'sheet' | 'slides' | 'mail' | 'text' | 'audio' | 'video';
export interface FileType { kind: FileKind; mime: string }

/** The original of a record, as a preview needs it. */
export interface Original {
  /** Of the original, for its address. */
  id: string;
  record: string;
  /** What the record is called now, and what the file was called. */
  title: string;
  name: string;
  collectionId: string;
  bytes: number;
  /** Absent for a type that is only offered as a file, or one that was too heavy to read. */
  kind?: FileKind;
  mime: string;
  /** Whether a model gets anything of it: a picture or a scan can be without text. */
  text: boolean;
  /** Letters in a text file that is longer than the text Lumen keeps beside it. */
  chars?: number;
}

/** `existed`: the same file was in Library before, so taking this back must not delete it. */
/** `older`: it was there already, and its text was read by an older version that got something else out of it. `final`: reading it again could not be undone, or only in part. */
export interface AddedOriginal { original: Original; cut: boolean; existed: boolean; older?: true; final?: true }

export type FileProblem = 'files.tooBig' | 'files.empty' | 'files.unknown' | 'files.old' | 'files.damaged' | 'files.pixels' | 'files.zip';

const TEXT: Record<string, string> = {
  txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown', csv: 'text/csv', json: 'application/json', html: 'text/html', htm: 'text/html',
  log: 'text/plain', tsv: 'text/plain', yaml: 'text/plain', yml: 'text/plain', xml: 'text/plain', srt: 'text/plain', vtt: 'text/plain',
  eml: MAIL,
};
const OFFICE: Record<string, FileType> = {
  docx: { kind: 'word', mime: DOCX }, xlsx: { kind: 'sheet', mime: XLSX }, pptx: { kind: 'slides', mime: PPTX },
  odt: { kind: 'word', mime: ODT },
  ods: { kind: 'sheet', mime: ODS },
  odp: { kind: 'slides', mime: ODP },
  epub: { kind: 'word', mime: EPUB },
};
const PICTURES = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);

const is = (bytes: Uint8Array, at: number, text: string) => [...text].every((letter, index) => bytes[at + index] === letter.charCodeAt(0));
const extensionOf = (name: string) => /\.([a-z0-9]{1,10})$/i.exec(name)?.[1]?.toLowerCase() ?? '';

/** A picture is what its first bytes say, whatever its name is. */
export function pictureMime(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0x89 && is(bytes, 1, 'PNG\r\n\x1a\n')) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (is(bytes, 0, 'GIF87a') || is(bytes, 0, 'GIF89a')) return 'image/gif';
  if (is(bytes, 0, 'RIFF') && is(bytes, 8, 'WEBP')) return 'image/webp';
  return undefined;
}

/**
 * The size a GIF is drawn at. A browser makes room for a frame that is larger than the header says, so every frame counts.
 * Nothing is unpacked: each block says how long it is.
 */
function gifSize(view: DataView) {
  let [width, height] = [view.getUint16(6, true), view.getUint16(8, true)];
  const colors = (flags: number) => flags & 0x80 ? 3 << ((flags & 7) + 1) : 0;
  try {
    for (let at = 13 + colors(view.getUint8(10)), framed = false; ;) {
      const block = view.getUint8(at);
      if (block === 0x2c) {
        width = Math.max(width, view.getUint16(at + 1, true) + view.getUint16(at + 5, true));
        height = Math.max(height, view.getUint16(at + 3, true) + view.getUint16(at + 7, true));
        framed = true;
        at += 11 + colors(view.getUint8(at + 9));
      } else if (block === 0x21) at += 2;
      // Behind the last frame anything can stand. Before the first one it is stepped over, so a frame cannot hide behind it.
      else if (framed || block === 0x3b) break;
      else { at += 1; continue; }
      for (let length = view.getUint8(at); length; length = view.getUint8(at)) at += 1 + length;
      at += 1;
    }
  } catch { /* It ends early. What came until then is what is drawn. */ }
  return { width, height };
}

/** The size a picture says it has, read from its header without decoding it. Undefined when there is none. */
export function pictureSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found = (width: number, height: number) => width > 0 && height > 0 ? { width, height } : undefined;
  try {
    switch (pictureMime(bytes)) {
      case 'image/png': return is(bytes, 12, 'IHDR') ? found(view.getUint32(16), view.getUint32(20)) : undefined;
      case 'image/gif': { const { width, height } = gifSize(view); return found(width, height); }
      case 'image/webp': {
        if (is(bytes, 12, 'VP8X')) return found(1 + (view.getUint32(24, true) & 0xffffff), 1 + (view.getUint32(26, true) >>> 8));
        if (is(bytes, 12, 'VP8L')) { const bits = view.getUint32(21, true); return found(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff)); }
        return is(bytes, 12, 'VP8 ') ? found(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff) : undefined;
      }
      case 'image/jpeg': {
        for (let at = 2; at < bytes.length;) {
          if (bytes[at] !== 0xff) return undefined;
          const marker = bytes[at + 1]!;
          if (marker === 0xff) { at += 1; continue; }
          // The size stands in the start of the frame. C4, C8 and CC share its numbers and are something else.
          if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return found(view.getUint16(at + 7), view.getUint16(at + 5));
          if (marker === 0xda || marker === 0xd9) return undefined;
          at += 2 + (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8) ? 0 : view.getUint16(at + 2));
        }
      }
    }
  } catch { /* It ends before its size. */ }
  return undefined;
}

/** Whether a picture may be drawn, or read by another program. */
export function pictureProblem(bytes: Uint8Array): FileProblem | undefined {
  const size = pictureSize(bytes);
  if (!size) return 'files.damaged';
  return size.width > FILE_LIMITS.side || size.height > FILE_LIMITS.side || size.width * size.height > FILE_LIMITS.pixels ? 'files.pixels' : undefined;
}

/**
 * What a file is, or why Lumen does not take it. The first bytes decide, so a file with another name is not opened as what it
 * says it is. Used in the browser before sending and again on the server.
 */
export function typeOfFile(name: string, bytes: Uint8Array): FileType | FileProblem {
  const extension = extensionOf(name);
  if (!bytes.length) return 'files.empty';
  if (bytes.length > FILE_LIMITS.bytes) return 'files.tooBig';
  const picture = pictureMime(bytes);
  if (picture) return pictureProblem(bytes) ?? { kind: 'picture', mime: picture };
  if (PICTURES.has(extension)) return 'files.damaged';
  const media = mediaMime(extension, bytes);
  if (media) return { kind: media.startsWith('audio/') ? 'audio' : 'video', mime: media };
  if (isMediaName(extension)) return 'files.damaged';
  if (is(bytes, 0, '%PDF-')) return { kind: 'pdf', mime: 'application/pdf' };
  if (extension === 'pdf') return 'files.damaged';
  if (extension === 'zip') return 'files.zip';
  if (OLD_OFFICE.has(extension)) return 'files.old';
  if (extension === 'rtf') return is(bytes, 0, '{\\rtf') ? { kind: 'word', mime: RTF } : 'files.damaged';
  const office = OFFICE[extension];
  if (office) return is(bytes, 0, 'PK\x03\x04') ? office : 'files.damaged';
  const text = TEXT[extension] ?? codeMime(name);
  if (!text) return 'files.unknown';
  // A program under the name of a text.
  return bytes.subarray(0, 8_192).includes(0) ? 'files.damaged' : { kind: text === MAIL ? 'mail' : 'text', mime: text };
}

/** Whether a file of this name and size can be kept, before it is opened. Its first bytes still decide. */
export function taken(name: string, size: number) {
  const extension = extensionOf(name);
  return size > 0 && size <= FILE_LIMITS.bytes && (extension === 'pdf' || PICTURES.has(extension) || Object.hasOwn(OFFICE, extension) || Object.hasOwn(TEXT, extension));
}

/** A name without folders, control characters or marks that turn the direction of the text around, which can hide an ending. */
export function cleanName(name: string) {
  const plain = (name.split(/[\\/]/).at(-1) ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '').trim();
  if (plain.length <= 160) return plain || 'file';
  const extension = extensionOf(plain);
  return `${plain.slice(0, 150)}…${extension && `.${extension}`}`;
}

/** For what a file's text leaves this computer: the answer, the index for search, or reading in the background. */
export type Use = 'answer' | 'search' | 'reading';
/** `linked`: a program on this computer that can pass it to another one. */
export interface Receiver { label: string; place: 'linked' | 'network' | 'cloud'; uses: Use[] }
/** `text`: the words in the file. `saved`: a picture that is in Library already, with the text kept there. `name`: nothing but its name. */
export type Part = 'text' | 'saved' | 'name';
/** What some models take as the file itself, besides pictures. */
export const NATIVE = ['pdf', 'audio', 'video'] as const;
export type Native = (typeof NATIVE)[number];
/**
 * Which model looks at the pictures of a question, what else it takes as the file itself, and where it runs. The browser
 * sends back what the person read, and the server checks it.
 */
export interface PicturesTo { provider: string; model: string; place: 'device' | 'network' | 'cloud'; takes?: Native[] }
/**
 * What Send gives back of it. `whole`: the records of the files that the person was told go themselves. No other file does.
 * `originals`: by record, the very file that was attached. If the record stands for another one by then, nothing is sent.
 * Without a model only words go, and they are held to the same originals.
 */
export interface PicturesTold extends Partial<Omit<PicturesTo, 'takes'>> { whole?: string[]; originals?: Record<string, string> }
export interface Goes {
  /** Everybody outside this computer who gets it. Empty when it stays here. */
  receivers: Receiver[];
  /** `native`: a file that some models take as it is, and whether the one that answers gets it so. `changed`: its record stands for another file than when the question was first asked. */
  files: { picture: boolean; part: Part; native?: { kind: Native; goes: boolean }; changed?: true }[];
  /** A model with a saved key that would take the files this one cannot. */
  other?: string;
  /** Absent when nothing is among them that goes as the file itself, or the model that answers cannot look at a picture. */
  pictures?: PicturesTo;
  /** By record, the original this was said about. */
  originals?: Record<string, string>;
  /** Whether the words in a picture can be read on this computer. */
  reads: boolean;
  /** Whether the words on the scanned pages of a PDF are read here too, and so go where its text goes. */
  scans?: true;
}
