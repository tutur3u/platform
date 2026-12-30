import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { PHOTO } from './board.ts';

/** Why these bytes are no photo that can be kept. */
export class BadPhoto extends Error {}

/** They say where, when and how a photo was made, or change its colours. */
const LEFT_OUT = ['ICCP', 'EXIF', 'XMP '];
const HEAD = 12;
const ALPHA = 0x10;

const bad = (why: string): never => {
  throw new BadPhoto(why);
};

/** The size that the picture itself has, and not only what its head says. */
function sizeOf(name: string, data: Buffer): [width: number, height: number] {
  if (name === 'VP8 ') {
    const isKey = data.length > 10 && ((data[0] ?? 1) & 1) === 0;
    if (!isKey || data.readUIntBE(3, 3) !== 0x9d012a) return bad('no picture');
    return [data.readUInt16LE(6) & 0x3fff, data.readUInt16LE(8) & 0x3fff];
  }
  if (data.length < 6 || data[0] !== 0x2f) return bad('no picture');
  const bits = data.readUInt32LE(1);
  if (bits >>> 29 !== 0) return bad('another version');
  return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
}

function chunk(name: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(name, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
}

/**
 * Takes a WebP file apart and puts a new one together from the parts with the
 * picture. The parts for the place, the camera and the colours are left out, and
 * so is anything between or behind the parts. What is inside the picture itself
 * stays as it came: the page has drawn it anew in its closed room, so nothing of
 * the chosen file is in there. It is not decoded here, so a harmful picture
 * meets no decoder in this process.
 */
export function cleanWebp(given: Uint8Array): {
  bytes: Buffer;
  width: number;
  height: number;
} {
  if (given.length > PHOTO.bytes) return bad('too large');
  const file = Buffer.from(given);
  if (
    file.length < HEAD + 8 ||
    file.toString('latin1', 0, 4) !== 'RIFF' ||
    file.toString('latin1', 8, HEAD) !== 'WEBP' ||
    file.readUInt32LE(4) + 8 !== file.length
  )
    return bad('no WebP');
  const parts = new Map<string, Buffer>();
  for (let at = HEAD; at < file.length;) {
    if (at + 8 > file.length) return bad('cut off');
    const name = file.toString('latin1', at, at + 4);
    const size = file.readUInt32LE(at + 4);
    const end = at + 8 + size;
    if (end + (size % 2) > file.length) return bad('cut off');
    if (!LEFT_OUT.includes(name)) {
      // One that moves has parts of other names.
      if (!['VP8X', 'ALPH', 'VP8 ', 'VP8L'].includes(name) || parts.has(name))
        return bad('not a still picture');
      parts.set(name, file.subarray(at + 8, end));
    }
    at = end + (size % 2);
  }
  const plain = parts.get('VP8 ');
  const lossless = parts.get('VP8L');
  if (!plain === !lossless) return bad('no picture');
  const name = plain ? 'VP8 ' : 'VP8L';
  const picture = (plain ?? lossless) as Buffer;
  const [width, height] = sizeOf(name, picture);
  if (width < 1 || height < 1 || width > PHOTO.side || height > PHOTO.side)
    return bad('too large');
  const wide = parts.get('VP8X');
  if (
    wide &&
    (wide.length !== 10 ||
      wide.readUIntLE(4, 3) + 1 !== width ||
      wide.readUIntLE(7, 3) + 1 !== height)
  )
    return bad('two sizes');
  const alpha = parts.get('ALPH');
  if (alpha && (!plain || !wide)) return bad('not a still picture');
  const body = [chunk(name, picture)];
  if (alpha) {
    const head = Buffer.alloc(10);
    head[0] = ALPHA;
    head.writeUIntLE(width - 1, 4, 3);
    head.writeUIntLE(height - 1, 7, 3);
    body.unshift(chunk('VP8X', head), chunk('ALPH', alpha));
  }
  const inside = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...body]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 'latin1');
  riff.writeUInt32LE(inside.length, 4);
  return { bytes: Buffer.concat([riff, inside]), width, height };
}

/**
 * The ID of a photo, always the same for the same bytes. The app gives it out,
 * and the server works it out again.
 */
export function photoId(bytes: Uint8Array): string {
  const text = Buffer.from(bytes).toString('base64');
  const hex = createHash('sha256').update(`photo\n${text}`).digest('hex');
  const variant = ((Number.parseInt(hex[16] ?? '0', 16) & 3) | 8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    variant + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
}

/**
 * Only for bytes that are clean already. A file with a place, a camera or anything
 * else in it is refused and not changed, so what is read back is what was sent.
 */
export function readCleanPhoto(given: Uint8Array): {
  id: string;
  sha256: string;
  width: number;
  height: number;
} {
  const { bytes, width, height } = cleanWebp(given);
  if (!bytes.equals(given)) return bad('not clean');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { id: photoId(bytes), sha256, width, height };
}
