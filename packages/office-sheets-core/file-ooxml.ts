import { type FileLimits, SheetFileError } from './file-limits.ts';
import { readPackage } from './file-ooxml-package.ts';
import { readStyleDecimals } from './file-ooxml-styles.ts';
import {
  attribute,
  children,
  invalid,
  leafText,
  OFFICE,
  type OoxmlDomParser,
  type XmlElement,
} from './file-ooxml-xml.ts';
import {
  assertSheetName,
  fixedNumberText,
  type SheetFileCell,
  type SheetFileSheet,
  type SheetFileValue,
} from './file-values.ts';
import type { XlsxEntryParser } from './file-xlsx-import.ts';
import { FORMULA_LIMITS, formulaReferenceCost } from './formula-policy.ts';
import { parseAddress } from './grid.ts';

export type { OoxmlDomParser } from './file-ooxml-xml.ts';

export function createOoxmlEntryParser(
  parser: OoxmlDomParser
): XlsxEntryParser {
  return {
    parse(entries, limits, signal) {
      const { read, workbookRelationships } = readPackage(
        entries,
        parser,
        signal
      );
      const workbook = read('xl/workbook.xml');
      const shared = entries.has('xl/sharedStrings.xml')
        ? readSharedStrings(read('xl/sharedStrings.xml'), limits, signal)
        : [];
      const styleDecimals = entries.has('xl/styles.xml')
        ? readStyleDecimals(read('xl/styles.xml'))
        : new Map<string, number>();
      const paths = new Set<string>();
      const ids = new Set<number>();
      const names = new Set<string>();
      const sheets: SheetFileSheet[] = [];
      const budget = { cells: 0, text: 0, formulas: 0, references: 0 };
      let foundSheets = false;
      for (const element of children(
        workbook,
        'fileVersion',
        'workbookPr',
        'bookViews',
        'sheets',
        'definedNames',
        'calcPr'
      )) {
        if (
          element.localName === 'definedNames' &&
          !children(element).next().done
        ) {
          invalid('Defined names are outside the formula profile');
        }
        if (element.localName !== 'sheets') continue;
        if (foundSheets) invalid('Duplicate OOXML sheets collection');
        foundSheets = true;
        for (const sheet of children(element, 'sheet')) {
          signal?.throwIfAborted();
          if (sheets.length >= limits.maxSheets) dimensions('sheet limit');
          if (!children(sheet).next().done)
            invalid('Invalid worksheet declaration');
          const id = integer(attribute(sheet, 'sheetId'), 4_294_967_295);
          const path = workbookRelationships.get(
            attribute(sheet, 'id', OFFICE)
          );
          const name = attribute(sheet, 'name');
          assertSheetName(name);
          const key = name.replaceAll(/[A-Z]/g, (letter) =>
            letter.toLowerCase()
          );
          if (
            !id ||
            ids.has(id) ||
            names.has(key) ||
            !path?.startsWith('xl/worksheets/') ||
            paths.has(path)
          ) {
            invalid('Invalid or duplicate worksheet declaration');
          }
          ids.add(id);
          names.add(key);
          paths.add(path);
          sheets.push({
            name,
            cells: readCells(
              read(path),
              limits,
              { shared, styleDecimals },
              budget,
              signal
            ),
          });
        }
      }
      if (!sheets.length) invalid('Missing worksheets');
      for (const path of workbookRelationships.values()) {
        if (path.startsWith('xl/worksheets/') && !paths.has(path))
          invalid('Unreferenced worksheet');
      }
      return { sheets };
    },
  };
}

function dimensions(message: string): never {
  throw new SheetFileError('dimensions', message);
}

function integer(source: string, max: number): number {
  if (!/^(?:0|[1-9][0-9]{0,9})$/.test(source) || Number(source) > max) {
    return invalid('Invalid OOXML integer');
  }
  return Number(source);
}

function address(source: string, limits: FileLimits) {
  const cell = /^[A-Z]{1,3}[1-9][0-9]{0,6}$/.test(source)
    ? parseAddress(source)
    : null;
  if (!cell) return invalid('Invalid worksheet address');
  if (cell.row >= limits.maxRows || cell.column >= limits.maxColumns)
    dimensions('Cell outside worksheet bounds');
  return cell;
}

function readSharedStrings(
  root: XmlElement,
  limits: FileLimits,
  signal?: AbortSignal
): string[] {
  const strings: string[] = [];
  for (const item of children(root, 'si')) {
    signal?.throwIfAborted();
    if (strings.length >= limits.maxCells) dimensions('Shared string limit');
    strings.push(readString(item, limits.maxCellChars));
  }
  const uniqueCount = root.getAttributeNS(null, 'uniqueCount');
  if (
    uniqueCount !== null &&
    integer(uniqueCount, limits.maxCells) !== strings.length
  ) {
    invalid('Incorrect shared string count');
  }
  return strings;
}

function readString(parent: XmlElement, limit: number): string {
  let text: string | undefined;
  for (const element of children(parent, 't')) {
    if (text !== undefined) invalid('Duplicate OOXML text');
    text = leafText(element, limit);
  }
  if (text === undefined) return invalid('Missing OOXML text');
  return decodeString(text);
}

function decodeString(text: string): string {
  const decoded = text.replaceAll(/_x([0-9a-fA-F]{4})_/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16))
  );
  if (
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(
      decoded
    )
  ) {
    invalid('Invalid character in OOXML text');
  }
  return decoded;
}

interface WorkbookParts {
  readonly shared: readonly string[];
  readonly styleDecimals: ReadonlyMap<string, number>;
}

interface Budget {
  cells: number;
  text: number;
  formulas: number;
  references: number;
}

function readCells(
  root: XmlElement,
  limits: FileLimits,
  parts: WorkbookParts,
  budget: Budget,
  signal?: AbortSignal
): SheetFileCell[] {
  const cells: SheetFileCell[] = [];
  let declared:
    | { first: ReturnType<typeof address>; last: ReturnType<typeof address> }
    | undefined;
  let foundData = false;
  let maxColumn = -1;
  let maxRow = -1;
  function checkArea(row: number, column: number) {
    if ((row + 1) * (column + 1) > limits.maxGridCells)
      dimensions('Worksheet rectangle exceeds cell limit');
  }
  for (const element of children(
    root,
    'sheetPr',
    'dimension',
    'sheetViews',
    'sheetFormatPr',
    'cols',
    'sheetData',
    'printOptions',
    'pageMargins',
    'pageSetup',
    'headerFooter',
    'ignoredErrors'
  )) {
    if (element.localName === 'dimension') {
      if (declared || foundData || !children(element).next().done)
        invalid('Invalid worksheet dimension');
      const [start, end, extra] = attribute(element, 'ref').split(':', 3);
      if (start === undefined || extra !== undefined)
        invalid('Invalid worksheet dimension');
      const first = address(start, limits);
      const last = address(end ?? start, limits);
      if (first.row > last.row || first.column > last.column)
        invalid('Inverted worksheet dimension');
      checkArea(last.row, last.column);
      declared = { first, last };
    }
    if (element.localName !== 'sheetData') continue;
    if (foundData) invalid('Duplicate worksheet data');
    foundData = true;
    let previousRow = -1;
    for (const rowElement of children(element, 'row')) {
      signal?.throwIfAborted();
      const row = integer(attribute(rowElement, 'r'), 1_048_576) - 1;
      if (row < 0 || row >= limits.maxRows)
        dimensions('Row outside worksheet bounds');
      if (row <= previousRow) invalid('Unordered or duplicate worksheet row');
      previousRow = row;
      let previousColumn = -1;
      for (const cell of children(rowElement, 'c')) {
        signal?.throwIfAborted();
        const position = address(attribute(cell, 'r'), limits);
        const { column } = position;
        if (position.row !== row || column <= previousColumn)
          invalid('Invalid or duplicate worksheet cell address');
        previousColumn = column;
        if (
          declared &&
          (row < declared.first.row ||
            row > declared.last.row ||
            column < declared.first.column ||
            column > declared.last.column)
        ) {
          invalid('Cell outside declared worksheet dimension');
        }
        maxRow = Math.max(maxRow, row);
        maxColumn = Math.max(maxColumn, column);
        checkArea(maxRow, maxColumn);
        if (++budget.cells > limits.maxCells) dimensions('Workbook cell limit');
        const value = readCellValue(cell, limits, parts, budget);
        if (!value) continue;
        if (value.kind === 'string' || value.kind === 'formula') {
          // Bound the logical size after shared strings are referenced repeatedly.
          budget.text +=
            value.kind === 'string' ? value.text.length : value.formula.length;
          if (budget.text > limits.maxExpandedBytes)
            dimensions('Workbook text expansion limit');
        }
        cells.push({ row, column, value });
      }
    }
  }
  if (!foundData) invalid('Missing worksheet data');
  return cells;
}

function readCellValue(
  cell: XmlElement,
  limits: FileLimits,
  { shared, styleDecimals }: WorkbookParts,
  budget: Budget
): SheetFileValue | undefined {
  if (
    cell.getAttributeNS(null, 'cm') !== null ||
    cell.getAttributeNS(null, 'vm') !== null
  ) {
    invalid('Unsupported cell metadata');
  }
  const type = cell.getAttributeNS(null, 't') ?? 'n';
  if (!['n', 'b', 's', 'str', 'inlineStr'].includes(type))
    invalid('Unsupported worksheet cell type');
  let formula: string | undefined;
  let scalar: string | undefined;
  let inline: string | undefined;
  for (const child of children(cell, 'f', 'v', 'is')) {
    switch (child.localName) {
      case 'f': {
        const mode = child.getAttributeNS(null, 't');
        if (
          formula !== undefined ||
          child.attributes.length !== (mode === null ? 0 : 1) ||
          (mode !== null && mode !== 'normal') ||
          !['n', 'b', 'str'].includes(type)
        ) {
          invalid('Unsupported formula semantics');
        }
        const source = leafText(
          child,
          Math.min(limits.maxCellChars, FORMULA_LIMITS.formulaLength) - 1
        );
        formula = `=${source}`;
        try {
          budget.references += formulaReferenceCost(formula);
        } catch {
          invalid('Unsupported formula syntax or reference');
        }
        if (
          ++budget.formulas > FORMULA_LIMITS.formulas ||
          budget.references > FORMULA_LIMITS.referencedCells
        ) {
          dimensions('Workbook formula limit');
        }
        break;
      }
      case 'v':
        if (scalar !== undefined) invalid('Duplicate cell value');
        scalar = leafText(child, limits.maxCellChars);
        break;
      case 'is':
        if (inline !== undefined || type !== 'inlineStr')
          invalid('Unexpected inline string');
        inline = readString(child, limits.maxCellChars);
        break;
    }
  }
  if (type === 'inlineStr') {
    if (scalar !== undefined || inline === undefined)
      invalid('Invalid inline string cell');
    return inline ? { kind: 'string', text: inline } : undefined;
  }
  if (formula !== undefined) return { kind: 'formula', formula };
  if (scalar === undefined && type === 'n') return undefined;
  if (scalar === undefined) return invalid('Missing cell value');
  switch (type) {
    case 's': {
      const text = shared[integer(scalar, shared.length - 1)];
      return text ? { kind: 'string', text } : undefined;
    }
    case 'str':
      return scalar
        ? { kind: 'string', text: decodeString(scalar) }
        : undefined;
    case 'b':
      if (scalar !== '0' && scalar !== '1')
        invalid('Invalid worksheet boolean');
      return { kind: 'boolean', value: scalar === '1' };
    case 'n': {
      const value = Number(scalar);
      if (
        !/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[Ee][+-]?[0-9]+)?$/.test(
          scalar
        ) ||
        !Number.isFinite(value)
      ) {
        invalid('Invalid worksheet number');
      }
      const decimals = styleDecimals.get(cell.getAttributeNS(null, 's') ?? '');
      if (decimals === undefined) return { kind: 'number', value };
      const shown = fixedNumberText(value, decimals);
      return shown === null || shown === String(value)
        ? { kind: 'number', value }
        : { kind: 'number', value, decimals };
    }
    default:
      return invalid('Unsupported worksheet cell type');
  }
}
