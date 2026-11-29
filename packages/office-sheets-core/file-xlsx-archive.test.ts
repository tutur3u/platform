import { describe, expect, it } from 'vitest';
import { SheetFileError } from './file-limits.js';
import { HARD_FILE_LIMITS, inspectXlsxDeclaredExpansion } from './file-xlsx.js';

function capture(run: () => unknown): SheetFileError {
  try {
    run();
  } catch (error) {
    if (error instanceof SheetFileError) return error;
    throw error;
  }
  throw new Error('expected SheetFileError');
}

function u16(value: number): number[] {
  return [value & 0xff, (value >> 8) & 0xff];
}

function u32(value: number): number[] {
  return [
    value & 0xff,
    (value >> 8) & 0xff,
    (value >> 16) & 0xff,
    (value >> 24) & 0xff,
  ];
}

interface RawZipEntry {
  readonly name: string;
  readonly data: readonly number[];
  readonly method?: number;
  readonly usz?: number;
  readonly flags?: number;
  readonly localFlags?: number;
  readonly localMethod?: number;
  readonly localCsz?: number;
  readonly localName?: string;
  readonly diskStart?: number;
  readonly extra?: readonly number[];
}

interface RawZipOptions {
  readonly disk?: number;
  readonly centralDisk?: number;
  readonly diskEntries?: number;
  readonly totalEntries?: number;
  readonly centralSizeOverride?: number;
  readonly centralOffsetOverride?: number;
  readonly zip64Locator?: boolean;
  readonly trailingCentralBytes?: readonly number[];
}

function buildCustomZip(
  entries: readonly RawZipEntry[],
  options: RawZipOptions = {}
): Uint8Array {
  const locals: number[] = [];
  const central: number[] = [];
  const encoder = new TextEncoder();
  let offset = 0;

  for (const entry of entries) {
    const name = [...encoder.encode(entry.name)];
    const localName = [...encoder.encode(entry.localName ?? entry.name)];
    const method = entry.method ?? 0;
    const localMethod = entry.localMethod ?? method;
    const data = [...entry.data];
    const csz = data.length;
    const localCsz = entry.localCsz ?? csz;
    const usz = entry.usz ?? csz;
    const flags = entry.flags ?? 0;
    const localFlags = entry.localFlags ?? flags;
    const extra = [...(entry.extra ?? [])];

    locals.push(
      ...u32(0x04034b50),
      ...u16(20),
      ...u16(localFlags),
      ...u16(localMethod),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(localCsz),
      ...u32(usz),
      ...u16(localName.length),
      ...u16(extra.length),
      ...localName,
      ...extra,
      ...data
    );
    central.push(
      ...u32(0x02014b50),
      ...u16(20),
      ...u16(20),
      ...u16(flags),
      ...u16(method),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(csz),
      ...u32(usz),
      ...u16(name.length),
      ...u16(extra.length),
      ...u16(0),
      ...u16(entry.diskStart ?? 0),
      ...u16(0),
      ...u32(0),
      ...u32(offset),
      ...name,
      ...extra
    );
    offset = locals.length;
  }

  const centralBytes = [...central, ...(options.trailingCentralBytes ?? [])];
  const centralOffset = options.centralOffsetOverride ?? locals.length;
  const centralSize = options.centralSizeOverride ?? centralBytes.length;
  const locator = options.zip64Locator
    ? [...u32(0x07064b50), ...new Array<number>(16).fill(0)]
    : [];

  return Uint8Array.from([
    ...locals,
    ...centralBytes,
    ...locator,
    ...u32(0x06054b50),
    ...u16(options.disk ?? 0),
    ...u16(options.centralDisk ?? 0),
    ...u16(options.diskEntries ?? entries.length),
    ...u16(options.totalEntries ?? entries.length),
    ...u32(centralSize),
    ...u32(centralOffset),
    ...u16(0),
  ]);
}

describe('XLSX zip-bomb and archive structural boundaries', () => {
  it('enforces exact declared expansion boundaries including the 32 MiB hard ceiling', () => {
    const exact = buildCustomZip([
      { name: 'xl/worksheets/sheet1.xml', data: [0], method: 8, usz: 256 },
    ]);
    expect(
      inspectXlsxDeclaredExpansion(exact, { maxExpandedBytes: 256 })
    ).toEqual({
      entries: 1,
      declaredUncompressedBytes: 256,
      authorizesParse: false,
    });

    const overByOne = buildCustomZip([
      { name: 'xl/worksheets/sheet1.xml', data: [0], method: 8, usz: 257 },
    ]);
    const overError = capture(() =>
      inspectXlsxDeclaredExpansion(overByOne, { maxExpandedBytes: 256 })
    );
    expect(overError.code).toBe('xlsx-archive');
    expect(overError.message).toMatch(/declared uncompressed size exceeds/);

    const defaultBomb = buildCustomZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        data: [0],
        method: 8,
        usz: HARD_FILE_LIMITS.maxExpandedBytes + 1,
      },
    ]);
    expect(capture(() => inspectXlsxDeclaredExpansion(defaultBomb)).code).toBe(
      'xlsx-archive'
    );
  });

  it('rejects non-byte input, ZIP64 markers, spanned disks, and malformed central directories', () => {
    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion('not-bytes' as unknown as Uint8Array)
      ).code
    ).toBe('xlsx-archive');

    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(
          buildCustomZip([{ name: 'xl/a.xml', data: [1] }], {
            zip64Locator: true,
          })
        )
      ).message
    ).toMatch(/ZIP64/);

    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(
          buildCustomZip([{ name: 'xl/a.xml', data: [1] }], { disk: 1 })
        )
      ).message
    ).toMatch(/spanned/);

    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(
          buildCustomZip([{ name: 'xl/a.xml', data: [1], diskStart: 1 }])
        )
      ).message
    ).toMatch(/spanned/);

    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(
          buildCustomZip([], { diskEntries: 0xffff, totalEntries: 0xffff })
        )
      ).message
    ).toMatch(/ZIP64 entry counts/);

    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(
          buildCustomZip([], { centralOffsetOverride: 0xffffffff })
        )
      ).message
    ).toMatch(/ZIP64 offsets/);

    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(
          buildCustomZip([{ name: 'xl/a.xml', data: [1] }], {
            trailingCentralBytes: [0, 0],
          })
        )
      ).message
    ).toMatch(/trailing bytes/);

    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(
          buildCustomZip([{ name: 'xl/a.xml', data: [1] }], {
            centralSizeOverride: 1,
          })
        )
      ).message
    ).toMatch(/central directory does not end/);
  });

  it('rejects local-vs-central disagreements and non-portable entry paths', () => {
    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(
          buildCustomZip([
            { name: 'xl/a.xml', localName: 'xl/b.xml', data: [1] },
          ])
        )
      ).message
    ).toMatch(/local header disagrees/);

    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(
          buildCustomZip([
            {
              name: 'xl/a.xml',
              data: [1],
              method: 8,
              localMethod: 0,
              usz: 1,
            },
          ])
        )
      ).message
    ).toMatch(/local header disagrees/);

    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(
          buildCustomZip([
            { name: 'xl/a.xml', data: [1], flags: 0, localFlags: 2 },
          ])
        )
      ).message
    ).toMatch(/local header disagrees/);

    expect(
      capture(() =>
        inspectXlsxDeclaredExpansion(
          buildCustomZip([{ name: 'xl/a.xml', data: [1], extra: [2, 0, 5, 0] }])
        )
      ).message
    ).toMatch(/truncated ZIP extra/);

    for (const unsafePath of [
      '',
      '/xl/a.xml',
      'xl\\a.xml',
      'C:xl/a.xml',
      'xl//a.xml',
      'xl/../secret.xml',
      'xl/\x07a.xml',
      'xl/a\0.xml',
    ]) {
      const error = capture(() =>
        inspectXlsxDeclaredExpansion(
          buildCustomZip([{ name: unsafePath, data: [1] }])
        )
      );
      expect(error.code).toBe('xlsx-archive');
      expect(error.message).toMatch(/not portable/);
    }
  });
});
