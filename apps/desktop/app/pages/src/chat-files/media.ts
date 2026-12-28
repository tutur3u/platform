/** Sound and video, as far as their first bytes and headers say. Nothing here decodes them, and nothing is run. */
const TYPES: Record<string, string> = {
  wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
};
export const isMediaName = (extension: string) => Object.hasOwn(TYPES, extension);

const is = (bytes: Uint8Array, at: number, text: string) => [...text].every((letter, index) => bytes[at + index] === letter.charCodeAt(0));
const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
/** Pictures in the same box as a video. */
const STILLS = ['avif', 'avis', 'heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'];

/** What a sound or video file is by its first bytes. Its name only tells sound from video where both look the same. */
export function mediaMime(extension: string, bytes: Uint8Array): string | undefined {
  if (is(bytes, 0, 'RIFF') && is(bytes, 8, 'WAVE')) return 'audio/wav';
  if (is(bytes, 0, 'fLaC')) return 'audio/flac';
  if (is(bytes, 0, 'OggS')) return is(bytes, 28, 'OpusHead') || is(bytes, 28, '\x01vorbis') ? 'audio/ogg' : undefined;
  if (is(bytes, 4, 'ftyp')) {
    if (STILLS.some((brand) => is(bytes, 8, brand))) return undefined;
    return is(bytes, 8, 'qt  ') ? 'video/quicktime' : is(bytes, 8, 'M4A ') || is(bytes, 8, 'M4B ') || extension === 'm4a' ? 'audio/mp4' : 'video/mp4';
  }
  if (is(bytes, 0, '\x1a\x45\xdf\xa3')) return new TextDecoder('latin1').decode(bytes.subarray(0, 64)).includes('webm') ? 'video/webm' : undefined;
  if (extension === 'mp3' && (is(bytes, 0, 'ID3') || frameOf(bytes, 0))) return 'audio/mpeg';
  return undefined;
}

const RATES = [[11_025, 12_000, 8_000], undefined, [22_050, 24_000, 16_000], [44_100, 48_000, 32_000]];
const BITS = { one: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], two: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
/** One frame of an MP3: how many bytes it has and how long it sounds. */
function frameOf(bytes: Uint8Array, at: number) {
  const [first, second = 0, third = 0] = [bytes[at], bytes[at + 1], bytes[at + 2]];
  if (first !== 0xff || (second & 0xe6) !== 0xe2) return undefined;
  const version = (second >> 3) & 3;
  const rate = RATES[version]?.[(third >> 2) & 3];
  const bits = (version === 3 ? BITS.one : BITS.two)[third >> 4];
  if (!rate || !bits) return undefined;
  return { bytes: Math.floor((version === 3 ? 144_000 : 72_000) * bits / rate) + ((third >> 1) & 1), seconds: (version === 3 ? 1_152 : 576) / rate };
}
function mp3(bytes: Uint8Array) {
  let at = is(bytes, 0, 'ID3') ? 10 + ((bytes[6]! & 127) << 21 | (bytes[7]! & 127) << 14 | (bytes[8]! & 127) << 7 | bytes[9]! & 127) : 0;
  let seconds = 0;
  while (at < bytes.length) {
    const frame = frameOf(bytes, at);
    if (frame) seconds += frame.seconds;
    at += frame?.bytes ?? 1;
  }
  return seconds;
}

function wav(bytes: Uint8Array) {
  const view = viewOf(bytes);
  for (let at = 12, rate = 0; at + 8 <= bytes.length;) {
    const size = view.getUint32(at + 4, true);
    if (is(bytes, at, 'fmt ')) rate = view.getUint32(at + 16, true);
    // One that was still being written says 0 or more than there is.
    if (is(bytes, at, 'data')) return rate ? (size ? Math.min(size, bytes.length - at - 8) : bytes.length - at - 8) / rate : 0;
    at += 8 + size + (size & 1);
  }
  return 0;
}

function flac(bytes: Uint8Array) {
  const view = viewOf(bytes);
  const rate = view.getUint32(18) >>> 12;
  return rate ? ((bytes[21]! & 15) * 2 ** 32 + view.getUint32(22)) / rate : 0;
}

function ogg(bytes: Uint8Array) {
  const view = viewOf(bytes);
  const rate = is(bytes, 28, 'OpusHead') ? 48_000 : view.getUint32(40, true);
  for (let at = bytes.length - 14; rate && at >= 0; at -= 1) {
    if (bytes[at] === 0x4f && is(bytes, at, 'OggS')) { const end = Number(view.getBigInt64(at + 6, true)); if (end >= 0) return end / rate; }
  }
  return 0;
}

function mp4(bytes: Uint8Array) {
  const view = viewOf(bytes);
  for (let at = 0; at + 8 <= bytes.length;) {
    let [size, head] = [view.getUint32(at), 8];
    if (size === 1) [size, head] = [Number(view.getBigUint64(at + 8)), 16];
    if (is(bytes, at + 4, 'moov')) { at += head; continue; }
    if (is(bytes, at + 4, 'mvhd')) {
      const from = at + head;
      const long = bytes[from] === 1;
      const scale = view.getUint32(from + (long ? 20 : 12));
      return scale ? (long ? Number(view.getBigUint64(from + 24)) : view.getUint32(from + 16)) / scale : 0;
    }
    // Zero means to the end of the file.
    if (size < head) return 0;
    at += size;
  }
  return 0;
}

const INSIDE = new Set([0x18538067, 0x1549a966, 0x1f43b675]);
function webm(bytes: Uint8Array) {
  const view = viewOf(bytes);
  const number = (at: number, length: number) => { let value = 0; for (let n = 0; n < length; n += 1) value = value * 256 + bytes[at + n]!; return value; };
  let [scale, said, last] = [1_000_000, 0, 0];
  for (let at = 0; at < bytes.length;) {
    const wide = Math.clz32(bytes[at]!) - 23;
    if (wide > 4) break;
    const id = number(at, wide);
    at += wide;
    const length = Math.clz32(bytes[at] ?? 0) - 23;
    if (length > 8 || at + length > bytes.length) break;
    const size = number(at, length) - 2 ** (7 * length);
    at += length;
    // What a recorder wrote while it ran has no size, and its length is where its last part begins.
    if (INSIDE.has(id)) continue;
    if (at + size > bytes.length) break;
    if (id === 0x2ad7b1) scale = number(at, Math.min(size, 6));
    if (id === 0x4489) said = size === 4 ? view.getFloat32(at) : size === 8 ? view.getFloat64(at) : 0;
    if (id === 0xe7) last = Math.max(last, number(at, Math.min(size, 6)));
    at += size;
  }
  return Math.max(said, last) * scale / 1e9;
}

/** How long a sound or a video lasts, in whole seconds, by its own headers. 0 when they do not say. */
export function mediaSeconds(mime: string, bytes: Uint8Array): number {
  const read = { 'audio/wav': wav, 'audio/flac': flac, 'audio/ogg': ogg, 'audio/mpeg': mp3, 'audio/mp4': mp4, 'video/mp4': mp4, 'video/quicktime': mp4, 'video/webm': webm }[mime];
  try {
    const seconds = Math.ceil(read?.(bytes) ?? 0);
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0;
  } catch {
    // It ends before its length.
    return 0;
  }
}
