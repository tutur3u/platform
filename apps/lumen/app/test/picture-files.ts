import { crc32, deflateSync } from 'node:zlib';

const u32 = (value: number) => { const bytes = Buffer.alloc(4); bytes.writeUInt32BE(value >>> 0); return bytes; };
const chunk = (type: string, body: Buffer) => { const data = Buffer.concat([Buffer.from(type), body]); return Buffer.concat([u32(body.length), data, u32(crc32(data))]); };

/** A real PNG in one color. A huge one holds only its first lines, as a hostile file would. `extra` goes in as a note. */
export function png(width: number, height: number, [r, g, b] = [40, 120, 200], extra?: string) {
  const lines = width * height > 4_000_000 ? 1 : height;
  const row = Buffer.alloc(width > 1_000_000 ? 1 : 1 + width * 3);
  for (let at = 1; at + 2 < row.length; at += 3) { row[at] = r!; row[at + 1] = g!; row[at + 2] = b!; }
  return new Uint8Array(Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', Buffer.concat([u32(width), u32(height), Buffer.from([8, 2, 0, 0, 0])])),
    ...(extra ? [chunk('tEXt', Buffer.from(`Comment\0${extra}`))] : []),
    chunk('IDAT', deflateSync(Buffer.concat(Array(lines).fill(row)))), chunk('IEND', Buffer.alloc(0)),
  ]));
}
/** Only the parts of these that say how large they are. */
export const jpeg = (width: number, height: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc4, 0, 3, 0, 0xff, 0xff, 0xc2, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0]);
export const gif = (width: number, height: number) => new Uint8Array([...Buffer.from('GIF89a'), width & 255, width >> 8, height & 255, height >> 8, 0, 0, 0]);
/** One with frames, each with a place and a size of its own, which the header need not agree with. `extra` stands before them. */
export const gifWith = (width: number, height: number, frames: [left: number, top: number, width: number, height: number][], extra: number[] = []) => new Uint8Array([
  ...Buffer.from('GIF89a'), ...[width, height].flatMap((n) => [n & 255, n >> 8]), 0x80, 0, 0, 200, 0, 0, 0, 0, 200, ...extra,
  ...frames.flatMap((frame) => [0x21, 0xf9, 4, 0, 0, 0, 0, 0, 0x2c, ...frame.flatMap((n) => [n & 255, n >> 8]), 0x81, ...Array(12).fill(0x2c), 2, 2, 0x4c, 1, 0]), 0x3b]);
export function webp(kind: 'VP8X' | 'VP8L' | 'VP8 ', width: number, height: number) {
  const bytes = Buffer.alloc(40);
  bytes.write('RIFF', 0); bytes.write('WEBP', 8); bytes.write(kind, 12);
  if (kind === 'VP8X') { bytes.writeUIntLE(width - 1, 24, 3); bytes.writeUIntLE(height - 1, 27, 3); }
  if (kind === 'VP8L') { bytes[20] = 0x2f; bytes.writeUInt32LE((width - 1) | ((height - 1) << 14), 21); }
  if (kind === 'VP8 ') { bytes.writeUInt16LE(width, 26); bytes.writeUInt16LE(height, 28); }
  return new Uint8Array(bytes);
}
