import { DOMParser } from '@xmldom/xmldom';
import { createOoxmlEntryParser } from './file-ooxml.js';
import { CORE, MAIN, OFFICE, RELS, TYPES } from './file-ooxml-xml.js';
import type { SheetFileWorkbook } from './file-values.js';
import { formatAddress } from './grid.js';

const encoder = new TextEncoder();
const sheetMime =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.';
const relMime = 'application/vnd.openxmlformats-package.relationships+xml';
const coreMime = 'application/vnd.openxmlformats-package.core-properties+xml';

export interface ZipEntrySpec {
  name: string;
  body: Uint8Array | string;
  deflate?: boolean;
  declaredSize?: number;
  crcOverride?: number;
  flags?: number;
  methodOverride?: number;
  localDeclaredSize?: number;
  extra?: number[];
  rawCompressed?: Uint8Array;
}

export function serverParser() {
  return createOoxmlEntryParser(
    new DOMParser({
      onError: () => {
        throw new Error('Malformed XML');
      },
    })
  );
}

export function u16(value: number): number[] {
  return [value & 255, (value >>> 8) & 255];
}

export function u32(value: number): number[] {
  return [...u16(value), ...u16(value >>> 16)];
}

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return ~crc >>> 0;
}

export async function buildZip(
  entries: ZipEntrySpec[],
  options: { trailing?: number[]; gapBytes?: number } = {}
): Promise<Uint8Array> {
  const local: number[] = [];
  const central: number[] = [];
  for (const spec of entries) {
    const raw =
      typeof spec.body === 'string' ? encoder.encode(spec.body) : spec.body;
    const filename = encoder.encode(spec.name);
    const compressed =
      spec.rawCompressed ??
      (spec.deflate
        ? new Uint8Array(
            await new Response(
              new Blob([new Uint8Array(raw)])
                .stream()
                .pipeThrough(new CompressionStream('deflate-raw'))
            ).arrayBuffer()
          )
        : raw);
    const method = spec.methodOverride ?? (spec.deflate ? 8 : 0);
    const flags = spec.flags ?? 0;
    const crc = spec.crcOverride ?? crc32(raw);
    const size = spec.declaredSize ?? raw.length;
    const localSize = spec.localDeclaredSize ?? size;
    const extra = spec.extra ?? [];
    const offset = local.length;
    local.push(
      ...u32(0x04034b50),
      ...u16(20),
      ...u16(flags),
      ...u16(method),
      ...u32(0),
      ...u32(crc),
      ...u32(compressed.length),
      ...u32(localSize),
      ...u16(filename.length),
      ...u16(extra.length),
      ...filename,
      ...extra,
      ...compressed
    );
    if (options.gapBytes)
      local.push(...new Array<number>(options.gapBytes).fill(0));
    central.push(
      ...u32(0x02014b50),
      ...u16(20),
      ...u16(20),
      ...u16(flags),
      ...u16(method),
      ...u32(0),
      ...u32(crc),
      ...u32(compressed.length),
      ...u32(size),
      ...u16(filename.length),
      ...u16(extra.length),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(offset),
      ...filename,
      ...extra
    );
  }
  const trailing = options.trailing ?? [];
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
    ...trailing,
  ]);
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function workbookToEntries(
  workbook: SheetFileWorkbook,
  options: { deflate?: boolean; includeOptionalParts?: boolean } = {}
): ZipEntrySpec[] {
  const deflate = options.deflate ?? true;
  const shared: string[] = [];
  const sharedIndex = new Map<string, number>();
  const intern = (text: string) => {
    const existing = sharedIndex.get(text);
    if (existing !== undefined) return existing;
    const idx = shared.length;
    shared.push(text);
    sharedIndex.set(text, idx);
    return idx;
  };

  const sheetSpecs: ZipEntrySpec[] = [];
  const overrides: string[] = [
    `<Override PartName="/xl/workbook.xml" ContentType="${sheetMime}sheet.main+xml"/>`,
  ];
  const wbRels: string[] = [];
  const wbSheets: string[] = [];

  workbook.sheets.forEach((sheet, idx) => {
    const num = idx + 1;
    const path = `xl/worksheets/sheet${num}.xml`;
    overrides.push(
      `<Override PartName="/${path}" ContentType="${sheetMime}worksheet+xml"/>`
    );
    wbRels.push(
      `<Relationship Id="rId${num}" Type="${OFFICE}/worksheet" Target="worksheets/sheet${num}.xml"/>`
    );
    wbSheets.push(
      `<sheet name="${escapeXml(sheet.name)}" sheetId="${num}" r:id="rId${num}"/>`
    );
    const byRow = new Map<number, string[]>();
    let maxRow = 0;
    let maxCol = 0;
    for (const cell of sheet.cells) {
      maxRow = Math.max(maxRow, cell.row);
      maxCol = Math.max(maxCol, cell.column);
      const addr = formatAddress(cell);
      const xmlCell =
        cell.value.kind === 'string'
          ? `<c r="${addr}" t="s"><v>${intern(cell.value.text)}</v></c>`
          : cell.value.kind === 'number'
            ? `<c r="${addr}"><v>${cell.value.value}</v></c>`
            : cell.value.kind === 'boolean'
              ? `<c r="${addr}" t="b"><v>${cell.value.value ? 1 : 0}</v></c>`
              : `<c r="${addr}"><f>${escapeXml(cell.value.formula.slice(1))}</f><v>0</v></c>`;
      const list = byRow.get(cell.row) ?? [];
      list.push(xmlCell);
      byRow.set(cell.row, list);
    }
    const rowsXml = [...byRow.entries()]
      .sort(([a], [b]) => a - b)
      .map(([row, cells]) => `<row r="${row + 1}">${cells.join('')}</row>`)
      .join('');
    const dim = `<dimension ref="A1:${formatAddress({ row: maxRow, column: maxCol })}"/>`;
    sheetSpecs.push({
      name: path,
      body: `<worksheet xmlns="${MAIN}">${dim}<sheetData>${rowsXml}</sheetData></worksheet>`,
      deflate,
    });
  });

  let nextRel = workbook.sheets.length + 1;
  const extraParts: ZipEntrySpec[] = [];
  if (shared.length > 0) {
    overrides.push(
      `<Override PartName="/xl/sharedStrings.xml" ContentType="${sheetMime}sharedStrings+xml"/>`
    );
    wbRels.push(
      `<Relationship Id="rId${nextRel++}" Type="${OFFICE}/sharedStrings" Target="sharedStrings.xml"/>`
    );
    extraParts.push({
      name: 'xl/sharedStrings.xml',
      body: `<sst xmlns="${MAIN}" uniqueCount="${shared.length}">${shared.map((text) => `<si><t>${escapeXml(text)}</t></si>`).join('')}</sst>`,
      deflate,
    });
  }

  const rootRels = [
    `<Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/>`,
  ];
  if (options.includeOptionalParts) {
    overrides.push(
      `<Override PartName="/xl/styles.xml" ContentType="${sheetMime}styles+xml"/>`,
      `<Override PartName="/docProps/core.xml" ContentType="${coreMime}"/>`
    );
    wbRels.push(
      `<Relationship Id="rId${nextRel++}" Type="${OFFICE}/styles" Target="styles.xml"/>`
    );
    rootRels.push(
      `<Relationship Id="rId2" Type="${RELS}/metadata/core-properties" Target="docProps/core.xml"/>`
    );
    extraParts.push(
      { name: 'xl/styles.xml', body: `<styleSheet xmlns="${MAIN}"/>`, deflate },
      {
        name: 'docProps/core.xml',
        body: `<cp:coreProperties xmlns:cp="${CORE}"/>`,
        deflate,
      }
    );
  }

  return [
    {
      name: '[Content_Types].xml',
      body: `<Types xmlns="${TYPES}"><Default Extension="rels" ContentType="${relMime}"/>${overrides.join('')}</Types>`,
      deflate,
    },
    {
      name: '_rels/.rels',
      body: `<Relationships xmlns="${RELS}">${rootRels.join('')}</Relationships>`,
      deflate,
    },
    {
      name: 'xl/workbook.xml',
      body: `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets>${wbSheets.join('')}</sheets></workbook>`,
      deflate,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      body: `<Relationships xmlns="${RELS}">${wbRels.join('')}</Relationships>`,
      deflate,
    },
    ...extraParts,
    ...sheetSpecs,
  ];
}

export function singleSheetEntries(
  sheetXml: string,
  extra: Partial<Record<string, ZipEntrySpec>> = {}
): ZipEntrySpec[] {
  const base = workbookToEntries({ sheets: [{ name: 'Data', cells: [] }] });
  const map = new Map(base.map((entry) => [entry.name, entry]));
  map.set('xl/worksheets/sheet1.xml', {
    name: 'xl/worksheets/sheet1.xml',
    body: sheetXml,
    deflate: true,
  });
  for (const [key, value] of Object.entries(extra)) {
    if (value) map.set(key, value);
  }
  return [...map.values()];
}
