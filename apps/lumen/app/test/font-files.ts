import { deflateSync } from 'node:zlib';
import { pdfFile, says, stream } from './pdf-files';

const short = (...all: number[]) => { const bytes = Buffer.alloc(all.length * 2); all.forEach((one, at) => bytes.writeUInt16BE(one & 0xffff, at * 2)); return bytes; };
const long = (...all: number[]) => { const bytes = Buffer.alloc(all.length * 4); all.forEach((one, at) => bytes.writeUInt32BE(one >>> 0, at * 4)); return bytes; };
const padded = (bytes: Buffer) => Buffer.concat([bytes, Buffer.alloc((4 - bytes.length % 4) % 4)]);

/** An invented TrueType font of two boxes. Its table of letters has this many parts, and each names the same letters. */
export function trueType(parts: number, letters: number) {
  const each = (value: number) => Buffer.concat(Array<Buffer>(parts).fill(short(value)));
  const box = padded(Buffer.concat([short(1, 0, 0, 500, 700, 3, 0), Buffer.from([1, 1, 1, 1]), short(0, 500, 0, -500, 0, 0, 700, 0)]));
  const tables: [string, Buffer][] = [
    ['cmap', Buffer.concat([short(0, 1, 0, 3), long(12), short(4, 0xffff, 0, parts * 2, 0, 0, 0), each(letters - 1), short(0), each(0), each(1), each(0)])],
    ['glyf', Buffer.concat([box, box])],
    ['head', Buffer.concat([long(0x10000, 0x10000, 0, 0x5f0f3cf5), short(0, 1000), Buffer.alloc(16), short(0, 0, 500, 700, 0, 8, 2, 1, 0)])],
    ['hhea', Buffer.concat([long(0x10000), short(800, -200, 0, 600, 0, 0, 500, 1, 0, 0, 0, 0, 0, 0, 0, 2)])],
    ['hmtx', short(600, 0, 600, 0)], ['loca', long(0, box.length, box.length * 2)],
    ['maxp', Buffer.concat([long(0x10000), short(2, 4, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)])], ['post', Buffer.concat([long(0x30000), Buffer.alloc(28)])],
  ];
  let at = 12 + tables.length * 16;
  const list = tables.map(([name, body]) => { const entry = Buffer.concat([Buffer.from(name), long(0, at, body.length)]); at += padded(body).length; return entry; });
  return Buffer.concat([long(0x10000), short(tables.length, 128, 3, 0), ...list, ...tables.map(([, body]) => padded(body))]);
}

/** The head of an invented Type 1 font, with a list of this many numbers in it. */
export const typeOne = (numbers: number) => Buffer.concat([
  Buffer.from('%!PS-AdobeFont-1.0: Invented\n/FontName /Invented def\n/FontMatrix ['), Buffer.alloc(numbers * 2, '0 '), Buffer.from('] def\ncurrentfile eexec\n'), Buffer.alloc(600, 'x'),
]);

/** Three pages. The second one is written in this font. */
export function withFont(font: Buffer, kind: 'TrueType' | 'Type1') {
  const about = kind === 'Type1' ? `/Length1 ${font.length - 600} /Length2 600 /Length3 0` : `/Length1 ${font.length}`;
  return pdfFile({
    pages: [says('First page'), 'BT /F2 40 Tf 72 600 Td (AB) Tj ET', says('Third page')], resources: '/Font << /F1 3 0 R /F2 30 0 R >>',
    objects: {
      30: `<< /Type /Font /Subtype /${kind} /BaseFont /ABCDEF+Invented /Encoding /WinAnsiEncoding /FirstChar 65 /LastChar 66 /Widths [600 600] /FontDescriptor 31 0 R >>`,
      31: `<< /Type /FontDescriptor /FontName /ABCDEF+Invented /Flags 32 /FontBBox [0 0 500 700] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 /FontFile${kind === 'Type1' ? '' : '2'} 32 0 R >>`,
      32: stream(`${about} /Filter /FlateDecode`, deflateSync(font)),
    },
  });
}
