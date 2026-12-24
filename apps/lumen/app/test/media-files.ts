/** Small invented sound and video files: real headers, and nothing in them that anybody could hear or see, unless a test says so. */
const join = (...parts: (string | number[] | Uint8Array)[]) => Buffer.concat(parts.map((part) => typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part)));
const u32 = (n: number, little = false) => { const out = Buffer.alloc(4); if (little) out.writeUInt32LE(n >>> 0); else out.writeUInt32BE(n >>> 0); return out; };
const u64 = (n: number, little = false) => { const out = Buffer.alloc(8); if (little) out.writeBigInt64LE(BigInt(n)); else out.writeBigInt64BE(BigInt(n)); return out; };

export const wavFile = (seconds: number, sound?: Uint8Array, rate = 16_000) => {
  const data = sound ?? new Uint8Array(seconds * rate * 2);
  return new Uint8Array(join('RIFF', u32(36 + data.length, true), 'WAVEfmt ', u32(16, true), [1, 0, 1, 0], u32(rate, true), u32(rate * 2, true), [2, 0, 16, 0], 'data', u32(data.length, true), data));
};
const box = (name: string, ...parts: Parameters<typeof join>) => { const inside = join(...parts); return join(u32(8 + inside.length), name, inside); };
/** `brand`: "isom" for MP4, "qt  " for QuickTime, "M4A " for sound. */
export const mp4File = (seconds: number, brand = 'isom', { size = 100, long = false } = {}) => new Uint8Array(join(box('ftyp', brand, u32(512)), box('mdat', new Uint8Array(size)),
  box('moov', box('mvhd', ...(long ? [[1, 0, 0, 0], u64(0), u64(0), u32(600), u64(seconds * 600)] : [[0, 0, 0, 0], u32(0), u32(0), u32(600), u32(seconds * 600)]), new Uint8Array(80)))));
/** `said`: with its length in front. Without, as a browser records it, with a size nobody knew yet. */
export const webmFile = (seconds: number, said = true) => {
  const float = Buffer.alloc(8); float.writeDoubleBE(seconds * 1_000);
  return new Uint8Array(join([0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x82, 0x84], 'webm', [0x18, 0x53, 0x80, 0x67, 1, 255, 255, 255, 255, 255, 255, 255], [0x15, 0x49, 0xa9, 0x66, said ? 0x92 : 0x87, 0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40],
    ...(said ? [[0x44, 0x89, 0x88], float] : []), [0x1f, 0x43, 0xb6, 0x75, 1, 255, 255, 255, 255, 255, 255, 255, 0xe7, 0x84], u32(seconds * 1_000), [0xa3, 0x84, 0x81, 0, 0, 0]));
};
/** Frames of 26 ms at 128 kbit/s. */
export const mp3File = (frames: number, tag = true) => new Uint8Array(join(...(tag ? ['ID3', [4, 0, 0, 0, 0, 1, 0], new Uint8Array(128)] : []), ...Array.from({ length: frames }, () => join([0xff, 0xfb, 0x90, 0], new Uint8Array(413)))));
export const oggFile = (seconds: number) => new Uint8Array(join('OggS', new Uint8Array(24), 'OpusHead', new Uint8Array(40), 'OggS', [0, 4], u64(seconds * 48_000, true), new Uint8Array(30)));
export const flacFile = (seconds: number, rate = 44_100) => new Uint8Array(join('fLaC', [0x80, 0, 0, 34], new Uint8Array(10), u32(rate << 12 | 1 << 9), u32(seconds * rate), new Uint8Array(20)));
