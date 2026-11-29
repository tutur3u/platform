import {
  PLAIN_JPEG,
  PLAIN_PNG,
  PLAIN_WEBP,
  TAGGED_WEBP,
} from '@tuturuuu/storage-core/image-metadata-strip.fixtures';
import { describe, expect, it } from 'vitest';
import {
  readWikiImageDimensions,
  wikiImageDimensionsAllowed,
} from './image-dimensions';

/** RIFF/WEBP with a VP8L chunk declaring `width` x `height`. */
function vp8l(width: number, height: number) {
  const bytes = new Uint8Array(30);
  bytes.set(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8L'), 0);
  bytes[20] = 0x2f;
  const bits = (width - 1) | ((height - 1) << 14);
  new DataView(bytes.buffer).setUint32(21, bits >>> 0, true);
  return bytes;
}

describe('readWikiImageDimensions', () => {
  it('reads PNG IHDR, JPEG SOF, WebP VP8, VP8X and VP8L sizes', () => {
    const size = { width: 16, height: 8 };
    expect(readWikiImageDimensions(PLAIN_PNG, 'png')).toEqual(size);
    expect(readWikiImageDimensions(PLAIN_JPEG, 'jpeg')).toEqual(size);
    expect(readWikiImageDimensions(PLAIN_WEBP, 'webp')).toEqual(size);
    expect(readWikiImageDimensions(TAGGED_WEBP, 'webp')).toEqual(size);
    expect(readWikiImageDimensions(vp8l(16384, 3), 'webp')).toEqual({
      width: 16384,
      height: 3,
    });
  });

  it('returns null for truncated or frameless input', () => {
    expect(
      readWikiImageDimensions(PLAIN_PNG.subarray(0, 20), 'png')
    ).toBeNull();
    // SOI followed straight by SOS: no frame header.
    expect(
      readWikiImageDimensions(
        Uint8Array.of(0xff, 0xd8, 0xff, 0xda, 0, 2),
        'jpeg'
      )
    ).toBeNull();
    expect(
      readWikiImageDimensions(PLAIN_WEBP.subarray(0, 24), 'webp')
    ).toBeNull();
  });
});

describe('wikiImageDimensionsAllowed', () => {
  it.each([
    [{ width: 16_384, height: 1 }, true],
    [{ width: 8000, height: 8000 }, true],
    [{ width: 16_385, height: 1 }, false],
    [{ width: 1, height: 65_535 }, false],
    [{ width: 8001, height: 8000 }, false],
    [{ width: 0, height: 10 }, false],
    [null, false],
  ])('%o -> %s', (dimensions, allowed) => {
    expect(wikiImageDimensionsAllowed(dimensions)).toBe(allowed);
  });
});
