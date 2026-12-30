import type { SheetCellCoord } from './editTypes';
import { parseSheetAddress } from './sheetAddress';
import { SHEET_FORMULA_LIMITS } from './sheetFormulaPolicy';

/** Safe subset of functions evaluated on mobile; all others show raw source. */
export const MOBILE_FORMULA_FUNCTIONS: ReadonlySet<string> = new Set([
  'SUM',
  'AVERAGE',
  'MIN',
  'MAX',
  'COUNT',
]);

const CELL_PATTERN = '\\$?[A-Za-z]{1,3}\\$?[1-9][0-9]*';
const WHITESPACE_RE = /[ \t]+/y;
const NUMBER_RE = /(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/y;
const NUMBER_TAIL_RE = /[A-Za-z0-9_.$:!%(]/;
const TEXT_RE = /"(?:[^"\r\n]|"")*"/y;
const FUNCTION_RE = /([A-Za-z][A-Za-z0-9.]*)\(/y;
const REFERENCE_RE = new RegExp(
  `(${CELL_PATTERN})(?::(${CELL_PATTERN}))?(?![A-Za-z0-9_.!(:$])`,
  'y'
);

export type FormulaNode =
  | { readonly type: 'number'; readonly value: number }
  | { readonly type: 'text'; readonly value: string }
  | { readonly type: 'ref'; readonly cell: SheetCellCoord }
  | {
      readonly type: 'range';
      readonly start: SheetCellCoord;
      readonly end: SheetCellCoord;
    }
  | {
      readonly type: 'unary';
      readonly negate: boolean;
      readonly operand: FormulaNode;
    }
  | {
      readonly type: 'binary';
      readonly op: '+' | '-' | '*' | '/' | '^';
      readonly left: FormulaNode;
      readonly right: FormulaNode;
    }
  | {
      readonly type: 'call';
      readonly name: string;
      readonly args: readonly FormulaNode[];
    };

type TokenKind =
  | 'number'
  | 'text'
  | 'ref'
  | 'range'
  | 'function'
  | 'op'
  | 'open'
  | 'close'
  | 'comma';

interface Token {
  readonly kind: TokenKind;
  readonly text: string;
  readonly cells?: readonly SheetCellCoord[];
}

function matchAt(
  regex: RegExp,
  input: string,
  offset: number
): RegExpExecArray | null {
  regex.lastIndex = offset;
  return regex.exec(input);
}

function parseBoundedRefCell(text: string): SheetCellCoord | null {
  const cell = parseSheetAddress(text)?.cell;
  if (
    !cell ||
    cell.row >= SHEET_FORMULA_LIMITS.rows ||
    cell.column >= SHEET_FORMULA_LIMITS.columns
  ) {
    return null;
  }
  return cell;
}

function tokenizeFormulaBody(body: string): Token[] | null {
  const tokens: Token[] = [];
  let offset = 0;

  while (offset < body.length) {
    const ws = matchAt(WHITESPACE_RE, body, offset);
    if (ws) {
      offset = WHITESPACE_RE.lastIndex;
      continue;
    }

    const ch = body[offset] ?? '';
    const textMatch = matchAt(TEXT_RE, body, offset);
    if (textMatch) {
      const raw = textMatch[0];
      tokens.push({
        kind: 'text',
        text: raw.slice(1, -1).replace(/""/g, '"'),
      });
      offset = TEXT_RE.lastIndex;
      continue;
    }

    const fnMatch = matchAt(FUNCTION_RE, body, offset);
    if (fnMatch?.[1]) {
      tokens.push({ kind: 'function', text: fnMatch[1].toUpperCase() });
      tokens.push({ kind: 'open', text: '(' });
      offset = FUNCTION_RE.lastIndex;
      continue;
    }

    const refMatch = matchAt(REFERENCE_RE, body, offset);
    if (refMatch?.[1]) {
      const first = parseBoundedRefCell(refMatch[1]);
      if (!first) return null;
      const secondRaw = refMatch[2];
      if (secondRaw === undefined) {
        tokens.push({ kind: 'ref', text: refMatch[0], cells: [first] });
      } else {
        const last = parseBoundedRefCell(secondRaw);
        if (!last) return null;
        tokens.push({
          kind: 'range',
          text: refMatch[0],
          cells: [first, last],
        });
      }
      offset = REFERENCE_RE.lastIndex;
      continue;
    }

    const numMatch = matchAt(NUMBER_RE, body, offset);
    if (numMatch) {
      const nextChar = body[NUMBER_RE.lastIndex] ?? '';
      if (nextChar !== '' && NUMBER_TAIL_RE.test(nextChar)) return null;
      tokens.push({ kind: 'number', text: numMatch[0] });
      offset = NUMBER_RE.lastIndex;
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      tokens.push({ kind: 'op', text: ch });
      offset += 1;
      continue;
    }

    if (ch === '(' || ch === ')' || ch === ',') {
      tokens.push({
        kind: ch === '(' ? 'open' : ch === ')' ? 'close' : 'comma',
        text: ch,
      });
      offset += 1;
      continue;
    }

    return null;
  }

  return tokens;
}

class FormulaParser {
  private index = 0;

  constructor(private readonly tokens: readonly Token[]) {}

  get done(): boolean {
    return this.index === this.tokens.length;
  }

  private get peek(): Token | null {
    return this.done ? null : (this.tokens[this.index] ?? null);
  }

  private scalar(node: FormulaNode | null): FormulaNode | null {
    return node?.type === 'range' ? null : node;
  }

  expression(): FormulaNode | null {
    let left = this.term();
    while (left !== null) {
      const op = this.peek;
      if (op?.kind !== 'op' || (op.text !== '+' && op.text !== '-')) break;
      if (left.type === 'range') return null;
      this.index += 1;
      const right = this.scalar(this.term());
      if (!right) return null;
      left = { type: 'binary', op: op.text, left, right };
    }
    return left;
  }

  private term(): FormulaNode | null {
    let left = this.power();
    while (left !== null) {
      const op = this.peek;
      if (op?.kind !== 'op' || (op.text !== '*' && op.text !== '/')) break;
      this.index += 1;
      const right = this.scalar(this.power());
      if (!this.scalar(left) || !right) return null;
      left = { type: 'binary', op: op.text, left, right };
    }
    return left;
  }

  private power(): FormulaNode | null {
    const base = this.unary();
    if (!base) return null;
    const op = this.peek;
    if (op?.kind !== 'op' || op.text !== '^') return base;
    this.index += 1;
    const exponent = this.scalar(this.unary());
    if (!this.scalar(base) || !exponent || base.type === 'unary') return null;
    if (this.peek?.kind === 'op' && this.peek.text === '^') return null;
    return { type: 'binary', op: '^', left: base, right: exponent };
  }

  private unary(): FormulaNode | null {
    const token = this.peek;
    if (token?.kind === 'op' && (token.text === '-' || token.text === '+')) {
      this.index += 1;
      const operand = this.scalar(this.unary());
      if (!operand) return null;
      return { type: 'unary', negate: token.text === '-', operand };
    }
    return this.primary();
  }

  private primary(): FormulaNode | null {
    const token = this.peek;
    if (!token) return null;
    this.index += 1;

    switch (token.kind) {
      case 'number': {
        const value = Number(token.text);
        return Number.isFinite(value) ? { type: 'number', value } : null;
      }
      case 'text':
        return { type: 'text', value: token.text };
      case 'ref':
        return token.cells?.[0] ? { type: 'ref', cell: token.cells[0] } : null;
      case 'range': {
        const a = token.cells?.[0];
        const b = token.cells?.[1];
        if (!a || !b) return null;
        return {
          type: 'range',
          start: {
            column: Math.min(a.column, b.column),
            row: Math.min(a.row, b.row),
          },
          end: {
            column: Math.max(a.column, b.column),
            row: Math.max(a.row, b.row),
          },
        };
      }
      case 'open': {
        const inner = this.scalar(this.expression());
        if (!inner || this.peek?.kind !== 'close') return null;
        this.index += 1;
        return inner;
      }
      case 'function':
        return this.call(token.text);
      default:
        return null;
    }
  }

  private call(name: string): FormulaNode | null {
    if (!MOBILE_FORMULA_FUNCTIONS.has(name)) return null;
    this.index += 1;
    const args: FormulaNode[] = [];
    while (true) {
      const arg = this.expression();
      if (!arg) return null;
      args.push(arg);
      const next = this.peek;
      this.index += 1;
      if (next?.kind === 'close') break;
      if (next?.kind !== 'comma') return null;
    }
    return { type: 'call', name, args };
  }
}

/** Parses `=...` into a pure AST for the safe mobile subset, or null otherwise. */
export function parseSheetFormula(source: string): FormulaNode | null {
  if (
    !source.startsWith('=') ||
    source.length > SHEET_FORMULA_LIMITS.formulaLength
  ) {
    return null;
  }
  const tokens = tokenizeFormulaBody(source.slice(1));
  if (!tokens || tokens.length === 0) return null;
  const parser = new FormulaParser(tokens);
  const node = parser.expression();
  if (!node || !parser.done || node.type === 'range') return null;
  return node;
}
