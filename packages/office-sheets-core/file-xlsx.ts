import {
  type FileLimits,
  resolveFileLimits,
  SheetFileError,
} from './file-limits.ts';
import {
  normalizeSheetWorkbook,
  type SheetFileWorkbook,
} from './file-values.ts';

export {
  HARD_FILE_LIMITS,
  resolveFileLimits,
  SheetFileError,
} from './file-limits.ts';
export {
  normalizeSheetWorkbook,
  type SheetFileCell,
  type SheetFileSheet,
  type SheetFileValue,
  type SheetFileWorkbook,
} from './file-values.ts';

/**
 * SheetJS Community Edition 0.20.3, vendored at
 * `packages/ui/vendor/xlsx-0.20.3.tgz`. `package/package.json` says
 * `Apache-2.0`. `package/LICENSE` is the Apache License 2.0 with
 * `Copyright (C) 2012-present SheetJS LLC`. The README reserves rights the
 * Apache grant does not give. There is no NOTICE file. Keep `package/LICENSE`
 * with that tarball. This module does not copy or import SheetJS.
 */
export const SHEETJS_CE = Object.freeze({
  package: 'xlsx',
  version: '0.20.3',
  license: 'Apache-2.0',
  copyright: 'Copyright (C) 2012-present SheetJS LLC',
  vendor: 'packages/ui/vendor/xlsx-0.20.3.tgz',
});

/**
 * XLSX bytes are not imported. In vendored `xlsx.mjs`, `_inflateRawSync`
 * ignores the declared uncompressed size and inflates the local payload to
 * completion when Node zlib is present. `parse_zip` trusts the local header
 * over the central directory. The pure-JS `inflate` allocates the declared
 * size with no cap. No read option bounds expanded bytes, so a header
 * inspection cannot prove what `XLSX.read` will expand. A declared size can
 * also under-report zlib output.
 */
export const XLSX_IMPORT = Object.freeze({
  available: false as const,
  authorizesParse: false as const,
  reason:
    'SheetJS CE 0.20.3 Apache-2.0 zlib inflate ignores declared uncompressed size (usz). inspectXlsxDeclaredExpansion does not authorize XLSX.read.',
});

export interface XlsxDeclaredExpansion {
  readonly entries: number;
  readonly declaredUncompressedBytes: number;
  /** Always false. A passing inspection is not permission to parse the zip. */
  readonly authorizesParse: false;
}

export interface XlsxWriteModel {
  readonly sheets: SheetFileWorkbook['sheets'];
}

export interface XlsxByteWriter {
  write(model: XlsxWriteModel): Uint8Array;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const ZIP64_LOCATOR = 0x07064b50;
const ALLOWED_FLAGS = 0x0806;

/**
 * Sum declared uncompressed sizes from the central directory and the matching
 * local headers. Does not inflate. `authorizesParse` is false.
 */
export function inspectXlsxDeclaredExpansion(
  input: Uint8Array,
  override?: Partial<FileLimits>
): XlsxDeclaredExpansion {
  const limits = resolveFileLimits(override);
  if (!(input instanceof Uint8Array)) {
    throw archive('XLSX input must be bytes');
  }
  if (input.byteLength > limits.maxInputBytes) {
    throw new SheetFileError(
      'input-bytes',
      'XLSX input exceeds the byte limit'
    );
  }
  const eocd = findEocd(input);
  if (eocd >= 20 && readU32(input, eocd - 20) === ZIP64_LOCATOR) {
    throw archive('ZIP64 archives are not bounded');
  }
  const disk = readU16(input, eocd + 4);
  const centralDisk = readU16(input, eocd + 6);
  const diskEntries = readU16(input, eocd + 8);
  const entries = readU16(input, eocd + 10);
  const centralSize = readU32(input, eocd + 12);
  const centralOffset = readU32(input, eocd + 16);
  if (disk !== 0 || centralDisk !== 0 || entries !== diskEntries) {
    throw archive('spanned archives are not bounded');
  }
  if (entries === 0xffff || diskEntries === 0xffff) {
    throw archive('ZIP64 entry counts are not bounded');
  }
  if (centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw archive('ZIP64 offsets are not bounded');
  }
  if (entries > limits.maxZipEntries) throw archive('ZIP entry limit');
  if (centralOffset > eocd || centralSize !== eocd - centralOffset) {
    throw archive('central directory does not end at the end record');
  }
  let cursor = centralOffset;
  let declared = 0;
  for (let index = 0; index < entries; index += 1) {
    const entry = readCentral(input, cursor, eocd);
    readLocal(input, entry);
    if (entry.method === 0 && entry.usz !== entry.csz) {
      throw archive('stored entry sizes disagree');
    }
    declared = addSize(declared, entry.usz);
    if (declared > limits.maxExpandedBytes) {
      throw archive('declared uncompressed size exceeds the limit');
    }
    cursor = entry.next;
  }
  if (cursor !== eocd) throw archive('central directory has trailing bytes');
  return {
    entries,
    declaredUncompressedBytes: declared,
    authorizesParse: false,
  };
}

/** Copy a workbook into the typed model an injected writer must preserve. */
export function toXlsxWriteModel(
  workbook: SheetFileWorkbook,
  override?: Partial<FileLimits>
): XlsxWriteModel {
  return normalizeSheetWorkbook(workbook, override);
}

/**
 * Write XLSX through an injected writer. The writer receives typed formula
 * values and must not treat a string that starts with `=` as a formula.
 * This does not read an archive.
 */
export function writeXlsx(
  workbook: SheetFileWorkbook,
  writer: XlsxByteWriter,
  override?: Partial<FileLimits>
): Uint8Array {
  const limits = resolveFileLimits(override);
  const model = toXlsxWriteModel(workbook, limits);
  const bytes = writer.write(model);
  if (!(bytes instanceof Uint8Array)) {
    throw new SheetFileError('value', 'XLSX writer must return bytes');
  }
  if (bytes.byteLength > limits.maxOutputBytes) {
    throw new SheetFileError(
      'output-bytes',
      'XLSX output exceeds the byte limit'
    );
  }
  return bytes;
}

interface CentralEntry {
  readonly flags: number;
  readonly method: number;
  readonly csz: number;
  readonly usz: number;
  readonly name: Uint8Array;
  readonly local: number;
  readonly next: number;
}

function readCentral(
  bytes: Uint8Array,
  cursor: number,
  eocd: number
): CentralEntry {
  if (readU32(bytes, cursor) !== CENTRAL) {
    throw archive('bad central directory signature');
  }
  const flags = readU16(bytes, cursor + 8);
  const method = readU16(bytes, cursor + 10);
  const csz = readU32(bytes, cursor + 20);
  const usz = readU32(bytes, cursor + 24);
  const nameLength = readU16(bytes, cursor + 28);
  const extraLength = readU16(bytes, cursor + 30);
  const commentLength = readU16(bytes, cursor + 32);
  const diskStart = readU16(bytes, cursor + 34);
  const local = readU32(bytes, cursor + 42);
  if (diskStart !== 0) throw archive('spanned archives are not bounded');
  const nameStart = cursor + 46;
  const extraStart = nameStart + nameLength;
  const commentStart = extraStart + extraLength;
  const next = commentStart + commentLength;
  if (
    nameStart > eocd ||
    extraStart > eocd ||
    commentStart > eocd ||
    next > eocd
  ) {
    throw archive('central directory entry is truncated');
  }
  assertFlags(flags);
  assertMethod(method);
  assertSizes(csz, usz);
  assertNoZip64(bytes.subarray(extraStart, commentStart));
  const name = bytes.subarray(nameStart, extraStart);
  assertName(name);
  return { flags, method, csz, usz, name, local, next };
}

function readLocal(bytes: Uint8Array, entry: CentralEntry): void {
  const offset = entry.local;
  if (readU32(bytes, offset) !== LOCAL) throw archive('bad local header');
  const flags = readU16(bytes, offset + 6);
  const method = readU16(bytes, offset + 8);
  const csz = readU32(bytes, offset + 18);
  const usz = readU32(bytes, offset + 22);
  const nameLength = readU16(bytes, offset + 26);
  const extraLength = readU16(bytes, offset + 28);
  const nameStart = offset + 30;
  const extraStart = nameStart + nameLength;
  const dataStart = extraStart + extraLength;
  if (
    nameStart > bytes.length ||
    extraStart > bytes.length ||
    dataStart > bytes.length ||
    csz > bytes.length - dataStart
  ) {
    throw archive('local payload is truncated');
  }
  assertFlags(flags);
  assertMethod(method);
  assertSizes(csz, usz);
  assertNoZip64(bytes.subarray(extraStart, dataStart));
  const name = bytes.subarray(nameStart, extraStart);
  const same =
    flags === entry.flags &&
    method === entry.method &&
    csz === entry.csz &&
    usz === entry.usz &&
    sameBytes(name, entry.name);
  if (!same) throw archive('local header disagrees with the central directory');
}

function findEocd(bytes: Uint8Array): number {
  const min = Math.max(0, bytes.length - (65_535 + 22));
  for (let offset = bytes.length - 22; offset >= min; offset -= 1) {
    if (readU32(bytes, offset) !== EOCD) continue;
    const comment = readU16(bytes, offset + 20);
    if (offset + 22 + comment === bytes.length) return offset;
  }
  throw archive('ZIP end record was not found');
}

function assertFlags(flags: number): void {
  if ((flags & ~ALLOWED_FLAGS) !== 0) {
    throw archive('ZIP flags are not bounded');
  }
}

function assertMethod(method: number): void {
  if (method !== 0 && method !== 8) {
    throw archive(`ZIP compression method ${method} is not bounded`);
  }
}

function assertSizes(csz: number, usz: number): void {
  if (csz === 0xffffffff || usz === 0xffffffff) {
    throw archive('ZIP64 sizes are not bounded');
  }
}

function assertNoZip64(extra: Uint8Array): void {
  let offset = 0;
  while (offset + 4 <= extra.length) {
    const id = readU16(extra, offset);
    const size = readU16(extra, offset + 2);
    if (size > extra.length - (offset + 4)) {
      throw archive('truncated ZIP extra field');
    }
    if (id === 0x0001) throw archive('ZIP64 extras are not bounded');
    offset += 4 + size;
  }
  if (offset !== extra.length) throw archive('truncated ZIP extra field');
}

function assertName(name: Uint8Array): void {
  if (name.length === 0 || name[0] === 0x2f || name[0] === 0x5c) {
    throw archive('ZIP entry name is not portable');
  }
  let segmentStart = 0;
  for (let index = 0; index <= name.length; index += 1) {
    const atEnd = index === name.length;
    const byte = atEnd ? 0x2f : name[index];
    if (byte === undefined) throw archive('ZIP entry name is not portable');
    if (
      !atEnd &&
      (byte === 0 || byte < 0x20 || byte === 0x7f || byte === 0x3a)
    ) {
      throw archive('ZIP entry name is not portable');
    }
    if (byte === 0x5c) throw archive('ZIP entry name is not portable');
    if (byte === 0x2f) {
      const length = index - segmentStart;
      const dots =
        length === 2 &&
        name[segmentStart] === 0x2e &&
        name[segmentStart + 1] === 0x2e;
      if (length === 0 || dots) throw archive('ZIP entry name is not portable');
      segmentStart = index + 1;
    }
  }
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function addSize(left: number, right: number): number {
  if (
    !Number.isSafeInteger(right) ||
    right < 0 ||
    left > Number.MAX_SAFE_INTEGER - right
  ) {
    throw archive('declared uncompressed size overflows');
  }
  return left + right;
}

function readU16(bytes: Uint8Array, offset: number): number {
  const low = bytes[offset];
  const high = bytes[offset + 1];
  if (offset < 0 || low === undefined || high === undefined) {
    throw archive('truncated ZIP header');
  }
  return low | (high << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  const b0 = bytes[offset];
  const b1 = bytes[offset + 1];
  const b2 = bytes[offset + 2];
  const b3 = bytes[offset + 3];
  if (
    offset < 0 ||
    b0 === undefined ||
    b1 === undefined ||
    b2 === undefined ||
    b3 === undefined
  ) {
    throw archive('truncated ZIP header');
  }
  return (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
}

function archive(message: string): SheetFileError {
  return new SheetFileError('xlsx-archive', message);
}
