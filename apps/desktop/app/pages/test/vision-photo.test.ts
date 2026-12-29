import { expect, test } from 'bun:test';
import { PHOTO } from '../../src/shared/vision/board';
import type { Converted } from '../../src/shared/vision/heic';
import {
  checkPhoto,
  drawPhoto,
  kindOfPhoto,
  PhotoRefused,
  type PhotoTrouble,
  sizeOfPhoto,
  smaller,
} from '../src/ui/routes/vision/photo-file';

const never = () => {
  throw new Error('It was converted');
};
const bytes = (...parts: (string | number[])[]) =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === 'string'
        ? [...part].map((sign) => sign.charCodeAt(0))
        : part
    )
  );
const four = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const two = (n: number) => [n >>> 8, n & 255];
const png = (width: number, height: number) =>
  bytes('\x89PNG\r\n\x1a\n', four(13), 'IHDR', four(width), four(height));
/** With a part before the size that has a false one in it, as cameras write. */
const jpeg = (width: number, height: number) => {
  const inside = [0xff, 0xc0, 0, 17, 8, ...two(1), ...two(1), 3];
  return bytes(
    [0xff, 0xd8, 0xff, 0xe1, ...two(inside.length + 2), ...inside],
    [0xff, 0xff, 0xc2, 0, 17, 8, ...two(height), ...two(width), 3]
  );
};
const low = (n: number, count: number) =>
  Array.from({ length: count }, (_, at) => (n >>> (8 * at)) & 255);
const webp = (name: string, ...data: number[]) =>
  bytes('RIFF', four(0), 'WEBP', name, four(0), data);
const why = (given: Uint8Array): PhotoTrouble | undefined => {
  try {
    checkPhoto(given);
  } catch (error) {
    if (error instanceof PhotoRefused) return error.why;
    throw error;
  }
  return undefined;
};

test('the size is read before anything is drawn', () => {
  const sizes: [Uint8Array, string][] = [
    [png(640, 480), 'png'],
    [jpeg(640, 480), 'jpeg'],
    [bytes('GIF89a', low(640, 2), low(480, 2), [0, 0, 0]), 'gif'],
    [webp('VP8X', 0, 0, 0, 0, ...low(639, 3), ...low(479, 3)), 'webp'],
    [
      webp('VP8 ', 0, 0, 0, 0x9d, 1, 0x2a, ...low(640, 2), ...low(480, 2)),
      'webp',
    ],
    [webp('VP8L', 0x2f, ...low(639 | (479 << 14), 4)), 'webp'],
  ];
  for (const [file, kind] of sizes) {
    expect(kindOfPhoto(file)).toBe(kind as never);
    expect(sizeOfPhoto(file, kind as never)).toEqual([640, 480]);
    expect(why(file)).toBeUndefined();
  }
});

test('what is no photo, or too large, says so', () => {
  expect(why(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe(
    'not-photo'
  );
  expect(why(bytes('%PDF-1.7'))).toBe('not-photo');
  expect(why(bytes('<html>photo.png</html>'))).toBe('not-photo');
  expect(why(new Uint8Array())).toBe('not-photo');
  expect(why(bytes(four(24), 'ftypisom', four(0)))).toBe('not-photo');
  expect(why(png(100_000, 100_000))).toBe('too-many-pixels');
  expect(why(png(0, 10))).toBe('unreadable');
  expect(why(png(640, 480).subarray(0, 18))).toBe('unreadable');
  expect(why(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(
    'unreadable'
  );
});

test('a file that is too large is refused before it is read', async () => {
  const file = {
    size: PHOTO.file + 1,
    arrayBuffer() {
      throw new Error('It was read');
    },
  } as unknown as Blob;
  const error = await drawPhoto(file, never).catch(
    (error: unknown) => error
  );
  expect(error).toBeInstanceOf(PhotoRefused);
  expect((error as PhotoRefused).why).toBe('too-large');
});

test('macOS converts a HEIC photo, and its answer is checked too', async () => {
  const heic = bytes(four(24), 'ftypheic', four(0));
  expect(checkPhoto(heic)).toBe('heic');
  const given: Uint8Array[] = [];
  const refusal = async (answer: Converted) => {
    const error = await drawPhoto(new Blob([heic]), async (file) => {
      given.push(file);
      return answer;
    }).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(PhotoRefused);
    return (error as PhotoRefused).why;
  };
  expect(await refusal({ why: 'too-many-pixels' })).toBe('too-many-pixels');
  expect(await refusal({ why: 'unreadable' })).toBe('unreadable');
  expect(await refusal({ bytes: heic })).toBe('unreadable');
  expect(await refusal({ bytes: bytes('<svg/>') })).toBe('not-photo');
  expect(await refusal({ bytes: jpeg(60_000, 60_000) })).toBe('too-many-pixels');
  expect(given).toEqual(Array.from({ length: 5 }, () => heic));
});

test('a photo gets smaller and never larger, and keeps its form', () => {
  expect(smaller(3_200, 1_600)).toEqual([1_600, 800]);
  expect(smaller(300, 200)).toEqual([300, 200]);
  expect(smaller(100_000, 1)).toEqual([1_600, 1]);
});
