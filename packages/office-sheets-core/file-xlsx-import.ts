import { expandEntry } from './file-archive-expand.ts';
import { archiveError, readArchive } from './file-archive.ts';
import {
  type FileLimits,
  resolveFileLimits,
  SheetFileError,
} from './file-limits.ts';
import {
  normalizeSheetWorkbook,
  type SheetFileWorkbook,
} from './file-values.ts';

export interface XlsxImportOptions {
  readonly limits?: Partial<FileLimits>;
  readonly maxEntryBytes?: number;
  readonly maxCompressionRatio?: number;
  readonly signal?: AbortSignal;
}

export interface XlsxEntryParser {
  /**
   * Parse expanded UTF-8 XML parts in memory. Validate XML and package
   * relationships, use sparse cell traversal, and honor the workbook limits
   * while parsing. Resolve relationships only within these parts. Preserve
   * formulas as typed values without evaluating them.
   */
  parse(
    entries: ReadonlyMap<string, string>,
    limits: FileLimits,
    signal?: AbortSignal
  ): SheetFileWorkbook | Promise<SheetFileWorkbook>;
}

const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
const MAX_RATIO = 200;
const WORKBOOK_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';

const ROOT_PARTS = new Map([
  ['[Content_Types].xml', 'Types'],
  ['_rels/.rels', 'Relationships'],
  ['docProps/app.xml', 'Properties'],
  ['docProps/core.xml', 'coreProperties'],
  ['docProps/custom.xml', 'Properties'],
  ['xl/workbook.xml', 'workbook'],
  ['xl/_rels/workbook.xml.rels', 'Relationships'],
  ['xl/styles.xml', 'styleSheet'],
  ['xl/sharedStrings.xml', 'sst'],
  ['xl/calcChain.xml', 'calcChain'],
  ['xl/metadata.xml', 'metadata'],
]);

export async function importXlsx(
  input: Uint8Array,
  parser: XlsxEntryParser,
  options: XlsxImportOptions = {}
): Promise<SheetFileWorkbook> {
  const { signal } = options;
  signal?.throwIfAborted();
  const limits = resolveFileLimits(options.limits);
  const entryLimit = resolveCap(options.maxEntryBytes, MAX_ENTRY_BYTES);
  const ratio = resolveCap(options.maxCompressionRatio, MAX_RATIO);
  if (!(input instanceof Uint8Array))
    throw archiveError('XLSX input must be bytes');
  if (input.byteLength > limits.maxInputBytes) {
    throw new SheetFileError(
      'input-bytes',
      'XLSX input exceeds the byte limit'
    );
  }
  // Keep bytes stable across awaits and accept only our own ArrayBuffer.
  const archive = readArchive(new Uint8Array(input), limits);
  const parts = new Map<string, string>();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let remaining = limits.maxExpandedBytes;
  let worksheets = 0;
  for (const entry of archive) {
    const root = expectedRoot(entry.name);
    if (root === 'worksheet') {
      worksheets += 1;
      if (worksheets > limits.maxSheets) {
        throw new SheetFileError('dimensions', 'sheet limit');
      }
    }
    const budget = Math.min(
      remaining,
      entryLimit,
      entry.payload.length * ratio
    );
    const bytes = await expandEntry(entry, budget, signal);
    remaining -= bytes.byteLength;
    let xml: string;
    try {
      xml = decoder.decode(bytes);
    } catch {
      throw archiveError('XLSX XML parts must be UTF-8');
    }
    verifyPart(xml, root);
    parts.set(entry.name, xml);
  }

  if (
    !worksheets ||
    !parts.has('[Content_Types].xml') ||
    !parts.has('xl/workbook.xml') ||
    !parts.has('xl/_rels/workbook.xml.rels') ||
    !parts.has('_rels/.rels')
  ) {
    throw archiveError('Missing XLSX workbook parts');
  }
  signal?.throwIfAborted();
  const workbook = await parser.parse(parts, limits, signal);
  signal?.throwIfAborted();
  return normalizeSheetWorkbook(workbook, limits);
}

function resolveCap(override: number | undefined, ceiling: number): number {
  const value = override ?? ceiling;
  if (!Number.isSafeInteger(value) || value < 1 || value > ceiling) {
    throw archiveError('Invalid XLSX expansion limit');
  }
  return value;
}

function expectedRoot(name: string): string {
  const root = ROOT_PARTS.get(name);
  if (root) return root;
  if (/^xl\/worksheets\/sheet[0-9]+\.xml$/.test(name)) return 'worksheet';
  if (/^xl\/theme\/theme[0-9]+\.xml$/.test(name)) return 'theme';
  throw archiveError('Unsupported XLSX package part');
}

function verifyPart(xml: string, expectedRoot: string): void {
  // The injected parser checks the complete XML structure.
  const markup = stripComments(xml);
  const root =
    /^\s*(?:<\?xml\s[^?]*\?>\s*)?<([\w.-]+:)?([\w.-]+)(?=[\s/>])/.exec(markup);
  if (
    root?.[2] !== expectedRoot ||
    /<!DOCTYPE|<!ENTITY|[\u0000-\u0008\u000b\u000c\u000e-\u001f]/i.test(markup)
  ) {
    throw archiveError('Invalid or unsupported XLSX XML');
  }
  if (expectedRoot !== 'Types') return;
  if (/<!\[/i.test(markup)) {
    throw archiveError('Unsupported content type markup');
  }
  const overrides = markup.matchAll(/<(?:[\w.-]+:)?Override(?=\s)[^<>]*>/g);
  let workbooks = 0;
  for (const [tag] of overrides) {
    const part = /\sPartName\s*=\s*(["'])([^"']*)\1/.exec(tag)?.[2];
    const type = /\sContentType\s*=\s*(["'])([^"']*)\1/.exec(tag)?.[2];
    if (part !== '/xl/workbook.xml') continue;
    if (type !== WORKBOOK_TYPE)
      throw archiveError('Unsupported workbook format');
    workbooks += 1;
  }
  if (workbooks !== 1)
    throw archiveError('Missing or ambiguous XLSX workbook type');
}

function stripComments(xml: string): string {
  let offset = 0;
  const segments: string[] = [];
  for (;;) {
    const start = xml.indexOf('<!--', offset);
    if (start < 0) {
      segments.push(xml.slice(offset));
      return segments.join(' ');
    }
    const end = xml.indexOf('--', start + 4);
    if (end < 0 || xml[end + 2] !== '>')
      throw archiveError('Invalid XML comment');
    segments.push(xml.slice(offset, start));
    offset = end + 3;
  }
}
