import 'server-only';

import {
  createFormulaTokenizer,
  FORMULA_FUNCTIONS,
} from '@tuturuuu/office-sheets-core/formula-policy';
import { parseAddress } from '@tuturuuu/office-sheets-core/grid';
import { APPROVED_FORMULA_LIMITS, type SheetsFormulaBounds } from './contracts';

export const APPROVED_FORMULA_FUNCTIONS: ReadonlySet<string> = new Set(
  FORMULA_FUNCTIONS
);

type TokenKind =
  | 'start'
  | 'open'
  | 'close'
  | 'comma'
  | 'operator'
  | 'postfix'
  | 'operand'
  | 'function';

export type FormulaValidationResult =
  | {
      readonly valid: true;
      readonly source: string;
      readonly functions: readonly string[];
      readonly referenceCount: number;
      readonly referenceCost: number;
    }
  | {
      readonly valid: false;
      readonly reason: string;
    };

function resolveSheetBounds(bounds?: SheetsFormulaBounds) {
  const maxRows =
    bounds &&
    Number.isSafeInteger(bounds.rowCount) &&
    bounds.rowCount >= 1 &&
    bounds.rowCount <= APPROVED_FORMULA_LIMITS.rows
      ? bounds.rowCount
      : APPROVED_FORMULA_LIMITS.rows;
  const maxColumns =
    bounds &&
    Number.isSafeInteger(bounds.columnCount) &&
    bounds.columnCount >= 1 &&
    bounds.columnCount <= APPROVED_FORMULA_LIMITS.columns
      ? bounds.columnCount
      : APPROVED_FORMULA_LIMITS.columns;
  return { maxRows, maxColumns };
}

/**
 * Validate a candidate formula against the approved Sheets grammar and bounds
 * without invoking Univer or evaluating cell values.
 */
export function validateFormulaSource(
  rawSource: string,
  bounds?: SheetsFormulaBounds
): FormulaValidationResult {
  if (typeof rawSource !== 'string') {
    return { valid: false, reason: 'Formula source must be a string' };
  }
  const source = rawSource.trim();
  if (
    !source.startsWith('=') ||
    source.length > APPROVED_FORMULA_LIMITS.formulaLength ||
    !source.slice(1).trim()
  ) {
    return {
      valid: false,
      reason: 'Expected a bounded formula beginning with =',
    };
  }

  const { maxRows, maxColumns } = resolveSheetBounds(bounds);
  const usedFunctions: string[] = [];
  const seenFunctions = new Set<string>();
  let offset = 1;
  let parenDepth = 0;
  let referenceCount = 0;
  let referenceCost = 0;
  let lastKind: TokenKind = 'start';
  let lastOperator = '';

  const token = createFormulaTokenizer();
  while (offset < source.length) {
    token.lastIndex = offset;
    const match = token.exec(source);
    if (!match) {
      return { valid: false, reason: 'Unsupported formula syntax' };
    }
    offset = token.lastIndex;

    const [rawToken, functionName, start, end] = match;
    if (/^[ \t]+$/.test(rawToken)) {
      continue;
    }

    if (functionName) {
      const upper = functionName.toUpperCase();
      if (!APPROVED_FORMULA_FUNCTIONS.has(upper)) {
        return { valid: false, reason: 'Unsupported formula function' };
      }
      if (
        lastKind === 'operand' ||
        lastKind === 'close' ||
        lastKind === 'postfix'
      ) {
        return {
          valid: false,
          reason: 'Missing operator before function call',
        };
      }
      if (!seenFunctions.has(upper)) {
        seenFunctions.add(upper);
        usedFunctions.push(upper);
      }
      lastKind = 'function';
      continue;
    }

    if (start) {
      if (
        lastKind === 'operand' ||
        lastKind === 'close' ||
        lastKind === 'postfix'
      ) {
        return { valid: false, reason: 'Missing operator before reference' };
      }
      const first = parseAddress(start);
      const last = end ? parseAddress(end) : first;
      if (
        !first ||
        !last ||
        Math.max(first.row, last.row) >= maxRows ||
        Math.max(first.column, last.column) >= maxColumns
      ) {
        return {
          valid: false,
          reason: 'Formula reference exceeds sheet bounds',
        };
      }
      const area =
        (Math.abs(first.row - last.row) + 1) *
        (Math.abs(first.column - last.column) + 1);
      if (area > APPROVED_FORMULA_LIMITS.rangeCells) {
        return { valid: false, reason: 'Formula range exceeds cell limit' };
      }
      referenceCost += area;
      if (referenceCost > APPROVED_FORMULA_LIMITS.referencedCells) {
        return {
          valid: false,
          reason: 'Formula exceeds total referenced cell limit',
        };
      }
      referenceCount += 1;
      lastKind = 'operand';
      continue;
    }

    if (rawToken === '(') {
      if (
        lastKind === 'operand' ||
        lastKind === 'close' ||
        lastKind === 'postfix'
      ) {
        return { valid: false, reason: 'Missing operator before group' };
      }
      parenDepth += 1;
      lastKind = 'open';
      continue;
    }

    if (rawToken === ')') {
      if (
        parenDepth === 0 ||
        lastKind === 'open' ||
        lastKind === 'comma' ||
        lastKind === 'operator' ||
        lastKind === 'start'
      ) {
        return { valid: false, reason: 'Unbalanced or empty parentheses' };
      }
      parenDepth -= 1;
      lastKind = 'close';
      continue;
    }

    if (rawToken === ',') {
      if (
        parenDepth === 0 ||
        lastKind === 'open' ||
        lastKind === 'comma' ||
        lastKind === 'operator' ||
        lastKind === 'start'
      ) {
        return { valid: false, reason: 'Unexpected argument separator' };
      }
      lastKind = 'comma';
      continue;
    }

    if (rawToken === '%') {
      if (lastKind !== 'operand' && lastKind !== 'close') {
        return { valid: false, reason: 'Unexpected percentage operator' };
      }
      lastKind = 'postfix';
      continue;
    }

    if (/^[+*/^=<>-]$/.test(rawToken)) {
      const binaryOnly = /^[*/^=<>]$/.test(rawToken);
      if (
        binaryOnly &&
        (lastKind === 'start' || lastKind === 'open' || lastKind === 'comma')
      ) {
        return { valid: false, reason: 'Unexpected binary operator' };
      }
      if (binaryOnly && lastKind === 'operator') {
        const validComparisonPair =
          (lastOperator === '<' && (rawToken === '>' || rawToken === '=')) ||
          (lastOperator === '>' && rawToken === '=');
        if (!validComparisonPair) {
          return { valid: false, reason: 'Unexpected binary operator' };
        }
      }
      lastKind = 'operator';
      lastOperator = rawToken;
      continue;
    }

    if (
      lastKind === 'operand' ||
      lastKind === 'close' ||
      lastKind === 'postfix'
    ) {
      return { valid: false, reason: 'Missing operator before literal' };
    }
    lastKind = 'operand';
  }

  if (parenDepth !== 0) {
    return { valid: false, reason: 'Unclosed parentheses in formula' };
  }
  if (lastKind === 'operator' || lastKind === 'comma' || lastKind === 'open') {
    return { valid: false, reason: 'Incomplete formula expression' };
  }

  return {
    valid: true,
    source,
    functions: usedFunctions,
    referenceCount,
    referenceCost,
  };
}
