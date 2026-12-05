import { Gunzip, Inflate } from 'fflate';
import { IngestLimitError, type IngestLimits } from '../types';

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  declaredSize: number;
  offset: number;
  encrypted: boolean;
  directory: boolean;
}

type ZipLimits = Pick<
  IngestLimits,
  'maxArchiveEntries' | 'maxEntryBytes' | 'maxExpansionRatio'
>;

// Small input chunks bound transient output: deflate expands at most ~1032:1 per chunk.
const chunkSize = 16 * 1024;

function u16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] as number) | ((bytes[offset + 1] as number) << 8);
}

function u32(bytes: Uint8Array, offset: number): number {
  return (u16(bytes, offset) | (u16(bytes, offset + 2) << 16)) >>> 0;
}

function decodeName(bytes: Uint8Array, utf8Flag: boolean): string {
  if (utf8Flag) return new TextDecoder('utf-8').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return String.fromCharCode(...bytes);
  }
}

/** Reads the central directory. Never trusts declared sizes for allocation. */
export function listZip(bytes: Uint8Array, limits: ZipLimits): ZipEntry[] {
  const floor = Math.max(0, bytes.length - 65_557);
  let end = -1;
  for (let offset = bytes.length - 22; offset >= floor; offset--) {
    if (u32(bytes, offset) === 0x06054b50) {
      end = offset;
      break;
    }
  }
  if (end < 0) throw new TypeError('Zip end of central directory not found');
  const count = u16(bytes, end + 10);
  const directoryOffset = u32(bytes, end + 16);
  if (count === 0xffff || directoryOffset === 0xffffffff)
    throw new IngestLimitError('zip64', 'Zip64 archives are not supported');
  if (count > limits.maxArchiveEntries)
    throw new IngestLimitError('maxArchiveEntries');
  const entries: ZipEntry[] = [];
  let offset = directoryOffset;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > bytes.length || u32(bytes, offset) !== 0x02014b50)
      throw new TypeError('Corrupt zip central directory');
    const flags = u16(bytes, offset + 8);
    const method = u16(bytes, offset + 10);
    const compressedSize = u32(bytes, offset + 20);
    const declaredSize = u32(bytes, offset + 24);
    const nameLength = u16(bytes, offset + 28);
    const extraLength = u16(bytes, offset + 30);
    const commentLength = u16(bytes, offset + 32);
    const localOffset = u32(bytes, offset + 42);
    if (
      compressedSize === 0xffffffff ||
      declaredSize === 0xffffffff ||
      localOffset === 0xffffffff
    ) {
      throw new IngestLimitError('zip64', 'Zip64 archives are not supported');
    }
    const name = decodeName(
      bytes.subarray(offset + 46, offset + 46 + nameLength),
      (flags & 0x800) !== 0
    );
    entries.push({
      name,
      method,
      compressedSize,
      declaredSize,
      offset: localOffset,
      encrypted: (flags & 1) !== 0,
      directory: name.endsWith('/'),
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function collect(
  stream: Inflate | Gunzip,
  input: Uint8Array,
  maxBytes: number,
  ratioLimit: number
): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  let overflow = false;
  stream.ondata = (data) => {
    total += data.length;
    if (
      total > maxBytes ||
      total > Math.max(1, input.length) * ratioLimit + 1024 * 1024
    ) {
      overflow = true;
      return;
    }
    chunks.push(data.slice());
  };
  for (
    let offset = 0;
    offset < input.length && !overflow;
    offset += chunkSize
  ) {
    const end = Math.min(input.length, offset + chunkSize);
    stream.push(input.subarray(offset, end), end === input.length);
  }
  if (overflow)
    throw new IngestLimitError(
      'maxEntryBytes',
      'Decompressed size exceeds the ingest cap'
    );
  const out = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) {
    out.set(chunk, position);
    position += chunk.length;
  }
  return out;
}

/** Extracts one entry, stopping as soon as output exceeds the entry or expansion cap. */
export function readZipEntry(
  bytes: Uint8Array,
  entry: ZipEntry,
  limits: ZipLimits
): Uint8Array {
  if (entry.encrypted)
    throw new IngestLimitError(
      'encrypted',
      'Encrypted zip entries are not readable'
    );
  const local = entry.offset;
  if (local + 30 > bytes.length || u32(bytes, local) !== 0x04034b50)
    throw new TypeError('Corrupt zip local header');
  const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
  const data = bytes.subarray(
    start,
    Math.min(bytes.length, start + entry.compressedSize)
  );
  if (entry.method === 0) {
    if (data.length > limits.maxEntryBytes)
      throw new IngestLimitError('maxEntryBytes');
    return data.slice();
  }
  if (entry.method !== 8)
    throw new TypeError(`Unsupported zip compression method ${entry.method}`);
  return collect(
    new Inflate(),
    data,
    limits.maxEntryBytes,
    limits.maxExpansionRatio
  );
}

export function gunzipBounded(
  bytes: Uint8Array,
  limits: ZipLimits
): Uint8Array {
  return collect(
    new Gunzip(),
    bytes,
    limits.maxEntryBytes,
    limits.maxExpansionRatio
  );
}

/**
 * Normalizes an archive member name. Absolute paths, drive letters and `..`
 * segments are unsafe; the member is kept under a neutral name and flagged.
 */
export function safeMemberName(raw: string): { name: string; unsafe: boolean } {
  const slashed = raw.replace(/\\/g, '/');
  const parts = slashed
    .split('/')
    .filter((part) => part !== '' && part !== '.');
  const unsafe =
    slashed.startsWith('/') ||
    /^[a-zA-Z]:/.test(slashed) ||
    parts.some((part) => part === '..') ||
    /[\u0000-\u001f]/.test(slashed);
  if (unsafe) {
    const base = (
      parts.filter((part) => part !== '..').at(-1) ?? 'member'
    ).replace(/[\u0000-\u001f:]/g, '_');
    return { name: `_unsafe/${base}`, unsafe: true };
  }
  return { name: parts.join('/'), unsafe: false };
}
