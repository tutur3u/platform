import { IngestLimitError } from '../types';

/** Compound File Binary (OLE2) reader for .msg, .doc, .xls and .ppt. Read-only, bounded, loop-safe. */
export interface CfbEntry {
  /** Slash-joined storage path, e.g. `__attach_version1.0_#00000000/__substg1.0_37010102`. */
  path: string;
  name: string;
  type: 'storage' | 'stream';
  size: number;
  start: number;
}

export const cfbSignature = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const endOfChain = 0xfffffffe;
const noStream = 0xffffffff;

export class CfbFile {
  readonly entries: CfbEntry[] = [];
  private readonly sectorSize: number;
  private readonly fat: number[] = [];
  private miniFat: number[] = [];
  private miniStream: Uint8Array = new Uint8Array();
  private readonly miniCutoff: number;
  private readonly view: DataView;

  constructor(
    private readonly bytes: Uint8Array,
    private readonly maxStreamBytes: number
  ) {
    if (
      bytes.length < 512 ||
      !cfbSignature.every((value, index) => bytes[index] === value)
    ) {
      throw new TypeError('Not a compound file');
    }
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const shift = this.u16(0x1e);
    if (shift !== 9 && shift !== 12)
      throw new TypeError('Unsupported compound file sector size');
    this.sectorSize = 1 << shift;
    this.miniCutoff = this.u32(0x38);
    this.loadFat();
    const directory = this.chain(this.u32(0x30), Number.MAX_SAFE_INTEGER);
    this.loadDirectory(directory);
    const root = this.rawEntries[0];
    if (!root) throw new TypeError('Compound file has no root entry');
    this.miniStream = this.chain(root.start, root.size);
    this.miniFat = this.words(
      this.chain(this.u32(0x3c), Number.MAX_SAFE_INTEGER)
    );
    this.walk(root.child, '');
  }

  private rawEntries: {
    name: string;
    type: number;
    left: number;
    right: number;
    child: number;
    start: number;
    size: number;
  }[] = [];

  private u16(offset: number): number {
    return this.view.getUint16(offset, true);
  }

  private u32(offset: number): number {
    return this.view.getUint32(offset, true);
  }

  private sector(index: number): Uint8Array {
    const start = (index + 1) * this.sectorSize;
    if (
      start + this.sectorSize > this.bytes.length + this.sectorSize - 1 ||
      start >= this.bytes.length
    ) {
      throw new TypeError('Compound file sector out of range');
    }
    return this.bytes.subarray(
      start,
      Math.min(this.bytes.length, start + this.sectorSize)
    );
  }

  private words(bytes: Uint8Array): number[] {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out: number[] = [];
    for (let offset = 0; offset + 4 <= bytes.length; offset += 4)
      out.push(view.getUint32(offset, true));
    return out;
  }

  private loadFat(): void {
    const fatSectors: number[] = [];
    for (let index = 0; index < 109; index++) {
      const value = this.u32(0x4c + index * 4);
      if (value < endOfChain) fatSectors.push(value);
    }
    let difat = this.u32(0x44);
    const seen = new Set<number>();
    while (difat < endOfChain) {
      if (seen.has(difat)) throw new TypeError('Compound file DIFAT loop');
      seen.add(difat);
      const words = this.words(this.sector(difat));
      for (const value of words.slice(0, -1))
        if (value < endOfChain) fatSectors.push(value);
      difat = words.at(-1) ?? endOfChain;
    }
    for (const index of fatSectors)
      this.fat.push(...this.words(this.sector(index)));
  }

  private chain(start: number, size: number): Uint8Array {
    const parts: Uint8Array[] = [];
    let total = 0;
    const seen = new Set<number>();
    for (
      let sector = start;
      sector < endOfChain && total < size;
      sector = this.fat[sector] ?? endOfChain
    ) {
      if (seen.has(sector)) throw new TypeError('Compound file chain loop');
      seen.add(sector);
      const data = this.sector(sector);
      parts.push(data);
      total += data.length;
      if (total > this.maxStreamBytes + this.sectorSize)
        throw new IngestLimitError('maxEntryBytes');
    }
    return concat(parts, Math.min(total, size));
  }

  private miniChain(start: number, size: number): Uint8Array {
    const parts: Uint8Array[] = [];
    let total = 0;
    const seen = new Set<number>();
    for (
      let sector = start;
      sector < endOfChain && total < size;
      sector = this.miniFat[sector] ?? endOfChain
    ) {
      if (seen.has(sector))
        throw new TypeError('Compound file mini chain loop');
      seen.add(sector);
      const offset = sector * 64;
      if (offset >= this.miniStream.length)
        throw new TypeError('Compound file mini sector out of range');
      parts.push(this.miniStream.subarray(offset, offset + 64));
      total += 64;
    }
    return concat(parts, Math.min(total, size));
  }

  private loadDirectory(directory: Uint8Array): void {
    const view = new DataView(
      directory.buffer,
      directory.byteOffset,
      directory.byteLength
    );
    for (let offset = 0; offset + 128 <= directory.length; offset += 128) {
      const nameLength = Math.min(64, view.getUint16(offset + 64, true));
      let name = '';
      for (let index = 0; index + 2 < nameLength; index += 2)
        name += String.fromCharCode(view.getUint16(offset + index, true));
      this.rawEntries.push({
        name,
        type: directory[offset + 66] as number,
        left: view.getUint32(offset + 68, true),
        right: view.getUint32(offset + 72, true),
        child: view.getUint32(offset + 76, true),
        start: view.getUint32(offset + 116, true),
        size: view.getUint32(offset + 120, true),
      });
    }
  }

  private walk(root: number, prefix: string): void {
    const stack = [root];
    const seen = new Set<number>();
    while (stack.length > 0) {
      const index = stack.pop() as number;
      if (index === noStream || seen.has(index)) continue;
      seen.add(index);
      const entry = this.rawEntries[index];
      if (!entry) continue;
      stack.push(entry.left, entry.right);
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.type === 2)
        this.entries.push({
          path,
          name: entry.name,
          type: 'stream',
          size: entry.size,
          start: entry.start,
        });
      if (entry.type === 1) {
        this.entries.push({
          path,
          name: entry.name,
          type: 'storage',
          size: 0,
          start: 0,
        });
        this.walk(entry.child, path);
      }
      if (this.entries.length > 10_000)
        throw new IngestLimitError('maxArchiveEntries');
    }
  }

  has(path: string): boolean {
    return this.entries.some((entry) => entry.path === path);
  }

  read(path: string): Uint8Array | null {
    const entry = this.entries.find(
      (candidate) => candidate.path === path && candidate.type === 'stream'
    );
    if (!entry) return null;
    if (entry.size > this.maxStreamBytes)
      throw new IngestLimitError('maxEntryBytes');
    return entry.size < this.miniCutoff
      ? this.miniChain(entry.start, entry.size)
      : this.chain(entry.start, entry.size);
  }
}

function concat(parts: readonly Uint8Array[], length: number): Uint8Array {
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    if (offset >= length) break;
    const take = part.subarray(0, length - offset);
    out.set(take, offset);
    offset += take.length;
  }
  return out;
}

/** Last-resort text for a damaged or unsupported binary: UTF-16LE and ASCII runs of five or more characters. */
export function printableRuns(bytes: Uint8Array, maxUnits: number): string[] {
  const runs: string[] = [];
  let ascii = '';
  for (
    let index = 0;
    index < bytes.length && runs.join('').length < maxUnits;
    index++
  ) {
    const byte = bytes[index] as number;
    if (byte >= 0x20 && byte < 0x7f) ascii += String.fromCharCode(byte);
    else {
      if (ascii.length >= 5) runs.push(ascii);
      ascii = '';
    }
  }
  if (ascii.length >= 5) runs.push(ascii);
  let wide = '';
  for (
    let index = 0;
    index + 1 < bytes.length && runs.join('').length < maxUnits;
    index += 2
  ) {
    const code = (bytes[index] as number) | ((bytes[index + 1] as number) << 8);
    if ((code >= 0x20 && code < 0x7f) || (code >= 0xc0 && code < 0x2000))
      wide += String.fromCharCode(code);
    else {
      if (wide.length >= 5) runs.push(wide);
      wide = '';
    }
  }
  if (wide.length >= 5) runs.push(wide);
  return runs;
}
