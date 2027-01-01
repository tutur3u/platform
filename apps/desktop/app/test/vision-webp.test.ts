import assert from 'node:assert/strict';
import test from 'node:test';
import { BadPhoto, cleanWebp } from '../src/main/vision/webp.ts';
import { PHOTO } from '../src/shared/vision/board.ts';
import { photo, plainPicture, webpOf, wideHead } from './vision-help.ts';

const ICC = 0x20;
const ALPHA = 0x10;
const EXIF = 0x08;
const XMP = 0x04;
const MOVES = 0x02;
const PLACE = Buffer.from('Exif\0\0GPS 10.7769 N 106.7009 E, Camera X100');
const refused = (bytes: Uint8Array, about = '') =>
  assert.throws(() => cleanWebp(bytes), BadPhoto, about);

test('the place, the camera and the colours of a photo are left out', () => {
  const picture = plainPicture(80, 61, 'odd');
  const { bytes, width, height } = cleanWebp(
    webpOf(
      ['VP8X', wideHead(80, 61, ICC | EXIF | XMP)],
      ['ICCP', Buffer.from('A profile')],
      ['VP8 ', picture],
      ['EXIF', PLACE],
      ['XMP ', Buffer.from('<x:xmpmeta>Somebody</x:xmpmeta>')]
    )
  );
  // Exactly what a file with nothing but this picture is.
  assert.deepEqual(bytes, webpOf(['VP8 ', picture]));
  assert.deepEqual([width, height], [80, 61]);
  for (const word of ['GPS', 'Camera', 'xmpmeta', 'EXIF', 'ICCP', 'VP8X'])
    assert.ok(!bytes.includes(word), word);
  // A second time changes nothing, so the same photo has one ID.
  assert.deepEqual(cleanWebp(bytes).bytes, bytes);
});

test('a photo that can be seen through keeps that and nothing else', () => {
  const picture = plainPicture(80, 60);
  const alpha = Buffer.from('see-through');
  const { bytes } = cleanWebp(
    webpOf(
      ['VP8X', wideHead(80, 60, ALPHA | EXIF)],
      ['ALPH', alpha],
      ['VP8 ', picture],
      ['EXIF', PLACE]
    )
  );
  const expected = webpOf(
    ['VP8X', wideHead(80, 60, ALPHA)],
    ['ALPH', alpha],
    ['VP8 ', picture]
  );
  assert.deepEqual(bytes, expected);
});

/** Files of one point from a real encoder: with loss, without, see-through. */
const REAL = [
  'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA',
  'UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==',
  'UklGRkoAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAQUxQSAwAAAARBxAR/Q9ERP8DAABWUDggGAAAABQBAJ0BKgEAAQAAAP4AAA3AAP7mtQAAAA==',
];

test('a real file stays as it is, and loses what is added to it', () => {
  for (const text of REAL) {
    const real = Buffer.from(text, 'base64');
    const { bytes, width, height } = cleanWebp(real);
    assert.deepEqual([width, height], [1, 1]);
    assert.deepEqual(bytes, real);
    const more = webpOf(['EXIF', PLACE]).subarray(12);
    const file = Buffer.concat([real, more]);
    file.writeUInt32LE(file.length - 8, 4);
    assert.deepEqual(cleanWebp(file).bytes, real);
  }
});

test('the size without loss is read from the picture as well', () => {
  const head = Buffer.alloc(5);
  head[0] = 0x2f;
  head.writeUInt32LE((299 | (199 << 14)) >>> 0, 1);
  const { width, height } = cleanWebp(
    webpOf(['VP8L', Buffer.concat([head, Buffer.from('data')])])
  );
  assert.deepEqual([width, height], [300, 200]);
  head.writeUInt32LE((299 | (199 << 14) | (1 << 29)) >>> 0, 1);
  refused(webpOf(['VP8L', Buffer.concat([head, Buffer.from('data')])]));
});

test('what is no still photo in this form is refused', () => {
  const good = photo();
  const text = (value: string) => Buffer.from(value);
  refused(new Uint8Array(), 'empty');
  refused(text('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'SVG');
  refused(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), 'PNG');
  refused(good.subarray(0, -2), 'cut off');
  refused(Buffer.concat([good, text('more')]), 'more behind it');
  refused(webpOf(['EXIF', PLACE]), 'no picture');
  refused(webpOf(['VP8 ', text('no picture at all')]), 'not a key frame');
  refused(webpOf(['VP8 ', plainPicture(0, 60)]), 'no width');
  refused(photo('x', PHOTO.side + 1, 10), 'too wide');
  refused(photo('x'.repeat(PHOTO.bytes)), 'too many bytes');
  const picture = plainPicture(80, 60);
  refused(webpOf(['VP8 ', picture], ['VP8 ', picture]), 'two pictures');
  refused(webpOf(['VP8 ', picture], ['ABCD', PLACE]), 'unknown part');
  refused(
    webpOf(['VP8X', wideHead(9_000, 9_000, 0)], ['VP8 ', picture]),
    'two sizes'
  );
  refused(
    webpOf(
      ['VP8X', wideHead(80, 60, MOVES)],
      ['ANIM', Buffer.alloc(6)],
      ['ANMF', Buffer.alloc(24)]
    ),
    'it moves'
  );
  // A part that claims to be longer than the file.
  const long = Buffer.from(good);
  long.writeUInt32LE(0xfffffff0, 16);
  refused(long, 'a false length');
});
