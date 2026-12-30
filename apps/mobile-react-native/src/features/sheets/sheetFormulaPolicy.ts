import type { SheetWorkbookModel } from './editTypes';
import {
  isSheetFormulaSource,
  parseCanonicalSheetKey,
  parseSheetAddress,
} from './sheetWorkbookModel';

/**
 * Bounds the web formula engine accepts (`FORMULA_LIMITS` in
 * `office-sheets-core/formula-policy.ts` and Flutter `SheetFormulaLimits`).
 * When a workbook exceeds any of them the web calculates nothing and shows
 * every formula as typed, so mobile does the same.
 */
export const SHEET_FORMULA_LIMITS = {
  sheets: 8,
  rows: 1_024,
  columns: 64,
  cells: 4_096,
  formulas: 256,
  formulaLength: 512,
  textLength: 4_096,
  rangeCells: 4_096,
  referencedCells: 65_536,
} as const;

/** Functions allowed by the web formula engine. Any other function skips the whole workbook. */
export const WEB_FORMULA_FUNCTIONS: ReadonlySet<string> = new Set([
  'ABS',
  'AND',
  'AVERAGE',
  'COUNT',
  'COUNTA',
  'IF',
  'IFERROR',
  'MAX',
  'MIN',
  'NOT',
  'OR',
  'ROUND',
  'SUM',
]);

const FORBIDDEN_SHEET_NAME = /[:\\/?*[\]\u0000-\u001f]/;

function createWebTokenRegex(): RegExp {
  return new RegExp(
    `[ \\t]+|"(?:[^"\\r\\n]|"")*"|([A-Z][A-Z0-9]*)[ \\t]*(?=\\()|(?:(?:[A-Z_][A-Z0-9_.]*|'[A-Z_][A-Z0-9_. ]{0,30}')!)?(\\$?[A-Z]{1,3}\\$?[1-9][0-9]*)(?::(\\$?[A-Z]{1,3}\\$?[1-9][0-9]*))?(?![A-Z0-9_.])|(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:E[+-]?[0-9]+)?|(?:TRUE|FALSE)(?![A-Z0-9_.])|[()+*/^%,=<>-]`,
    'iy'
  );
}

/**
 * Reference cost of one formula as the web counts it, or null when the web
 * would refuse it (and skip calculation for the whole workbook).
 */
export function webFormulaReferenceCost(source: string): number | null {
  if (
    !source.startsWith('=') ||
    source.length > SHEET_FORMULA_LIMITS.formulaLength ||
    source.slice(1).trim().length === 0
  ) {
    return null;
  }

  const tokenRegex = createWebTokenRegex();
  let offset = 1;
  let cost = 0;

  while (offset < source.length) {
    tokenRegex.lastIndex = offset;
    const match = tokenRegex.exec(source);
    if (!match || tokenRegex.lastIndex === offset) return null;
    offset = tokenRegex.lastIndex;

    const fnName = match[1];
    if (
      fnName !== undefined &&
      !WEB_FORMULA_FUNCTIONS.has(fnName.toUpperCase())
    ) {
      return null;
    }

    const startRef = match[2];
    if (startRef === undefined) continue;

    const first = parseSheetAddress(startRef)?.cell;
    const endRef = match[3];
    const last = endRef === undefined ? first : parseSheetAddress(endRef)?.cell;
    if (!first || !last) return null;

    if (
      first.row >= SHEET_FORMULA_LIMITS.rows ||
      last.row >= SHEET_FORMULA_LIMITS.rows ||
      first.column >= SHEET_FORMULA_LIMITS.columns ||
      last.column >= SHEET_FORMULA_LIMITS.columns
    ) {
      return null;
    }

    const area =
      (Math.abs(first.row - last.row) + 1) *
      (Math.abs(first.column - last.column) + 1);
    if (area > SHEET_FORMULA_LIMITS.rangeCells) return null;
    cost += area;
  }

  return cost;
}

/** Whether the web engine would calculate this workbook at all. */
export function webCalculatesWorkbook(workbook: SheetWorkbookModel): boolean {
  if (
    workbook.sheets.length === 0 ||
    workbook.sheets.length > SHEET_FORMULA_LIMITS.sheets
  ) {
    return false;
  }

  const names = new Set<string>();
  let totalCells = 0;
  let totalFormulas = 0;
  let totalReferenceCost = 0;

  for (const sheet of workbook.sheets) {
    const name = sheet.name;
    const codePointLength = Array.from(name).length;
    if (
      name.length === 0 ||
      codePointLength > 31 ||
      FORBIDDEN_SHEET_NAME.test(name) ||
      name !== name.trim()
    ) {
      return false;
    }
    const upperName = name.toUpperCase();
    if (names.has(upperName)) return false;
    names.add(upperName);

    const entries = Object.entries(sheet.cells);
    totalCells += entries.length;
    if (totalCells > SHEET_FORMULA_LIMITS.cells) return false;

    for (const [key, value] of entries) {
      const cell = parseCanonicalSheetKey(key);
      if (
        !cell ||
        cell.row >= SHEET_FORMULA_LIMITS.rows ||
        cell.column >= SHEET_FORMULA_LIMITS.columns
      ) {
        return false;
      }

      const literal =
        sheet.literals !== null &&
        Object.prototype.hasOwnProperty.call(sheet.literals, key) &&
        sheet.literals[key] === true;

      if (!literal && isSheetFormulaSource(value)) {
        const cost = webFormulaReferenceCost(value);
        if (cost === null) return false;
        totalReferenceCost += cost;
        totalFormulas += 1;
        if (
          totalFormulas > SHEET_FORMULA_LIMITS.formulas ||
          totalReferenceCost > SHEET_FORMULA_LIMITS.referencedCells
        ) {
          return false;
        }
      } else if (value.length > SHEET_FORMULA_LIMITS.textLength) {
        return false;
      }
    }
  }

  return true;
}
