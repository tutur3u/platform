import { expect, it, vi } from 'vitest';
import { importXlsx, type XlsxEntryParser } from './file-xlsx-import.js';

const encoder = new TextEncoder();
const sheetName = 'xl/worksheets/sheet1.xml';
const workbookType =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
const contentTypes = (type: string) =>
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}"/></Types>`;

it('passes expanded worksheet XML to the parser and preserves typed values', async () => {
  const xml =
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>=1+1</t></is></c><c r="B1"><f>1+1</f><v>2</v></c></row></sheetData></worksheet>';
  const archive = await zip([
    { name: sheetName, xml, deflate: true },
    ...rootParts(),
  ]);
  const parse: XlsxEntryParser['parse'] = (parts) => {
    const worksheet = parts.get(sheetName);
    const text = worksheet?.match(/<t>([^<]+)<\/t>/)?.[1];
    const formula = worksheet?.match(/<f>([^<]+)<\/f>/)?.[1];
    if (!text || !formula) throw new Error('Missing fixture cells');
    return {
      sheets: [
        {
          name: 'Sheet1',
          cells: [
            { row: 0, column: 0, value: { kind: 'string', text } },
            {
              row: 0,
              column: 1,
              value: { kind: 'formula', formula: `=${formula}` },
            },
          ],
        },
      ],
    };
  };
  const workbook = await importXlsx(archive, { parse });
  expect(workbook.sheets[0]?.cells.map((cell) => cell.value)).toEqual([
    { kind: 'string', text: '=1+1' },
    { kind: 'formula', formula: '=1+1' },
  ]);
});

it('rejects highly compressible entries at a small ratio limit', async () => {
  const xml = `<worksheet>${' '.repeat(512)}</worksheet>`;
  const archive = await zip([{ name: sheetName, xml, deflate: true }]);
  const parse = vi.fn();
  await expect(
    importXlsx(archive, { parse }, { maxCompressionRatio: 2 })
  ).rejects.toThrow('Declared ZIP expansion');
  expect(parse).not.toHaveBeenCalled();
});

it('rejects actual expansion when both headers under-report the entry size', async () => {
  const xml = `<worksheet>${' '.repeat(512)}</worksheet>`;
  const archive = await zip([{ name: sheetName, xml, deflate: true, size: 8 }]);
  const parse = vi.fn();
  await expect(
    importXlsx(
      archive,
      { parse },
      {
        maxEntryBytes: 16,
        limits: { maxExpandedBytes: 16 },
      }
    )
  ).rejects.toThrow('Actual ZIP expansion');
  expect(parse).not.toHaveBeenCalled();
});

it('shares the expanded-byte budget across entries', async () => {
  const archive = await zip([
    { name: sheetName, xml: '<worksheet/>' },
    { name: 'xl/workbook.xml', xml: '<workbook/>' },
  ]);
  await expect(
    importXlsx(
      archive,
      { parse: vi.fn() },
      {
        maxEntryBytes: 16,
        limits: { maxExpandedBytes: 16 },
      }
    )
  ).rejects.toThrow('Declared ZIP expansion');
});

it('rejects macro-enabled manifests on an otherwise allowed archive layout', async () => {
  const archive = await zip([
    {
      name: '[Content_Types].xml',
      xml: contentTypes('application/vnd.ms-excel.sheet.macroEnabled.main+xml'),
    },
  ]);
  const parse = vi.fn();
  await expect(importXlsx(archive, { parse })).rejects.toThrow('Unsupported');
  expect(parse).not.toHaveBeenCalled();
});

it('rejects an already-aborted import before parsing', async () => {
  const parse = vi.fn();
  await expect(
    importXlsx(
      new Uint8Array(),
      { parse },
      {
        signal: AbortSignal.abort(new Error('Import cancelled')),
      }
    )
  ).rejects.toThrow('Import cancelled');
  expect(parse).not.toHaveBeenCalled();
});

function rootParts(): FixtureEntry[] {
  const packageRels =
    'http://schemas.openxmlformats.org/package/2006/relationships';
  const officeRels =
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  return [
    { name: '[Content_Types].xml', xml: contentTypes(workbookType) },
    {
      name: '_rels/.rels',
      xml: `<Relationships xmlns="${packageRels}"><Relationship Id="rId1" Type="${officeRels}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      xml: `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${officeRels}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      xml: `<Relationships xmlns="${packageRels}"><Relationship Id="rId1" Type="${officeRels}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    },
  ];
}

interface FixtureEntry {
  name: string;
  xml: string;
  deflate?: boolean;
  size?: number;
}

async function zip(entries: FixtureEntry[]): Promise<Uint8Array> {
  const local: number[] = [];
  const central: number[] = [];
  for (const { name, xml, deflate, size } of entries) {
    const bytes = encoder.encode(xml);
    const filename = encoder.encode(name);
    const body = deflate
      ? new Uint8Array(
          await new Response(
            new Blob([bytes])
              .stream()
              .pipeThrough(new CompressionStream('deflate-raw'))
          ).arrayBuffer()
        )
      : bytes;
    const fields = [
      ...u16(20),
      ...u16(0),
      ...u16(deflate ? 8 : 0),
      ...u32(0),
      ...u32(checksum(bytes)),
      ...u32(body.length),
      ...u32(size ?? bytes.length),
      ...u16(filename.length),
      ...u16(0),
    ];
    central.push(
      ...u32(0x02014b50),
      ...u16(20),
      ...fields,
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(local.length),
      ...filename
    );
    local.push(...u32(0x04034b50), ...fields, ...filename, ...body);
  }
  return Uint8Array.from([
    ...local,
    ...central,
    ...u32(0x06054b50),
    ...u32(0),
    ...u16(entries.length),
    ...u16(entries.length),
    ...u32(central.length),
    ...u32(local.length),
    ...u16(0),
  ]);
}

function u16(value: number): number[] {
  return [value & 255, (value >>> 8) & 255];
}

function u32(value: number): number[] {
  return [...u16(value), ...u16(value >>> 16)];
}

function checksum(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return ~crc >>> 0;
}
