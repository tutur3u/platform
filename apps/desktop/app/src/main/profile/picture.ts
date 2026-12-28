import { session } from 'electron';
import { inTime, readBytes } from '../account-web.ts';
import { OAUTH_START_URL } from '../config.ts';

/** Where the website keeps the pictures that people have uploaded. */
const FOLDER = `${new URL(OAUTH_START_URL).origin}/storage/v1/object/public/avatars/`;
/** Plain names of folders and of a file. None begins with a dot. */
const NAME = /^[\w-][\w.-]{0,99}(?:\/[\w-][\w.-]{0,99}){0,3}$/;
/** As much as the website lets a finished picture have. */
const MOST_BYTES = 1_000_000;
/** Its pictures are far smaller. A small file can hold a huge one. */
const MOST_WIDE = 4096;

/**
 * The address as it is, if it leads to one of our own pictures, or null. It is
 * compared letter by letter, so nothing in it can lead anywhere else.
 */
export const pictureAddress = (value: unknown): string | null =>
  typeof value === 'string' &&
  value.startsWith(FOLDER) &&
  NAME.test(value.slice(FOLDER.length)) &&
  new URL(value).href === value
    ? value
    : null;

type Found = { kind: 'png' | 'jpeg' | 'webp'; width: number; height: number };

/** The marks in a JPEG that begin with its size. */
const isSize = (mark: number) =>
  mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark);

/**
 * What the first bytes say, and not what the server says. Only its size is
 * read; the picture stays closed. It throws at the end of a file cut short.
 */
export function lookAt(bytes: Buffer): Found | null {
  const text = (from: number, to: number) => bytes.toString('latin1', from, to);
  if (text(0, 8) === '\x89PNG\r\n\x1a\n' && text(12, 16) === 'IHDR')
    return {
      kind: 'png',
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
    };
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') {
    const kind = 'webp';
    const part = text(12, 16);
    if (part === 'VP8X')
      return {
        ...{ kind, width: bytes.readUIntLE(24, 3) + 1 },
        height: bytes.readUIntLE(27, 3) + 1,
      };
    if (part === 'VP8L' && bytes[20] === 0x2f) {
      const both = bytes.readUInt32LE(21);
      const height = ((both >>> 14) & 0x3fff) + 1;
      return { kind, width: (both & 0x3fff) + 1, height };
    }
    if (part === 'VP8 ' && text(23, 26) === '\x9d\x01\x2a')
      return {
        ...{ kind, width: bytes.readUInt16LE(26) & 0x3fff },
        height: bytes.readUInt16LE(28) & 0x3fff,
      };
    return null;
  }
  if (text(0, 3) !== '\xff\xd8\xff') return null;
  for (let at = 2; bytes.readUInt8(at) === 0xff;) {
    const mark = bytes.readUInt8(at + 1);
    if (isSize(mark))
      return {
        kind: 'jpeg',
        width: bytes.readUInt16BE(at + 7),
        height: bytes.readUInt16BE(at + 5),
      };
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

const isUsual = (length: number) => length > 0 && length <= MOST_WIDE;

/**
 * The picture as an address that holds it, or null. The request carries no
 * sign-in: the pictures are public, and this session has no cookies. Nothing
 * here opens the picture; only a page without any rights draws it.
 */
export async function readPicture(
  address: string,
  unwanted: AbortSignal
): Promise<string | null> {
  const web = session.fromPartition('app-picture', { cache: false });
  return inTime(async (stop) => {
    const answer = await web.fetch(address, {
      ...{ method: 'GET', credentials: 'omit', cache: 'no-store' },
      ...{ redirect: 'error', signal: stop },
    });
    if (!answer.ok) return null;
    const bytes = await readBytes(answer, stop, MOST_BYTES);
    const found = lookAt(bytes);
    return found && isUsual(found.width) && isUsual(found.height)
      ? `data:image/${found.kind};base64,${bytes.toString('base64')}`
      : null;
  }, unwanted);
}
