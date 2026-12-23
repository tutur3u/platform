import { FILE_LIMITS, pictureMime, pictureProblem } from '../chat-files/types';
import { LumenError } from '../errors';

export interface SmallPicture { mime: 'image/jpeg' | 'image/png'; data: string }

/** A PNG larger than this is a photo. As a JPEG it is a tenth of that and looks the same to a model. */
const PNG_BYTES = 2_500_000;
const KEPT = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);

/**
 * Only what is needed to draw it. An encoder can carry over a color profile, which can name a screen or a camera, so every
 * part that is not on a short list goes, whatever it holds.
 */
export function bare(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: Uint8Array[] = [];
  if (pictureMime(bytes) === 'image/png') {
    parts.push(bytes.subarray(0, 8));
    for (let at = 8; at + 12 <= bytes.length;) {
      const end = at + 12 + view.getUint32(at);
      if (end > bytes.length) throw new LumenError('data_file_invalid');
      if (KEPT.has(String.fromCharCode(...bytes.subarray(at + 4, at + 8)))) parts.push(bytes.subarray(at, end));
      at = end;
    }
    return Buffer.concat(parts);
  }
  parts.push(bytes.subarray(0, 2));
  for (let at = 2; ;) {
    const marker = bytes[at + 1];
    if (bytes[at] !== 0xff || marker === undefined) throw new LumenError('data_file_invalid');
    // From here on it is the picture itself.
    if (marker === 0xda) { parts.push(bytes.subarray(at)); break; }
    const end = at + 2 + view.getUint16(at + 2);
    // E0 to EF are for programs, and FE is a comment. Of those only E0 and EE say how the picture is drawn.
    if (marker <= 0xe0 || marker === 0xee || (marker > 0xef && marker !== 0xfe)) parts.push(bytes.subarray(at, end));
    at = end;
  }
  return Buffer.concat(parts);
}

/** A copy for a model: turned upright, at most `side` long, and without place, camera, dates or notes. */
export async function smallPicture(bytes: Uint8Array, side: number): Promise<SmallPicture> {
  if (pictureProblem(bytes)) throw new LumenError('data_file_invalid');
  const drawn = () => new Bun.Image(bytes, { maxPixels: FILE_LIMITS.pixels }).resize(side, side, { fit: 'inside', withoutEnlargement: true });
  try {
    // One that can be see-through stays so: black words on nothing would turn into black on black.
    const png = pictureMime(bytes) === 'image/jpeg' ? undefined : bare(await drawn().png().bytes());
    const small = png && png.length <= PNG_BYTES ? png : bare(await drawn().jpeg({ quality: 85 }).bytes());
    return { mime: small === png ? 'image/png' : 'image/jpeg', data: small.toBase64() };
  } catch (error) {
    throw error instanceof LumenError ? error : new LumenError('data_file_invalid');
  }
}
