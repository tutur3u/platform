// Matches apps/mobile/lib/features/finance/view/transaction_detail_sheet_edit_dialog_logic.dart, budget_form_page.dart, widgets/wallet_dialog.dart, view/transaction_categories_page.dart

import { normalizeHexColor } from '../shared/json';
import { compareCalendarDates, type CalendarDate } from '../shared/zonedTime';
import {
  convertCurrencyToMinor,
  currencyFractionDigits,
  minorToDecimalString,
  isAmbiguousAmount,
  normalizeAmountInput,
  parseAmountInputToMinor,
  parseDecimalToMinor,
} from './decimal';
import type { ExchangeRate, FinanceBudgetPeriod, WalletType } from './types';

/** Translation keys verified in apps/mobile/lib/l10n/arb/app_en.arb. */
export type FinanceValidationKey =
  | 'financeSelectWalletAndDestinationFirst'
  | 'financeWalletsMustBeDifferent'
  | 'financeSelectWalletAndCategoryFirst'
  | 'financeInvalidAmount'
  | 'financeInvalidDestinationAmount'
  | 'financeWalletNameRequired'
  | 'financeWalletDescriptionTooLong'
  | 'financeWalletCreditLimitRequired'
  | 'financeWalletDateRequired'
  | 'financeBudgetNameRequired'
  | 'financeBudgetAmountRequired'
  | 'financeBudgetEndAfterStart'
  | 'financeCategoryNameRequired'
  | 'financeTagNameRequired'
  | 'financeInvalidColor';

export interface TransactionFormInput {
  readonly isTransfer: boolean;
  readonly walletId: string | null;
  readonly destinationWalletId: string | null;
  readonly categoryId: string | null;
  readonly amountText: string;
  readonly destinationAmountText: string;
  readonly sourceCurrency: string;
  readonly destinationCurrency: string;
  readonly isDestinationOverridden: boolean;
  readonly exchangeRates: readonly ExchangeRate[];
  readonly decimalSeparator?: string;
  readonly groupingSeparator?: string;
}

export type TransactionFormValidationResult =
  | {
      readonly ok: true;
      readonly sourceAmountMinor: bigint;
      readonly sourceAmount: string;
      readonly destinationAmountMinor: bigint | null;
      readonly destinationAmount: string | null;
    }
  | {
      readonly ok: false;
      readonly errorKey: FinanceValidationKey;
    };

/**
 * Validates a transaction or transfer form and auto-fills cross-currency
 * destination amounts when not manually overridden.
 */
export function validateTransactionForm(
  input: TransactionFormInput
): TransactionFormValidationResult {
  const decSep = input.decimalSeparator ?? '.';
  const grpSep = input.groupingSeparator ?? ',';

  if (input.isTransfer) {
    if (input.walletId === null || input.destinationWalletId === null) {
      return { ok: false, errorKey: 'financeSelectWalletAndDestinationFirst' };
    }
    if (input.walletId === input.destinationWalletId) {
      return { ok: false, errorKey: 'financeWalletsMustBeDifferent' };
    }
  } else if (input.walletId === null || input.categoryId === null) {
    return { ok: false, errorKey: 'financeSelectWalletAndCategoryFirst' };
  }

  const sourceMinor = parseAmountInputToMinor(
    input.amountText,
    input.sourceCurrency,
    decSep,
    grpSep
  );
  if (sourceMinor === null || sourceMinor <= 0n) {
    return { ok: false, errorKey: 'financeInvalidAmount' };
  }

  const sourceScale = currencyFractionDigits(input.sourceCurrency);
  const sourceAmount = minorToDecimalString(sourceMinor, sourceScale);

  const isCrossCurrency =
    input.isTransfer &&
    input.sourceCurrency.trim().toUpperCase() !==
      input.destinationCurrency.trim().toUpperCase();

  if (!isCrossCurrency) {
    return {
      ok: true,
      sourceAmountMinor: sourceMinor,
      sourceAmount,
      destinationAmountMinor: null,
      destinationAmount: null,
    };
  }

  const destScale = currencyFractionDigits(input.destinationCurrency);
  let destMinor = parseAmountInputToMinor(
    input.destinationAmountText,
    input.destinationCurrency,
    decSep,
    grpSep
  );

  if (destMinor === null || destMinor <= 0n) {
    const autoConverted = convertCurrencyToMinor(
      sourceAmount,
      input.sourceCurrency,
      input.destinationCurrency,
      input.exchangeRates
    );
    if (autoConverted !== null && autoConverted > 0n) {
      destMinor = autoConverted;
    }
  }

  if (destMinor === null || destMinor <= 0n) {
    return { ok: false, errorKey: 'financeInvalidDestinationAmount' };
  }

  return {
    ok: true,
    sourceAmountMinor: sourceMinor,
    sourceAmount,
    destinationAmountMinor: destMinor,
    destinationAmount: minorToDecimalString(destMinor, destScale),
  };
}

/**
 * Computes auto-filled destination amount for a cross-currency transfer when
 * the user has not manually overridden the destination field.
 */
export function computeAutoFillDestinationAmount(input: {
  readonly isTransfer: boolean;
  readonly isDestinationOverridden: boolean;
  readonly sourceAmountText: string;
  readonly sourceCurrency: string;
  readonly destinationCurrency: string;
  readonly exchangeRates: readonly ExchangeRate[];
  readonly decimalSeparator?: string;
  readonly groupingSeparator?: string;
}): string | null {
  if (!input.isTransfer || input.isDestinationOverridden) return null;
  if (
    input.sourceCurrency.trim().toUpperCase() ===
    input.destinationCurrency.trim().toUpperCase()
  ) {
    return null;
  }
  const sourceMinor = parseAmountInputToMinor(
    input.sourceAmountText,
    input.sourceCurrency,
    input.decimalSeparator ?? '.',
    input.groupingSeparator ?? ','
  );
  if (sourceMinor === null || sourceMinor <= 0n) return null;
  const sourceDecimal = minorToDecimalString(
    sourceMinor,
    currencyFractionDigits(input.sourceCurrency)
  );
  const destMinor = convertCurrencyToMinor(
    sourceDecimal,
    input.sourceCurrency,
    input.destinationCurrency,
    input.exchangeRates
  );
  if (destMinor === null || destMinor <= 0n) return null;
  return minorToDecimalString(
    destMinor,
    currencyFractionDigits(input.destinationCurrency)
  );
}

export interface WalletFormInput {
  readonly name: string;
  readonly description: string;
  readonly type: WalletType;
  readonly limitText: string;
  readonly statementDateText: string;
  readonly paymentDateText: string;
  readonly currencyCode?: string;
  readonly decimalSeparator?: string;
  readonly groupingSeparator?: string;
}

export interface WalletFormErrors {
  readonly name: FinanceValidationKey | null;
  readonly description: FinanceValidationKey | null;
  readonly limit: FinanceValidationKey | null;
  readonly statementDate: FinanceValidationKey | null;
  readonly paymentDate: FinanceValidationKey | null;
}

function validateCreditDay(raw: string): FinanceValidationKey | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 'financeWalletDateRequired';
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 31) {
    return 'financeWalletDateRequired';
  }
  return null;
}

/** Validates wallet create/edit form fields, enforcing credit card constraints when `type === 'CREDIT'`. */
export function validateWalletForm(input: WalletFormInput): WalletFormErrors {
  const name: FinanceValidationKey | null =
    input.name.trim().length === 0 ? 'financeWalletNameRequired' : null;
  const description: FinanceValidationKey | null =
    input.description.length > 500 ? 'financeWalletDescriptionTooLong' : null;

  if (input.type !== 'CREDIT') {
    return {
      name,
      description,
      limit: null,
      statementDate: null,
      paymentDate: null,
    };
  }

  const currency = input.currencyCode ?? 'USD';
  const decSep = input.decimalSeparator ?? '.';
  const grpSep = input.groupingSeparator ?? (decSep === ',' ? '.' : ',');
  const trimmedLimit = input.limitText.trim();
  const parsedLimit =
    trimmedLimit.length === 0 || /[+\-*/]/.test(trimmedLimit)
      ? null
      : parseAmountInputToMinor(trimmedLimit, currency, decSep, grpSep);
  const limit: FinanceValidationKey | null =
    parsedLimit === null || parsedLimit <= 0n
      ? 'financeWalletCreditLimitRequired'
      : null;

  return {
    name,
    description,
    limit,
    statementDate: validateCreditDay(input.statementDateText),
    paymentDate: validateCreditDay(input.paymentDateText),
  };
}

export interface BudgetFormInput {
  /** Decimals of the budget's currency; 2 when left out. */
  readonly fractionDigits?: number;
  readonly name: string;
  readonly amountText: string;
  readonly period: FinanceBudgetPeriod;
  readonly startDate: CalendarDate;
  readonly endDate: CalendarDate | null;
  readonly decimalSeparator?: string;
}

export interface BudgetFormErrors {
  readonly name: FinanceValidationKey | null;
  readonly amount: FinanceValidationKey | null;
  readonly endDate: FinanceValidationKey | null;
}

/** Parses a budget limit string ignoring whitespace and grouping separators. */
export function parseBudgetAmountInput(
  raw: string,
  decimalSeparator = '.',
  fractionDigits = 2
): string | null {
  const grouping = decimalSeparator === ',' ? '.' : ',';
  const normalized = normalizeAmountInput(
    raw,
    decimalSeparator,
    grouping,
    fractionDigits
  );
  if (normalized.length === 0 || !/^[+-]?\d+(?:\.\d+)?$/.test(normalized)) {
    return null;
  }
  if (isAmbiguousAmount(normalized, fractionDigits)) return null;
  const minor = parseDecimalToMinor(normalized, fractionDigits);
  if (minor === null || minor <= 0n) return null;
  return normalized;
}

/** Validates budget create/edit form fields. */
export function validateBudgetForm(input: BudgetFormInput): BudgetFormErrors {
  const name: FinanceValidationKey | null =
    input.name.trim().length === 0 ? 'financeBudgetNameRequired' : null;
  const amount: FinanceValidationKey | null =
    parseBudgetAmountInput(
      input.amountText,
      input.decimalSeparator ?? '.',
      input.fractionDigits
    ) === null
      ? 'financeBudgetAmountRequired'
      : null;
  const endDate: FinanceValidationKey | null =
    input.period === 'custom' &&
    (input.endDate === null ||
      compareCalendarDates(input.endDate, input.startDate) < 0)
      ? 'financeBudgetEndAfterStart'
      : null;

  return { name, amount, endDate };
}

export function validateCategoryForm(input: { readonly name: string }): {
  readonly name: FinanceValidationKey | null;
} {
  return {
    name: input.name.trim().length === 0 ? 'financeCategoryNameRequired' : null,
  };
}

export function validateTagForm(input: {
  readonly name: string;
  readonly color: string;
}): {
  readonly name: FinanceValidationKey | null;
  readonly color: FinanceValidationKey | null;
} {
  return {
    name: input.name.trim().length === 0 ? 'financeTagNameRequired' : null,
    color:
      normalizeHexColor(input.color) === null ? 'financeInvalidColor' : null,
  };
}
