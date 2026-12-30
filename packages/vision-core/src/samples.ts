import { Buffer } from 'node:buffer';
import { PHOTO, SPACE } from './board.ts';

/**
 * Made-up boards and photos, good and bad. The app and the website both test
 * their reader with these, so neither takes what the other one refuses.
 */
const chunk = (name: string, data: Buffer) => {
  const head = Buffer.alloc(8);
  head.write(name, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
};
function webpOf(...parts: [name: string, data: Buffer][]): Buffer {
  const inside = Buffer.concat([
    Buffer.from('WEBP'),
    ...parts.map(([name, data]) => chunk(name, data)),
  ]);
  const head = Buffer.alloc(8);
  head.write('RIFF');
  head.writeUInt32LE(inside.length, 4);
  return Buffer.concat([head, inside]);
}
function plainPicture(width: number, height: number, body = 'x') {
  const head = Buffer.from([0x10, 0, 0, 0x9d, 0x01, 0x2a, 0, 0, 0, 0]);
  head.writeUInt16LE(width, 6);
  head.writeUInt16LE(height, 8);
  return Buffer.concat([head, Buffer.from(body)]);
}
function wideHead(width: number, height: number, flags: number) {
  const head = Buffer.alloc(10);
  head[0] = flags;
  head.writeUIntLE(width - 1, 4, 3);
  head.writeUIntLE(height - 1, 7, 3);
  return head;
}
const real = (text: string) => Buffer.from(text, 'base64');
const PLACE = Buffer.from('Exif\0\0GPS 10.7769 N 106.7009 E, Camera X100');
const picture = plainPicture(80, 60);
const plain = webpOf(['VP8 ', picture]);

/** A small photo of its own for each text. */
export const samplePhoto = (body = 'x', width = 80, height = 60): Buffer =>
  webpOf(['VP8 ', plainPicture(width, height, body)]);

/** Clean files, with the size in the picture. The first three are of a real encoder. */
export const goodPhotos: {
  name: string;
  bytes: Buffer;
  size: [number, number];
}[] = [
  {
    name: 'with loss',
    bytes: real('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'),
    size: [1, 1],
  },
  {
    name: 'without loss',
    bytes: real('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=='),
    size: [1, 1],
  },
  {
    name: 'see-through',
    bytes: real(
      'UklGRkoAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAQUxQSAwAAAARBxAR/Q9ERP8DAABWUDggGAAAABQBAJ0BKgEAAQAAAP4AAA3AAP7mtQAAAA=='
    ),
    size: [1, 1],
  },
  { name: 'made up', bytes: plain, size: [80, 60] },
  {
    name: 'the largest',
    bytes: samplePhoto(
      'x'.repeat(PHOTO.bytes - plain.length + 1),
      PHOTO.side,
      PHOTO.side
    ),
    size: [PHOTO.side, PHOTO.side],
  },
];

/** `cleanable` ones become clean when the app takes them. Nobody keeps them as they are. */
export const badPhotos: { name: string; bytes: Buffer; cleanable?: true }[] = [
  {
    name: 'with a place and a camera',
    bytes: webpOf(['VP8X', wideHead(80, 60, 0x08)], ['VP8 ', picture], ['EXIF', PLACE]),
    cleanable: true,
  },
  {
    name: 'with notes',
    bytes: webpOf(['VP8 ', picture], ['XMP ', Buffer.from('<x:xmpmeta/>')]),
    cleanable: true,
  },
  {
    name: 'with a colour profile',
    bytes: webpOf(['ICCP', Buffer.from('A profile')], ['VP8 ', picture]),
    cleanable: true,
  },
  { name: 'empty', bytes: Buffer.alloc(0) },
  { name: 'SVG', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') },
  {
    name: 'PNG',
    bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]),
  },
  { name: 'cut off', bytes: plain.subarray(0, -2) },
  { name: 'more behind it', bytes: Buffer.concat([plain, Buffer.from('more')]) },
  { name: 'no picture', bytes: webpOf(['EXIF', PLACE]) },
  { name: 'two pictures', bytes: webpOf(['VP8 ', picture], ['VP8 ', picture]) },
  { name: 'an unknown part', bytes: webpOf(['VP8 ', picture], ['ABCD', PLACE]) },
  { name: 'no width', bytes: samplePhoto('x', 0, 60) },
  { name: 'too wide', bytes: samplePhoto('x', PHOTO.side + 1, 10) },
  { name: 'too many bytes', bytes: samplePhoto('x'.repeat(PHOTO.bytes)) },
  {
    name: 'two sizes',
    bytes: webpOf(['VP8X', wideHead(9_000, 9_000, 0)], ['VP8 ', picture]),
  },
  {
    name: 'one that moves',
    bytes: webpOf(
      ['VP8X', wideHead(80, 60, 0x02)],
      ['ANIM', Buffer.alloc(6)],
      ['ANMF', Buffer.alloc(24)]
    ),
  },
];

export const sampleId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const goal = (more: object = {}) => ({
  ...{ kind: 'goal', id: sampleId(1), v: 1, x: 10, y: 20, w: 400, h: 200 },
  ...{ title: 'Đọc 12 quyển sách 📚', note: '', due: '2027-06-30' },
  ...{ progress: 40, colour: 'mint', links: [] as object[] },
  ...more,
});
const text = {
  ...{ kind: 'text', id: sampleId(2), v: 3, x: 0, y: 0, w: 80, h: 60 },
  ...{ text: 'One line\nand "another"', size: 'm', colour: 'plain' },
};
export const samplePicture = (n: number, photo: string) => ({
  ...{ kind: 'photo', id: sampleId(n), v: 1, x: 0, y: 0, w: 80, h: 60 },
  ...{ photo, alt: 'A made-up hill', fit: 'cover' },
});
export const sampleBoard = (items: object[], format = 1, gone: object[] = []) =>
  JSON.stringify({ format, items, gone });

export const goodBoards: { name: string; text: string; photos: string[] }[] = [
  { name: 'an empty one', text: sampleBoard([]), photos: [] },
  {
    name: 'one with everything',
    text: sampleBoard(
      [
        samplePicture(3, sampleId(90)),
        samplePicture(4, sampleId(90)),
        samplePicture(5, sampleId(91)),
        text,
        goal({ links: [{ kind: 'habit', id: 'water', name: '' }] }),
      ],
      1,
      [{ id: sampleId(6), v: 4 }]
    ),
    photos: [sampleId(90), sampleId(91)],
  },
  {
    name: 'a wide one',
    text: sampleBoard([goal({ x: -900, y: 1_400 })], 2),
    photos: [],
  },
];

export const badBoards: {
  name: string;
  text: string;
  why: 'newer' | 'broken' | 'too-large';
}[] = [
  { name: 'a later format', text: '{"format":3,"sheets":[]}', why: 'newer' },
  { name: 'no JSON', text: '{', why: 'broken' },
  { name: 'a list', text: '[]', why: 'broken' },
  { name: 'no format', text: '{"items":[],"gone":[]}', why: 'broken' },
  {
    name: 'an unknown field',
    text: '{"format":1,"items":[],"gone":[],"paper":"dots"}',
    why: 'broken',
  },
  {
    name: 'an unknown kind',
    text: sampleBoard([goal({ kind: 'video' })]),
    why: 'broken',
  },
  {
    name: 'an address as a colour',
    text: sampleBoard([goal({ colour: 'url(https://example.com)' })]),
    why: 'broken',
  },
  {
    name: 'a wide place in format 1',
    text: sampleBoard([goal({ x: SPACE.width })]),
    why: 'broken',
  },
  {
    name: 'an endless place',
    text: sampleBoard([goal({ x: 1e12 })], 2),
    why: 'broken',
  },
  { name: 'an ID twice', text: sampleBoard([goal(), goal()]), why: 'broken' },
  {
    name: 'too long a title',
    text: sampleBoard([goal({ title: 'x'.repeat(201) })]),
    why: 'too-large',
  },
  {
    name: 'too many photos',
    text: sampleBoard(
      Array.from({ length: 61 }, (_, n) =>
        samplePicture(n, sampleId(1_000 + n))
      )
    ),
    why: 'too-large',
  },
];
