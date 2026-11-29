import { type FileLimits, SheetFileError } from './file-limits.ts';

const END = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export interface ArchiveEntry {
  readonly name: string;
  readonly method: 0 | 8;
  readonly crc: number;
  readonly size: number;
  readonly payload: Uint8Array<ArrayBuffer>;
}

export function archiveError(message: string): SheetFileError {
  return new SheetFileError('xlsx-archive', message);
}

export function readArchive(
  input: Uint8Array<ArrayBuffer>,
  limits: FileLimits
): ArchiveEntry[] {
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  // This profile accepts a single disk and no archive or entry comments.
  const end = input.length - 22;
  if (end < 0 || u32(end) !== END || u16(end + 20) !== 0) {
    throw archiveError('Missing terminal ZIP end record');
  }
  const count = u16(end + 10);
  const directory = u32(end + 16);
  if (
    u32(end + 4) !== 0 ||
    u16(end + 8) !== count ||
    count === 0 ||
    count > limits.maxZipEntries ||
    directory > end ||
    u32(end + 12) !== end - directory
  ) {
    throw archiveError('Unsupported ZIP directory');
  }

  const entries: ArchiveEntry[] = [];
  const names = new Set<string>();
  const ranges: { start: number; end: number }[] = [];
  let cursor = directory;
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > end || u32(cursor) !== CENTRAL) {
      throw archiveError('Invalid ZIP directory entry');
    }
    const flags = u16(cursor + 8);
    const method = u16(cursor + 10);
    const crc = u32(cursor + 16);
    const compressed = u32(cursor + 20);
    const size = u32(cursor + 24);
    const nameLength = u16(cursor + 28);
    const nameStart = cursor + 46;
    const extraStart = nameStart + nameLength;
    const next = extraStart + u16(cursor + 30);
    const local = u32(cursor + 42);
    if (
      next > end ||
      u16(cursor + 32) !== 0 ||
      u16(cursor + 34) !== 0 ||
      (flags & ~(method === 8 ? 0x0806 : 0x0800)) !== 0 ||
      (method !== 0 && method !== 8) ||
      (method === 0 && compressed !== size) ||
      local + 30 > directory ||
      u32(local) !== LOCAL
    ) {
      throw archiveError('Unsupported ZIP entry');
    }

    const localName = local + 30;
    const localExtra = localName + nameLength;
    const payloadStart = localExtra + u16(local + 28);
    const payloadEnd = payloadStart + compressed;
    if (
      payloadEnd > directory ||
      flags !== u16(local + 6) ||
      method !== u16(local + 8) ||
      crc !== u32(local + 14) ||
      compressed !== u32(local + 18) ||
      size !== u32(local + 22) ||
      nameLength !== u16(local + 26)
    ) {
      throw archiveError('ZIP local header disagrees with directory');
    }
    checkExtras(view, extraStart, next);
    checkExtras(view, localExtra, payloadStart);

    let name = '';
    for (let i = 0; i < nameLength; i += 1) {
      const byte = view.getUint8(nameStart + i);
      if (byte !== view.getUint8(localName + i) || byte > 127) {
        throw archiveError('Invalid ZIP entry name');
      }
      name += String.fromCharCode(byte);
    }
    const key = name.toLowerCase();
    if (
      !/^[a-zA-Z0-9_.[\]/-]{1,255}$/.test(name) ||
      name.split('/').some((part) => !part || part === '.' || part === '..') ||
      names.has(key)
    ) {
      throw archiveError('Unsafe or duplicate ZIP entry name');
    }
    names.add(key);
    entries.push({
      name,
      method,
      crc,
      size,
      payload: input.subarray(payloadStart, payloadEnd),
    });
    ranges.push({ start: local, end: payloadEnd });
    cursor = next;
  }

  let localEnd = 0;
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    if (range.start !== localEnd)
      throw archiveError('Noncontiguous ZIP entries');
    localEnd = range.end;
  }
  if (localEnd !== directory || cursor !== end) {
    throw archiveError('Unexpected bytes in ZIP layout');
  }
  return entries;
}

function checkExtras(view: DataView, start: number, end: number): void {
  for (let offset = start; offset < end;) {
    if (offset + 4 > end) throw archiveError('Truncated ZIP extra field');
    const id = view.getUint16(offset, true);
    const size = view.getUint16(offset + 2, true);
    // Timestamp and NTFS metadata have no bearing on entry identity or sizes.
    if (id !== 0x5455 && id !== 0x000a) {
      throw archiveError('Unsupported ZIP extra field');
    }
    offset += 4 + size;
    if (offset > end) throw archiveError('Truncated ZIP extra field');
  }
}
