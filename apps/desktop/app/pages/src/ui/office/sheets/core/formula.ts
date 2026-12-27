import {
  CellValueType,
  type ICellData,
  type IWorkbookData,
  isNodeEnv,
  LifecycleService,
  LifecycleStages,
  LocaleType,
  Univer,
  UniverInstanceType,
  type Workbook,
} from '@univerjs/core';
import { FUniver } from '@univerjs/core/facade';
import { UniverDocsPlugin } from '@univerjs/docs';
import {
  ErrorType,
  FormulaExecutedStateType,
  UniverFormulaEnginePlugin,
} from '@univerjs/engine-formula';
import { UniverRenderEnginePlugin } from '@univerjs/engine-render';
import { UniverSheetsPlugin } from '@univerjs/sheets';
import {
  CalculationMode,
  UniverSheetsFormulaPlugin,
} from '@univerjs/sheets-formula';
import '@univerjs/engine-formula/facade';
import '@univerjs/sheets-formula/facade';
import { FORMULA_LIMITS, formulaReferenceCost } from './formula-policy.ts';
import { restoreAverageCircularErrors } from './formula-cycle.ts';

export const CIRCULAR_REFERENCE_ERROR = '#CIRC!';

export { FORMULA_LIMITS } from './formula-policy.ts';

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
  readonly error?: typeof CIRCULAR_REFERENCE_ERROR;
}

function prepareWorkbook(sheets: readonly FormulaSheet[]) {
  if (!sheets.length || sheets.length > FORMULA_LIMITS.sheets) {
    throw new RangeError('Workbook exceeds sheet bounds');
  }
  const snapshot: Pick<IWorkbookData, 'name' | 'sheetOrder' | 'sheets'> = {
    name: 'Formula workbook',
    sheetOrder: [],
    sheets: Object.create(null),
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
      !name ||
      Array.from(name).length > 31 ||
      /[:\\/?*[\]\u0000-\u001f]/u.test(name) ||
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
    const cellData: Record<number, Record<number, ICellData>> = Object.create(
      null
    );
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
      const rowData = (cellData[row] ??= Object.create(null));
      if (Object.hasOwn(rowData, column)) {
        throw new RangeError('Duplicate cell address');
      }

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
          ? value === ErrorType.CYCLE
            ? CellValueType.FORCE_STRING
            : CellValueType.STRING
          : typeof value === 'number'
            ? CellValueType.NUMBER
            : CellValueType.BOOLEAN;
      rowData[column] = { t, v: value };
    }
  }
  return { snapshot, formulas };
}

type PreparedWorkbook = ReturnType<typeof prepareWorkbook>;
type FormulaCoordinate = Pick<
  PreparedWorkbook['formulas'][number],
  'row' | 'column'
> & { readonly sheetId: string };

function coordinateKey({ sheetId, row, column }: FormulaCoordinate): string {
  return `${sheetId}:${row}:${column}`;
}

async function calculateSnapshot(
  snapshot: PreparedWorkbook['snapshot'],
  formulas: PreparedWorkbook['formulas']
): Promise<
  | { kind: 'results'; results: FormulaResult[] }
  | { kind: 'cycles'; cells: FormulaCoordinate[] }
> {
  const univer = new Univer({
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: {} },
  });
  let completionTimer: ReturnType<typeof setTimeout> | undefined;
  let completionListener: { dispose(): void } | undefined;
  try {
    univer.registerPlugin(UniverRenderEnginePlugin);
    univer.registerPlugin(UniverFormulaEnginePlugin);
    univer.registerPlugin(UniverDocsPlugin);
    univer.registerPlugin(UniverSheetsPlugin);
    univer.registerPlugin(UniverSheetsFormulaPlugin, {
      initialFormulaComputing: CalculationMode.FORCED,
    });
    const api = FUniver.newAPI(univer);
    // The end notification publishes cycle diagnostics after applying cell values.
    const completed = new Promise<void>((resolve, reject) => {
      completionTimer = setTimeout(
        () => reject(new Error('Univer did not complete formula calculation')),
        5000
      );
      completionListener = api.getFormula().calculationEnd((state) => {
        if (state === FormulaExecutedStateType.SUCCESS) resolve();
      });
    });
    const workbook = univer.createUnit<IWorkbookData, Workbook>(
      UniverInstanceType.UNIVER_SHEET,
      snapshot
    );
    // A DOM-free browser instance has no renderer to advance the lifecycle.
    // The Sheets trigger subscribes at Rendered in a browser and Ready in Node.
    if (!isNodeEnv()) {
      const lifecycle = univer.__getInjector().get(LifecycleService);
      if (lifecycle.stage < LifecycleStages.Rendered) {
        lifecycle.stage = LifecycleStages.Rendered;
      }
    }
    await completed;
    const cycles = api.getActiveWorkbook()?.getCircularReferences();
    if (!cycles)
      throw new Error('Univer did not expose the workbook diagnostics');
    if (cycles.length) return { kind: 'cycles', cells: cycles };

    const results = formulas.map(({ id, sheet, row, column, source }) => {
      const cell = workbook.getSheetBySheetId(id)?.getCellRaw(row, column);
      if (!cell || cell.v === undefined) {
        throw new Error('Univer did not apply a formula result');
      }
      if (cell.v === ErrorType.CYCLE && cell.t !== CellValueType.FORCE_STRING) {
        return {
          sheet,
          row,
          column,
          source,
          value: CIRCULAR_REFERENCE_ERROR,
          error: CIRCULAR_REFERENCE_ERROR,
        } satisfies FormulaResult;
      }
      const value = cell.t === CellValueType.BOOLEAN ? Boolean(cell.v) : cell.v;
      return { sheet, row, column, source, value };
    });
    return { kind: 'results', results };
  } finally {
    clearTimeout(completionTimer);
    completionListener?.dispose();
    univer.dispose();
  }
}

/** Recalculate a fresh snapshot. Coordinates are zero-based. */
export async function calculateFormulas(
  sheets: readonly FormulaSheet[]
): Promise<FormulaResult[]> {
  const { snapshot, formulas } = prepareWorkbook(sheets);
  if (!formulas.length) return [];

  const initial = await calculateSnapshot(structuredClone(snapshot), formulas);
  if (initial.kind === 'results') return initial.results;

  // Univer records cycle membership separately from its calculated cell values.
  // Replace the cycle members with native errors before evaluating dependents.
  const cycleKeys = new Set(initial.cells.map(coordinateKey));
  for (const { id, row, column } of formulas) {
    if (!cycleKeys.has(coordinateKey({ sheetId: id, row, column }))) continue;
    const cell = snapshot.sheets[id]?.cellData?.[row]?.[column];
    if (!cell) throw new Error('Univer reported an unknown circular cell');
    delete cell.f;
    cell.t = CellValueType.STRING;
    cell.v = ErrorType.CYCLE;
  }

  if (cycleKeys.size === formulas.length) {
    return formulas.map(({ sheet, row, column, source }) => ({
      sheet,
      row,
      column,
      source,
      value: CIRCULAR_REFERENCE_ERROR,
      error: CIRCULAR_REFERENCE_ERROR,
    }));
  }

  const recalculated = await calculateSnapshot(snapshot, formulas);
  if (recalculated.kind === 'cycles') {
    throw new Error(
      'Univer reported a cycle after replacing circular formulas'
    );
  }
  return restoreAverageCircularErrors(
    formulas,
    initial.cells,
    recalculated.results
  );
}
