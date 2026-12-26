import type {
  SheetCellCoord,
  SheetCellDisplay,
  SheetWorkbookModel,
  SheetWorksheetModel,
} from './editTypes';
import { formatCellA1, parseCanonicalSheetKey } from './sheetAddress';
import { type FormulaNode, parseSheetFormula } from './sheetFormulaParser';
import { webCalculatesWorkbook } from './sheetFormulaPolicy';
import {
  getCellSource,
  isCellFormula,
  isCellLiteral,
} from './sheetWorkbookModel';

export {
  MOBILE_FORMULA_FUNCTIONS,
  parseSheetFormula,
  type FormulaNode,
} from './sheetFormulaParser';

export const CIRCULAR_REFERENCE_ERROR = '#CIRC!';
export const DIVISION_BY_ZERO_ERROR = '#DIV/0!';
export const VALUE_ERROR = '#VALUE!';

export const EMPTY_CELL_DISPLAY: SheetCellDisplay = {
  kind: 'empty',
  text: '',
};

const CANONICAL_NUMBER = /^-?(?:0|[1-9]\d{0,14})(?:\.\d{0,14}[1-9])?$/;
const PLAIN_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?[0-9]+)?$/;
const HAS_DIGIT = /[0-9]/;

/**
 * Whether a stored cell string is a canonical number that displays right-aligned
 * unchanged (leading zeros, trailing decimal zeros, commas, and >15-digit
 * numbers return false so they keep every typed character as text).
 */
export function isCanonicalSheetNumber(source: string): boolean {
  if (!CANONICAL_NUMBER.test(source) || source === '-0') return false;
  const value = Number(source);
  return Number.isFinite(value) && String(value) === source;
}

/** Formats a computed number to 15 significant digits; null outside agreed range. */
export function formatSheetNumber(value: number): string | null {
  if (!Number.isFinite(value)) return null;
  if (value === 0) return '0';
  const magnitude = Math.abs(value);
  if (magnitude >= 1e15 || magnitude < 1e-6) return null;
  const text = String(Number(value.toPrecision(15)));
  return text.includes('e') || text.includes('E') ? null : text;
}

type EvalValue =
  | { readonly type: 'number'; readonly value: number }
  | { readonly type: 'text'; readonly value: string }
  | { readonly type: 'blank' }
  | { readonly type: 'error'; readonly code: string }
  | { readonly type: 'unsupported' };

const BLANK_VALUE: EvalValue = { type: 'blank' };
const UNSUPPORTED_VALUE: EvalValue = { type: 'unsupported' };

function rangeContains(
  start: SheetCellCoord,
  end: SheetCellCoord,
  cell: SheetCellCoord
): boolean {
  return (
    cell.column >= start.column &&
    cell.column <= end.column &&
    cell.row >= start.row &&
    cell.row <= end.row
  );
}

class SheetEvaluator {
  private readonly parsed = new Map<string, FormulaNode | null>();
  private readonly memo = new Map<string, EvalValue>();
  private cycles: Set<string> | null = null;

  constructor(private readonly sheet: SheetWorksheetModel) {}

  private formulaNode(key: string): FormulaNode | null {
    if (this.parsed.has(key)) return this.parsed.get(key) ?? null;
    const source = Object.prototype.hasOwnProperty.call(this.sheet.cells, key)
      ? (this.sheet.cells[key] ?? '')
      : '';
    const node = parseSheetFormula(source);
    this.parsed.set(key, node);
    return node;
  }

  private getCycles(): Set<string> {
    if (this.cycles) return this.cycles;
    const formulas = new Map<string, SheetCellCoord>();
    for (const key of Object.keys(this.sheet.cells)) {
      const cell = parseCanonicalSheetKey(key);
      if (cell && isCellFormula(this.sheet, cell) && this.formulaNode(key)) {
        formulas.set(key, cell);
      }
    }

    const edges = new Map<string, string[]>();
    for (const key of formulas.keys()) {
      const node = this.formulaNode(key)!;
      const deps = new Set<string>();
      const visit = (n: FormulaNode): void => {
        switch (n.type) {
          case 'ref': {
            const refKey = formatCellA1(n.cell);
            if (formulas.has(refKey)) deps.add(refKey);
            break;
          }
          case 'range':
            for (const [fKey, fCell] of formulas.entries()) {
              if (rangeContains(n.start, n.end, fCell)) deps.add(fKey);
            }
            break;
          case 'unary':
            visit(n.operand);
            break;
          case 'binary':
            visit(n.left);
            visit(n.right);
            break;
          case 'call':
            for (const arg of n.args) visit(arg);
            break;
          case 'number':
          case 'text':
            break;
        }
      };
      visit(node);
      edges.set(key, Array.from(deps));
    }

    const cycles = new Set<string>();
    const indexMap = new Map<string, number>();
    const lowMap = new Map<string, number>();
    const stack: string[] = [];
    const onStack = new Set<string>();
    let nextIndex = 0;

    const connect = (key: string): void => {
      indexMap.set(key, nextIndex);
      lowMap.set(key, nextIndex);
      nextIndex += 1;
      stack.push(key);
      onStack.add(key);

      for (const target of edges.get(key) ?? []) {
        if (!indexMap.has(target)) {
          connect(target);
          lowMap.set(key, Math.min(lowMap.get(key)!, lowMap.get(target)!));
        } else if (onStack.has(target)) {
          lowMap.set(key, Math.min(lowMap.get(key)!, indexMap.get(target)!));
        }
      }

      if (lowMap.get(key) !== indexMap.get(key)) return;
      const component: string[] = [];
      let member: string;
      do {
        member = stack.pop()!;
        onStack.delete(member);
        component.push(member);
      } while (member !== key);

      if (component.length > 1 || (edges.get(key) ?? []).includes(key)) {
        for (const item of component) cycles.add(item);
      }
    };

    for (const key of formulas.keys()) {
      if (!indexMap.has(key)) connect(key);
    }

    this.cycles = cycles;
    return cycles;
  }

  valueOf(cell: SheetCellCoord): EvalValue {
    const key = formatCellA1(cell);
    const cached = this.memo.get(key);
    if (cached) return cached;

    const source = getCellSource(this.sheet, cell);
    let value: EvalValue;

    if (source.length === 0) {
      value = BLANK_VALUE;
    } else if (!isCellFormula(this.sheet, cell)) {
      value =
        !isCellLiteral(this.sheet, cell) && isCanonicalSheetNumber(source)
          ? { type: 'number', value: Number(source) }
          : { type: 'text', value: source };
    } else if (this.getCycles().has(key)) {
      value = { type: 'error', code: CIRCULAR_REFERENCE_ERROR };
    } else {
      const node = this.formulaNode(key);
      value = node ? this.evalNode(node) : UNSUPPORTED_VALUE;
    }

    this.memo.set(key, value);
    return value;
  }

  private evalNode(node: FormulaNode): EvalValue {
    switch (node.type) {
      case 'number':
        return { type: 'number', value: node.value };
      case 'text':
        return { type: 'text', value: node.value };
      case 'ref':
        return this.valueOf(node.cell);
      case 'range':
        return UNSUPPORTED_VALUE;
      case 'unary': {
        const coerced = this.numeric(this.evalNode(node.operand));
        if (coerced.type !== 'number') return coerced;
        return {
          type: 'number',
          value: node.negate ? -coerced.value : coerced.value,
        };
      }
      case 'binary':
        return this.evalBinary(node);
      case 'call':
        return this.evalCall(node);
    }
  }

  private numeric(value: EvalValue): EvalValue {
    if (value.type === 'blank') return { type: 'number', value: 0 };
    if (value.type === 'text') {
      if (PLAIN_NUMBER.test(value.value)) {
        const num = Number(value.value);
        return Number.isFinite(num)
          ? { type: 'number', value: num }
          : UNSUPPORTED_VALUE;
      }
      if (!HAS_DIGIT.test(value.value)) {
        return { type: 'error', code: VALUE_ERROR };
      }
      return UNSUPPORTED_VALUE;
    }
    return value;
  }

  private evalBinary(
    node: Extract<FormulaNode, { type: 'binary' }>
  ): EvalValue {
    const left = this.numeric(this.evalNode(node.left));
    if (left.type !== 'number') return left;
    const right = this.numeric(this.evalNode(node.right));
    if (right.type !== 'number') return right;

    const a = left.value;
    const b = right.value;
    let result: number;

    switch (node.op) {
      case '+':
        result = a + b;
        break;
      case '-':
        result = a - b;
        break;
      case '*':
        result = a * b;
        break;
      case '/':
        if (b === 0) return { type: 'error', code: DIVISION_BY_ZERO_ERROR };
        result = a / b;
        break;
      case '^':
        if (a === 0 && b <= 0) return UNSUPPORTED_VALUE;
        result = Math.pow(a, b);
        break;
    }

    return Number.isFinite(result)
      ? { type: 'number', value: result }
      : UNSUPPORTED_VALUE;
  }

  private evalCall(node: Extract<FormulaNode, { type: 'call' }>): EvalValue {
    const isCount = node.name === 'COUNT';
    const numbers: number[] = [];

    const collect = (
      value: EvalValue,
      referenced: boolean
    ): EvalValue | null => {
      switch (value.type) {
        case 'number':
          numbers.push(value.value);
          return null;
        case 'blank':
          return null;
        case 'text':
          if (referenced) return null;
          if (PLAIN_NUMBER.test(value.value)) {
            const num = Number(value.value);
            if (!Number.isFinite(num)) return UNSUPPORTED_VALUE;
            numbers.push(num);
            return null;
          }
          if (HAS_DIGIT.test(value.value)) return UNSUPPORTED_VALUE;
          return isCount ? null : { type: 'error', code: VALUE_ERROR };
        case 'error':
          return isCount ? null : value;
        case 'unsupported':
          return value;
      }
    };

    for (const arg of node.args) {
      if (arg.type === 'range' || arg.type === 'ref') {
        const start = arg.type === 'range' ? arg.start : arg.cell;
        const end = arg.type === 'range' ? arg.end : arg.cell;
        for (let row = start.row; row <= end.row; row += 1) {
          for (let column = start.column; column <= end.column; column += 1) {
            const stop = collect(this.valueOf({ column, row }), true);
            if (stop) return stop;
          }
        }
      } else {
        const stop = collect(this.evalNode(arg), false);
        if (stop) return stop;
      }
    }

    const sum = () => numbers.reduce((acc, v) => acc + v, 0);
    switch (node.name) {
      case 'SUM':
        return { type: 'number', value: sum() };
      case 'AVERAGE':
        return numbers.length === 0
          ? { type: 'error', code: DIVISION_BY_ZERO_ERROR }
          : { type: 'number', value: sum() / numbers.length };
      case 'MIN': {
        if (numbers.length === 0) return { type: 'number', value: 0 };
        let min = numbers[0]!;
        for (let i = 1; i < numbers.length; i += 1) {
          const v = numbers[i]!;
          if (v < min) min = v;
        }
        return { type: 'number', value: min };
      }
      case 'MAX': {
        if (numbers.length === 0) return { type: 'number', value: 0 };
        let max = numbers[0]!;
        for (let i = 1; i < numbers.length; i += 1) {
          const v = numbers[i]!;
          if (v > max) max = v;
        }
        return { type: 'number', value: max };
      }
      case 'COUNT':
        return { type: 'number', value: numbers.length };
      default:
        return UNSUPPORTED_VALUE;
    }
  }
}

export interface SheetFormulaEngine {
  readonly calculates: boolean;
  display(sheet: SheetWorksheetModel, cell: SheetCellCoord): SheetCellDisplay;
}

/**
 * Pure, lazy, memoized formula display engine for one workbook snapshot.
 * Never executes cell text as code and never mutates stored cell sources.
 */
export function createSheetFormulaEngine(
  workbook: SheetWorkbookModel
): SheetFormulaEngine {
  const calculates = webCalculatesWorkbook(workbook);
  const evaluators = new Map<string, SheetEvaluator>();

  return {
    calculates,
    display(
      sheet: SheetWorksheetModel,
      cell: SheetCellCoord
    ): SheetCellDisplay {
      const source = getCellSource(sheet, cell);
      if (source.length === 0) return EMPTY_CELL_DISPLAY;

      if (!isCellFormula(sheet, cell)) {
        return {
          kind:
            !isCellLiteral(sheet, cell) && isCanonicalSheetNumber(source)
              ? 'number'
              : 'text',
          text: source,
        };
      }

      const unsupported: SheetCellDisplay = {
        kind: 'unsupported',
        text: source,
      };
      if (!calculates) return unsupported;

      let evaluator = evaluators.get(sheet.id);
      if (!evaluator) {
        evaluator = new SheetEvaluator(sheet);
        evaluators.set(sheet.id, evaluator);
      }

      const val = evaluator.valueOf(cell);
      switch (val.type) {
        case 'number': {
          const text = formatSheetNumber(val.value);
          return text === null ? unsupported : { kind: 'number', text };
        }
        case 'text':
          return { kind: 'text', text: val.value };
        case 'error':
          return { kind: 'error', text: val.code };
        case 'blank':
        case 'unsupported':
          return unsupported;
      }
    },
  };
}
