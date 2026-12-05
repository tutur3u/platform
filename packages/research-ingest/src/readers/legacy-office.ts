import { CfbFile, printableRuns } from '../containers/cfb';
import {
  IngestLimitError,
  PageBuilder,
  type Reader,
  type ReaderContext,
} from '../types';

const cp1252 = new TextDecoder('windows-1252');
const utf16 = new TextDecoder('utf-16le');

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Word 97-2003: text from the piece table; fields keep their result, not their code. */
export function docText(file: CfbFile): string {
  const word = file.read('WordDocument');
  if (!word || word.length < 0x200)
    throw new TypeError('Missing WordDocument stream');
  const fib = view(word);
  if (fib.getUint16(0, true) !== 0xa5ec)
    throw new TypeError('Invalid Word FIB');
  const flags = fib.getUint16(0x0a, true);
  if (flags & 0x0100)
    throw new IngestLimitError(
      'encrypted',
      'Encrypted Word documents are not readable'
    );
  const csw = fib.getUint16(32, true);
  const lwBase = 34 + csw * 2;
  const cslw = fib.getUint16(lwBase, true);
  const ccpText = fib.getUint32(lwBase + 2 + 3 * 4, true);
  const blobBase = lwBase + 2 + cslw * 4 + 2;
  const fcClx = fib.getUint32(blobBase + 33 * 8, true);
  const lcbClx = fib.getUint32(blobBase + 33 * 8 + 4, true);
  const table = file.read(flags & 0x0200 ? '1Table' : '0Table');
  if (!table || fcClx + lcbClx > table.length)
    throw new TypeError('Missing Word table stream');
  const clx = table.subarray(fcClx, fcClx + lcbClx);
  const clxView = view(clx);
  let offset = 0;
  while (offset < clx.length && clx[offset] === 0x01)
    offset += 3 + clxView.getInt16(offset + 1, true);
  if (clx[offset] !== 0x02) throw new TypeError('Missing Word piece table');
  const lcb = clxView.getUint32(offset + 1, true);
  const plc = offset + 5;
  const pieces = Math.floor((lcb - 4) / 12);
  let text = '';
  for (let index = 0; index < pieces && text.length < ccpText; index++) {
    const cpStart = clxView.getUint32(plc + index * 4, true);
    const cpEnd = clxView.getUint32(plc + (index + 1) * 4, true);
    const fc = clxView.getUint32(plc + (pieces + 1) * 4 + index * 8 + 2, true);
    const length = Math.min(cpEnd - cpStart, ccpText - text.length);
    if (length <= 0) continue;
    if (fc & 0x40000000) {
      const start = (fc & 0x3fffffff) / 2;
      text += cp1252.decode(word.subarray(start, start + length));
    } else {
      text += utf16.decode(word.subarray(fc, fc + length * 2));
    }
  }
  return text
    .replace(/\u0013[^\u0014\u0015]*\u0014?/g, '')
    .replace(/\u0015/g, '');
}

class RecordCursor {
  private record = 0;
  private position = 0;

  constructor(private readonly records: readonly Uint8Array[]) {}

  private current(): Uint8Array {
    while (
      this.record < this.records.length &&
      this.position >= (this.records[this.record]?.length ?? 0)
    ) {
      this.record++;
      this.position = 0;
    }
    const record = this.records[this.record];
    if (!record) throw new RangeError('SST overrun');
    return record;
  }

  byte(): number {
    const record = this.current();
    return record[this.position++] as number;
  }

  u16(): number {
    return this.byte() | (this.byte() << 8);
  }

  u32(): number {
    return (this.u16() | (this.u16() << 16)) >>> 0;
  }

  skip(count: number): void {
    for (let index = 0; index < count; index++) this.byte();
  }

  /** Characters may continue in the next CONTINUE record, which restates the high-byte flag. */
  chars(count: number, highByte: boolean): string {
    let out = '';
    let wide = highByte;
    for (let index = 0; index < count; index++) {
      if (this.position >= (this.records[this.record]?.length ?? 0)) {
        this.record++;
        this.position = 0;
        wide = (this.byte() & 1) === 1;
      }
      out += String.fromCharCode(wide ? this.u16() : this.byte());
    }
    return out;
  }
}

function sharedStrings(records: readonly Uint8Array[]): string[] {
  const cursor = new RecordCursor(records);
  cursor.u32();
  const unique = cursor.u32();
  const strings: string[] = [];
  for (let index = 0; index < Math.min(unique, 1_000_000); index++) {
    const count = cursor.u16();
    const flags = cursor.byte();
    const runs = flags & 0x08 ? cursor.u16() : 0;
    const ext = flags & 0x04 ? cursor.u32() : 0;
    strings.push(cursor.chars(count, (flags & 1) === 1));
    cursor.skip(runs * 4 + ext);
  }
  return strings;
}

function rkValue(rk: number): number {
  let value: number;
  if (rk & 2) value = rk >> 2;
  else {
    const buffer = new DataView(new ArrayBuffer(8));
    buffer.setUint32(4, rk & 0xfffffffc, true);
    value = buffer.getFloat64(0, true);
  }
  return rk & 1 ? value / 100 : value;
}

function shortString(
  data: Uint8Array,
  offset: number,
  lengthBytes: 1 | 2
): string {
  const count =
    lengthBytes === 1
      ? (data[offset] as number)
      : view(data).getUint16(offset, true);
  const flags = data[offset + lengthBytes] as number;
  const start = offset + lengthBytes + 1;
  return flags & 1
    ? utf16.decode(data.subarray(start, start + count * 2))
    : cp1252.decode(data.subarray(start, start + count));
}

/** Excel 97-2003 (BIFF8): sheet names, shared strings, labels, numbers and cached formula results. */
export function xlsSheets(file: CfbFile): { name: string; rows: string[][] }[] {
  const stream = file.read('Workbook') ?? file.read('Book');
  if (!stream) throw new TypeError('Missing Workbook stream');
  const data = view(stream);
  const names: string[] = [];
  const sheets: { name: string; rows: string[][] }[] = [];
  let sst: string[] = [];
  let sstRecords: Uint8Array[] | null = null;
  let cells: Map<number, Map<number, string>> | null = null;
  let pendingFormula: [number, number] | null = null;
  const put = (row: number, column: number, value: string) => {
    if (!cells) return;
    const line = cells.get(row) ?? new Map<number, string>();
    line.set(column, value);
    cells.set(row, line);
  };
  for (let offset = 0; offset + 4 <= stream.length;) {
    const type = data.getUint16(offset, true);
    const length = data.getUint16(offset + 2, true);
    const body = stream.subarray(offset + 4, offset + 4 + length);
    const fields = view(body);
    offset += 4 + length;
    if (sstRecords && type !== 0x003c) {
      sst = sharedStrings(sstRecords);
      sstRecords = null;
    }
    if (type === 0x002f)
      throw new IngestLimitError(
        'encrypted',
        'Encrypted workbooks are not readable'
      );
    else if (type === 0x0085) names.push(shortString(body, 6, 1));
    else if (type === 0x00fc) sstRecords = [body];
    else if (type === 0x003c && sstRecords) sstRecords.push(body);
    else if (
      type === 0x0809 &&
      body.length >= 4 &&
      fields.getUint16(2, true) === 0x0010
    )
      cells = new Map();
    else if (type === 0x000a && cells) {
      const rows = [...cells.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, line]) =>
          [...line.entries()]
            .sort(([a], [b]) => a - b)
            .map(([, value]) => value)
        );
      sheets.push({
        name: names[sheets.length] ?? `Sheet${sheets.length + 1}`,
        rows,
      });
      cells = null;
    } else if (!cells) continue;
    else if (type === 0x00fd)
      put(
        fields.getUint16(0, true),
        fields.getUint16(2, true),
        sst[fields.getUint32(6, true)] ?? ''
      );
    else if (type === 0x0203)
      put(
        fields.getUint16(0, true),
        fields.getUint16(2, true),
        String(fields.getFloat64(6, true))
      );
    else if (type === 0x027e)
      put(
        fields.getUint16(0, true),
        fields.getUint16(2, true),
        String(rkValue(fields.getUint32(6, true)))
      );
    else if (type === 0x00bd) {
      const row = fields.getUint16(0, true);
      const first = fields.getUint16(2, true);
      for (let index = 0; 4 + index * 6 + 6 <= body.length - 2; index++)
        put(
          row,
          first + index,
          String(rkValue(fields.getUint32(4 + index * 6 + 2, true)))
        );
    } else if (type === 0x0204)
      put(
        fields.getUint16(0, true),
        fields.getUint16(2, true),
        shortString(body, 6, 2)
      );
    else if (type === 0x0006) {
      const row = fields.getUint16(0, true);
      const column = fields.getUint16(2, true);
      if (fields.getUint16(12, true) === 0xffff)
        pendingFormula = body[6] === 0 ? [row, column] : null;
      else put(row, column, String(fields.getFloat64(6, true)));
    } else if (type === 0x0207 && pendingFormula) {
      put(pendingFormula[0], pendingFormula[1], shortString(body, 0, 2));
      pendingFormula = null;
    }
  }
  return sheets;
}

/** PowerPoint 97-2003: text atoms grouped by slide persist markers. */
export function pptSlides(file: CfbFile): string[][] {
  const stream = file.read('PowerPoint Document');
  if (!stream) throw new TypeError('Missing PowerPoint Document stream');
  const data = view(stream);
  const slides: string[][] = [[]];
  for (let offset = 0; offset + 8 <= stream.length;) {
    const versionInstance = data.getUint16(offset, true);
    const type = data.getUint16(offset + 2, true);
    const length = data.getUint32(offset + 4, true);
    if ((versionInstance & 0x0f) === 0x0f) {
      offset += 8;
      continue;
    }
    const body = stream.subarray(offset + 8, offset + 8 + length);
    if (type === 0x03f3 && (slides.at(-1)?.length ?? 0) > 0) slides.push([]);
    if (type === 0x0fa0) slides.at(-1)?.push(utf16.decode(body));
    if (type === 0x0fa8) slides.at(-1)?.push(cp1252.decode(body));
    offset += 8 + length;
  }
  return slides.filter((slide) => slide.length > 0);
}

function lossy(bytes: Uint8Array, context: ReaderContext, reason: string) {
  const builder = new PageBuilder(context.fileId, context.limits);
  builder.startPage('text');
  for (const run of printableRuns(bytes, 200_000))
    if (!builder.add(run, 'line')) break;
  return builder.finish([], ['lossy-text-fallback', reason]);
}

/** Legacy Office (doc, xls, ppt). A damaged structure falls back to printable text runs, flagged lossy. */
export const readLegacyOffice: Reader = async (bytes, context) => {
  let file: CfbFile;
  try {
    file = new CfbFile(bytes, context.limits.maxEntryBytes);
  } catch (error) {
    if (error instanceof IngestLimitError) throw error;
    return lossy(bytes, context, 'compound-file-damaged');
  }
  const builder = new PageBuilder(context.fileId, context.limits);
  try {
    if (context.detected.format === 'doc') {
      for (const pageText of docText(file).split('\f')) {
        if (!builder.startPage('text')) break;
        for (const paragraph of pageText.split('\r'))
          builder.add(
            paragraph
              .replace(/[\u0000-\u0008\u000b\u000e-\u001f]/g, '')
              .replace(/\u0007/g, '\t'),
            'paragraph'
          );
      }
    } else if (context.detected.format === 'xls') {
      for (const sheet of xlsSheets(file)) {
        if (!builder.startPage('table')) break;
        builder.add(`Sheet: ${sheet.name}`, 'header', {
          meta: { sheet: sheet.name },
        });
        sheet.rows.forEach((row, index) =>
          builder.add(row.join(' | '), 'row', {
            meta: { sheet: sheet.name, row: index + 1 },
          })
        );
      }
    } else {
      pptSlides(file).forEach((slide, index) => {
        if (!builder.startPage('slide')) return;
        for (const text of slide)
          builder.add(text.replace(/\r/g, '\n'), 'paragraph', {
            meta: { slide: index + 1 },
          });
      });
    }
  } catch (error) {
    if (error instanceof IngestLimitError) throw error;
    return lossy(bytes, context, 'structure-damaged');
  }
  return builder.finish();
};
