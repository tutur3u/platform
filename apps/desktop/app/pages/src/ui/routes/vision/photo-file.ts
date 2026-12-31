import { PHOTO } from '../../../../../src/shared/vision/board';
import { type Converted, isHeic } from '../../../../../src/shared/vision/heic';

export type PhotoTrouble =
  | 'not-photo'
  | 'too-large'
  | 'too-many-pixels'
  | 'unreadable';
export class PhotoRefused extends Error {
  readonly why: PhotoTrouble;
  constructor(why: PhotoTrouble) {
    super(why);
    this.why = why;
  }
}

const TYPES = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
} as const;
export type PhotoKind = keyof typeof TYPES | 'heic';

const letters = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

/** What the file really is. Its name and what it says about itself don't count. */
export function kindOfPhoto(bytes: Uint8Array): PhotoKind | null {
  if (letters(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (letters(bytes, 0, 3) === '\xff\xd8\xff') return 'jpeg';
  if (letters(bytes, 0, 4) === 'RIFF' && letters(bytes, 8, 12) === 'WEBP')
    return 'webp';
  if (['GIF87a', 'GIF89a'].includes(letters(bytes, 0, 6))) return 'gif';
  return isHeic(bytes) ? 'heic' : null;
}

/** The size that a JPEG names in the part before its picture. */
function sizeOfJpeg(view: DataView): [number, number] | null {
  let at = 2;
  while (at + 9 < view.byteLength) {
    if (view.getUint8(at) !== 0xff) return null;
    const mark = view.getUint8(at + 1);
    // Any number of these may fill the room before a mark.
    if (mark === 0xff) {
      at += 1;
      continue;
    }
    const isSize =
      mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark);
    if (isSize) return [view.getUint16(at + 7), view.getUint16(at + 5)];
    if (mark === 0xda || mark === 0xd9) return null;
    const length = view.getUint16(at + 2);
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

/** Read from the head of the file, before anything is drawn. */
export function sizeOfPhoto(
  bytes: Uint8Array,
  kind: PhotoKind
): [width: number, height: number] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (kind === 'png') return [view.getUint32(16), view.getUint32(20)];
    if (kind === 'gif')
      return [view.getUint16(6, true), view.getUint16(8, true)];
    if (kind === 'jpeg') return sizeOfJpeg(view);
    if (kind !== 'webp') return null;
    const part = letters(bytes, 12, 16);
    if (part === 'VP8X')
      return [
        (view.getUint32(24, true) & 0xffffff) + 1,
        (view.getUint32(26, true) >>> 8) + 1,
      ];
    if (part === 'VP8 ')
      return [
        view.getUint16(26, true) & 0x3fff,
        view.getUint16(28, true) & 0x3fff,
      ];
    if (part !== 'VP8L') return null;
    const bits = view.getUint32(21, true);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  } catch {
    // The file ends before its size.
    return null;
  }
}

/**
 * Refuses what is no photo or too large, and says which kind it is. macOS checks
 * the size of a HEIC photo before it draws it.
 */
export function checkPhoto(bytes: Uint8Array): PhotoKind {
  if (bytes.length > PHOTO.file) throw new PhotoRefused('too-large');
  const kind = kindOfPhoto(bytes);
  if (!kind) throw new PhotoRefused('not-photo');
  if (kind === 'heic') return kind;
  const size = sizeOfPhoto(bytes, kind);
  if (!size || size[0] < 1 || size[1] < 1) throw new PhotoRefused('unreadable');
  if (size[0] * size[1] > PHOTO.pixels)
    throw new PhotoRefused('too-many-pixels');
  return kind;
}

/** Both sides at most this long. A small photo stays as it is. */
export function smaller(
  width: number,
  height: number,
  side: number = PHOTO.side
): [number, number] {
  const by = Math.min(1, side / Math.max(width, height));
  return [
    Math.max(1, Math.round(width * by)),
    Math.max(1, Math.round(height * by)),
  ];
}

const QUALITY = [0.84, 0.72, 0.58, 0.44];
const SIDES = [1, 0.75, 0.55, 0.4];

async function fromHeic(
  bytes: Uint8Array,
  convert: (bytes: Uint8Array) => Promise<Converted>
) {
  const answer = await convert(bytes);
  if ('why' in answer) throw new PhotoRefused(answer.why);
  // What comes back is checked like any other file.
  const kind = checkPhoto(answer.bytes);
  if (kind === 'heic') throw new PhotoRefused('unreadable');
  return { bytes: answer.bytes, kind };
}

/**
 * Draws the photo anew, smaller, as WebP. Only what can be seen goes along: the
 * place, the camera and the date of a photo are in parts that are never drawn.
 * It is decoded here, in the closed room of the page. Only a HEIC photo is first
 * turned into a JPEG by macOS.
 */
export async function drawPhoto(
  file: Blob,
  convert: (bytes: Uint8Array) => Promise<Converted>
): Promise<Uint8Array> {
  if (file.size > PHOTO.file) throw new PhotoRefused('too-large');
  const chosen = new Uint8Array(await file.arrayBuffer());
  const its = checkPhoto(chosen);
  const { bytes, kind } =
    its === 'heic'
      ? await fromHeic(chosen, convert)
      : { bytes: chosen, kind: its };
  const type = TYPES[kind];
  let bitmap: ImageBitmap;
  try {
    // The type is what the file is, not what it was called.
    bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type }));
  } catch {
    throw new PhotoRefused('unreadable');
  }
  try {
    for (const side of SIDES) {
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = smaller(
        bitmap.width,
        bitmap.height,
        PHOTO.side * side
      );
      const pen = canvas.getContext('2d');
      if (!pen) throw new PhotoRefused('unreadable');
      pen.imageSmoothingQuality = 'high';
      pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of QUALITY) {
        const drawn = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/webp', quality)
        );
        if (drawn?.type !== 'image/webp') throw new PhotoRefused('unreadable');
        if (drawn.size <= PHOTO.bytes)
          return new Uint8Array(await drawn.arrayBuffer());
      }
    }
    throw new PhotoRefused('too-large');
  } finally {
    bitmap.close();
  }
}
