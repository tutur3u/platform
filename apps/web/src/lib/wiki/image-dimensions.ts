/**
 * Pixel dimensions of PNG, JPEG and WebP bytes, read from the container
 * headers without decoding pixels: PNG IHDR, the first JPEG SOFn frame
 * before SOS, and WebP VP8X/VP8/VP8L. Untrusted input: every read is
 * bounds-checked and anything unreadable returns null.
 * Framework-independent; no Node, Next.js or Workers imports.
 */

export type WikiImageFormat = 'png' | 'jpeg' | 'webp';

/** Largest side and pixel count a Wiki image may declare. */
export const MAX_WIKI_IMAGE_SIDE = 16_384;
export const MAX_WIKI_IMAGE_PIXELS = 64_000_000;

export interface WikiImageDimensions {
  width: number;
  height: number;
}

function u16be(bytes: Uint8Array, at: number) {
  return at + 2 <= bytes.length ? (bytes[at]! << 8) | bytes[at + 1]! : null;
}

function u16le(bytes: Uint8Array, at: number) {
  return at + 2 <= bytes.length ? bytes[at]! | (bytes[at + 1]! << 8) : null;
}

function u24le(bytes: Uint8Array, at: number) {
  return at + 3 <= bytes.length
    ? bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16)
    : null;
}

function u32be(bytes: Uint8Array, at: number) {
  return at + 4 <= bytes.length
    ? ((bytes[at]! << 24) >>> 0) +
        ((bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!)
    : null;
}

function fourcc(bytes: Uint8Array, at: number) {
  return at + 4 <= bytes.length
    ? String.fromCharCode(...bytes.subarray(at, at + 4))
    : null;
}

function sized(width: number | null, height: number | null) {
  return width !== null && height !== null ? { width, height } : null;
}

function pngDimensions(bytes: Uint8Array) {
  if (fourcc(bytes, 12) !== 'IHDR') return null;
  return sized(u32be(bytes, 16), u32be(bytes, 20));
}

/** SOF0-15 except DHT (C4), JPG (C8) and DAC (CC). */
function isStartOfFrame(marker: number) {
  return (
    marker >= 0xc0 &&
    marker <= 0xcf &&
    marker !== 0xc4 &&
    marker !== 0xc8 &&
    marker !== 0xcc
  );
}

function jpegDimensions(bytes: Uint8Array) {
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Standalone markers carry no length.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = u16be(bytes, at + 2);
    if (length === null || length < 2) return null;
    if (isStartOfFrame(marker)) {
      if (length < 7) return null;
      return sized(u16be(bytes, at + 7), u16be(bytes, at + 5));
    }
    at += 2 + length;
  }
  return null;
}

function webpDimensions(bytes: Uint8Array) {
  const chunk = fourcc(bytes, 12);
  if (chunk === 'VP8X') {
    const width = u24le(bytes, 24);
    const height = u24le(bytes, 27);
    return width === null || height === null
      ? null
      : { width: width + 1, height: height + 1 };
  }
  if (chunk === 'VP8 ') {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a)
      return null;
    const width = u16le(bytes, 26);
    const height = u16le(bytes, 28);
    return width === null || height === null
      ? null
      : { width: width & 0x3fff, height: height & 0x3fff };
  }
  if (chunk === 'VP8L') {
    if (bytes[20] !== 0x2f || bytes.length < 25) return null;
    const bits =
      bytes[21]! |
      (bytes[22]! << 8) |
      (bytes[23]! << 16) |
      ((bytes[24]! << 24) >>> 0);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
    };
  }
  return null;
}

export function readWikiImageDimensions(
  bytes: Uint8Array,
  format: WikiImageFormat
): WikiImageDimensions | null {
  if (format === 'png') return pngDimensions(bytes);
  if (format === 'jpeg') return jpegDimensions(bytes);
  return webpDimensions(bytes);
}

/** True when the declared size is readable, non-zero and within bounds. */
export function wikiImageDimensionsAllowed(
  dimensions: WikiImageDimensions | null
) {
  if (!dimensions) return false;
  const { width, height } = dimensions;
  return (
    width > 0 &&
    height > 0 &&
    width <= MAX_WIKI_IMAGE_SIDE &&
    height <= MAX_WIKI_IMAGE_SIDE &&
    width * height <= MAX_WIKI_IMAGE_PIXELS
  );
}
