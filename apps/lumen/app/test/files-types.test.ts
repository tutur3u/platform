import { expect, test } from 'bun:test';
import { cleanName, FILE_LIMITS, pictureSize, typeOfFile } from '../src/chat-files/types';
import { MAIL } from '../src/data/mail-notes';
import { DOCX, EPUB, ODP, ODS, ODT, PPTX, RTF, XLSX } from '../src/data/office-types';
import { gif, gifWith, jpeg, png, webp } from './picture-files';

const text = (value: string) => new TextEncoder().encode(value);

test('a picture is what its first bytes say, and its size is read without drawing it', () => {
  for (const [bytes, mime] of [[png(30, 20), 'image/png'], [jpeg(30, 20), 'image/jpeg'], [gif(30, 20), 'image/gif'], [webp('VP8X', 30, 20), 'image/webp'], [webp('VP8L', 30, 20), 'image/webp'], [webp('VP8 ', 30, 20), 'image/webp']] as const) {
    expect(pictureSize(bytes)).toEqual({ width: 30, height: 20 });
    // Whatever it is called.
    for (const name of ['shot.png', 'shot.txt', 'shot', 'shot.pdf']) expect(typeOfFile(name, bytes)).toEqual({ kind: 'picture', mime });
  }
});

test('a small file that says it is a huge picture is refused before anything draws it', () => {
  const most = FILE_LIMITS.side;
  for (const bytes of [png(60_000, 60_000), jpeg(65_535, 65_535), gif(65_535, 65_535), webp('VP8X', 16_777_216, 16_777_216), png(most + 1, 1), png(most, most), png(0xffffffff, 2)]) expect(typeOfFile('a.png', bytes)).toBe('files.pixels');
  expect(typeOfFile('a.png', png(8_000, 6_000))).toEqual({ kind: 'picture', mime: 'image/png' });
  for (const bytes of [png(0, 5), jpeg(0, 5), png(5, 5).subarray(0, 20), jpeg(5, 5).subarray(0, 4), gif(5, 5).subarray(0, 7), new Uint8Array([0xff, 0xd8, 0xff, ...Array(50).fill(0)])]) expect(typeOfFile('a.png', bytes)).toBe('files.damaged');
});

test('a GIF is as large as its largest frame, whatever its header says', () => {
  expect(pictureSize(gifWith(10, 10, [[0, 0, 16_000, 16_000]]))).toEqual({ width: 16_000, height: 16_000 });
  // In a later frame, moved to the side, behind a comment and bytes that belong to nothing, and in a file that ends in the middle.
  expect(pictureSize(gifWith(10, 10, [[0, 0, 10, 10], [500, 20, 30, 40]]))).toEqual({ width: 530, height: 60 });
  const hidden = gifWith(10, 10, [[0, 0, 16_000, 16_000]], [0x21, 0xfe, 3, 0x2c, 0x2c, 0x3b, 0, 0, 7]);
  for (const bytes of [hidden, hidden.subarray(0, -4)]) expect(typeOfFile('a.gif', bytes)).toBe('files.pixels');
  // An ordinary one, also with frames smaller than itself and something behind its end.
  const plain = gifWith(300, 200, [[0, 0, 300, 200], [10, 10, 20, 20]]);
  for (const bytes of [plain, new Uint8Array([...plain, 0x2c, ...Array(20).fill(0xff)])]) expect(pictureSize(bytes)).toEqual({ width: 300, height: 200 });
});

test('every other file is named for what it is, or refused with the reason', () => {
  expect(typeOfFile('Report.PDF', text('%PDF-1.7'))).toEqual({ kind: 'pdf', mime: 'application/pdf' });
  expect(typeOfFile('a.docx', text('PK\x03\x04…'))).toEqual({ kind: 'word', mime: DOCX });
  expect(typeOfFile('a.xlsx', text('PK\x03\x04…'))).toEqual({ kind: 'sheet', mime: XLSX });
  expect(typeOfFile('a.pptx', text('PK\x03\x04…'))).toEqual({ kind: 'slides', mime: PPTX });
  expect(typeOfFile('a.odt', text('PK\x03\x04…'))).toEqual({ kind: 'word', mime: ODT });
  expect(typeOfFile('a.ods', text('PK\x03\x04…'))).toEqual({ kind: 'sheet', mime: ODS });
  expect(typeOfFile('a.rtf', text('{\\rtf1 x}'))).toEqual({ kind: 'word', mime: RTF });
  expect(typeOfFile('a.odp', text('PK\x03\x04…'))).toEqual({ kind: 'slides', mime: ODP });
  expect(typeOfFile('a.epub', text('PK\x03\x04…'))).toEqual({ kind: 'word', mime: EPUB });
  expect(typeOfFile('notes.md', text('# Hello'))).toEqual({ kind: 'text', mime: 'text/markdown' });
  expect(typeOfFile('a.EML', text('From: Lan'))).toEqual({ kind: 'mail', mime: MAIL });
  expect(typeOfFile('a.eml', text('MZ\0'))).toBe('files.damaged');
  expect(typeOfFile('a.html', text('<script>alert(1)</script>'))).toEqual({ kind: 'text', mime: 'text/html' });
  for (const name of ['a.pdf', 'a.docx', 'a.xlsx', 'a.pptx', 'a.odt', 'a.ods', 'a.rtf', 'a.odp', 'a.epub', 'a.png', 'a.jpg']) expect(typeOfFile(name, text('MZ not that'))).toBe('files.damaged');
  for (const name of ['a.svg', 'a.exe', 'a.docm', 'a.xlsm', 'a.pptm', 'a.avi', 'a.tiff', 'noending', 'a.']) expect(typeOfFile(name, text('<svg onload="alert(1)">'))).toBe('files.unknown');
  for (const name of ['a.doc', 'a.xls', 'a.ppt']) expect(typeOfFile(name, text('x'))).toBe('files.old');
  expect(typeOfFile('a.zip', text('PK\x03\x04'))).toBe('files.zip');
  expect(typeOfFile('a.txt', new Uint8Array())).toBe('files.empty');
  expect(typeOfFile('a.txt', new Uint8Array([77, 90, 0, 1, 2]))).toBe('files.damaged');
  expect(typeOfFile('a.txt', new Uint8Array(FILE_LIMITS.bytes + 1))).toBe('files.tooBig');
});

test('a name keeps no folder, no hidden mark and no more than fits', () => {
  expect(cleanName('../../etc/passwd')).toBe('passwd');
  expect(cleanName('C:\\Users\\a\\plan.docx')).toBe('plan.docx');
  // This one would be shown as "photo-gpj.exe" the other way round.
  expect(cleanName('photo-\u202egpj.exe')).toBe('photo-gpj.exe');
  expect(cleanName('a\u0000b\nc\u200b.txt')).toBe('abc.txt');
  expect(cleanName('Báo cáo quý 4.pdf')).toBe('Báo cáo quý 4.pdf');
  for (const empty of ['', '/', '\u202e', '   ']) expect(cleanName(empty)).toBe('file');
  const long = cleanName(`${'x'.repeat(400)}.pdf`);
  expect(long.length).toBeLessThan(170);
  expect(long).toEndWith('….pdf');
});

