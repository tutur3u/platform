import {
  CellValueType,
  type ICellData,
  type IWorkbookData,
  LocaleType,
  Univer,
  UniverInstanceType,
  type Workbook,
} from '@univerjs/core';
import { FUniver } from '@univerjs/core/facade';
import { UniverDocsPlugin } from '@univerjs/docs';
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula';
import { UniverRenderEnginePlugin } from '@univerjs/engine-render';
import { UniverSheetsPlugin } from '@univerjs/sheets';
import {
  CalculationMode,
  UniverSheetsFormulaPlugin,
} from '@univerjs/sheets-formula';
import '@univerjs/engine-formula/facade';
import { FORMULA_LIMITS, formulaReferenceCost } from './formula-policy.js';

export { FORMULA_LIMITS } from './formula-policy.js';

type Scalar = boolean | number | string;

type FormulaCell = {
  readonly kind: 'formula';
  readonly source: string;
};

export type SheetInputCell = {
  readonly row: number;
  readonly column: number;
} & (FormulaCell | { readonly kind: 'value'; readonly value: Scalar });

export interface FormulaSheet {
  readonly name: string;
  readonly cells: readonly SheetInputCell[];
}

export interface FormulaResult {
  readonly sheet: string;
  readonly row: number;
  readonly column: number;
  readonly source: string;
  /** Univer exposes spreadsheet errors and text through the same string field. */
  readonly value: Scalar | null;
}

function prepareWorkbook(sheets: readonly FormulaSheet[]) {
  if (!sheets.length || sheets.length > FORMULA_LIMITS.sheets) {
    throw new RangeError('Workbook exceeds sheet bounds');
  }
  const snapshot: Pick<IWorkbookData, 'name' | 'sheetOrder' | 'sheets'> = {
    name: 'Formula workbook',
    sheetOrder: [],
    sheets: {},
  };
  const names = new Set<string>();
  const formulas: {
    sheet: string;
    id: string;
    row: number;
    column: number;
    source: string;
  }[] = [];
  let cells = 0;
  let referenceCost = 0;
  for (const { name, cells: sheetCells } of sheets) {
    if (
      !/^[A-Z_][A-Z0-9_. ]{0,30}$/i.test(name) ||
      name !== name.trim() ||
      names.has(name.toUpperCase())
    ) {
      throw new RangeError('Expected a unique bounded sheet name');
    }
    names.add(name.toUpperCase());
    cells += sheetCells.length;
    if (cells > FORMULA_LIMITS.cells) {
      throw new RangeError('Workbook exceeds cell limit');
    }

    const id = `sheet-${snapshot.sheetOrder.length + 1}`;
    const cellData: Record<number, Record<number, ICellData>> = {};
    snapshot.sheetOrder.push(id);
    snapshot.sheets[id] = {
      id,
      name,
      rowCount: FORMULA_LIMITS.rows,
      columnCount: FORMULA_LIMITS.columns,
      cellData,
    };
    for (const cell of sheetCells) {
      const { row, column } = cell;
      if (
        !Number.isInteger(row) ||
        row < 0 ||
        row >= FORMULA_LIMITS.rows ||
        !Number.isInteger(column) ||
        column < 0 ||
        column >= FORMULA_LIMITS.columns
      ) {
        throw new RangeError('Cell exceeds sheet bounds');
      }
      const rowData = (cellData[row] ??= {});
      if (rowData[column]) throw new RangeError('Duplicate cell address');

      if (cell.kind === 'formula') {
        referenceCost += formulaReferenceCost(cell.source);
        if (
          formulas.length >= FORMULA_LIMITS.formulas ||
          referenceCost > FORMULA_LIMITS.referencedCells
        ) {
          throw new RangeError('Workbook exceeds formula limits');
        }
        formulas.push({ sheet: name, id, row, column, source: cell.source });
        rowData[column] = { f: cell.source };
        continue;
      }

      const { value } = cell;
      if (
        (typeof value === 'number' && !Number.isFinite(value)) ||
        (typeof value === 'string' && value.length > FORMULA_LIMITS.textLength)
      ) {
        throw new RangeError('Cell value exceeds limits');
      }
      const t =
        typeof value === 'string'
          ? CellValueType.STRING
          : typeof value === 'number'
            ? CellValueType.NUMBER
            : CellValueType.BOOLEAN;
      rowData[column] = { t, v: value };
    }
  }
  return { snapshot, formulas };
}

/**
 * Recalculate a fresh snapshot. Coordinates are zero-based.
 * Circular formulas use Univer's non-iterative default, which returns zero
 * for cycles without a cached value.
 */
export async function calculateFormulas(
  sheets: readonly FormulaSheet[]
): Promise<FormulaResult[]> {
  const { snapshot, formulas } = prepareWorkbook(sheets);
  if (!formulas.length) return [];

  const univer = new Univer({
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: {} },
  });
  try {
    univer.registerPlugin(UniverRenderEnginePlugin);
    univer.registerPlugin(UniverFormulaEnginePlugin);
    univer.registerPlugin(UniverDocsPlugin);
    univer.registerPlugin(UniverSheetsPlugin);
    univer.registerPlugin(UniverSheetsFormulaPlugin, {
      initialFormulaComputing: CalculationMode.FORCED,
    });
    const api = FUniver.newAPI(univer);
    const workbook = univer.createUnit<IWorkbookData, Workbook>(
      UniverInstanceType.UNIVER_SHEET,
      snapshot
    );
    await api.getFormula().onCalculationResultApplied(5000);
    return formulas.map(({ id, sheet, row, column, source }) => {
      const cell = workbook.getSheetBySheetId(id)?.getCellRaw(row, column);
      if (!cell || cell.v === undefined) {
        throw new Error('Univer did not apply a formula result');
      }
      const value = cell.t === CellValueType.BOOLEAN ? Boolean(cell.v) : cell.v;
      return { sheet, row, column, source, value };
    });
  } finally {
    univer.dispose();
  }
}
