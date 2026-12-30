import type {
  ExchangeRate,
  FinancePeriod,
  FinanceTransaction,
} from '../../logic/finance/types';
import type { TransactionFilterKind } from './types';

export const ALL_WALLETS_REPORT_VALUE = '__all__';

export type FinanceReportPeriodKind = 'week' | 'month' | 'year';

export interface FinanceReportWallet {
  readonly id: string;
  readonly name: string;
  readonly currency: string | null;
  readonly reportOptIn: boolean | null;
}

export interface FinanceReportLoadParams {
  readonly walletId: string | null;
  readonly walletIds: readonly string[];
  readonly period: FinancePeriod;
}

export interface FinanceReportCategoryTotal {
  readonly id: string | null;
  readonly name: string | null;
  readonly currency: string;
  /** Positive exact decimal magnitude. */
  readonly amount: string;
  /** Exact minor units (>= 0n). */
  readonly minor: bigint;
}

export interface FinanceReportBucketBar {
  readonly index: number;
  readonly label: string;
  readonly income: string;
  readonly expense: string;
  readonly incomeMinor: bigint;
  readonly expenseMinor: bigint;
  /** Exact integer percentage (0..100) relative to the period peak. */
  readonly incomePercent: number;
  /** Exact integer percentage (0..100) relative to the period peak. */
  readonly expensePercent: number;
}

export interface FinanceReportMovementPoint {
  readonly key: string;
  readonly label: string;
  /** Signed exact decimal cumulative movement at this bucket. */
  readonly value: string;
  readonly minor: bigint;
  /** Exact integer percentage (0..100) scaled across the movement range. */
  readonly ratioPercent: number;
}

export interface FinanceWalletReportModel {
  readonly currency: string;
  /** True when at least one included row was converted from another currency. */
  readonly converted: boolean;
  readonly hasRows: boolean;
  /** Total income as non-negative exact decimal string. */
  readonly income: string;
  /** Total expense as non-negative exact decimal magnitude string. */
  readonly expense: string;
  /** Signed net flow (income - expense) as exact decimal string. */
  readonly net: string;
  readonly incomeMinor: bigint;
  readonly expenseMinor: bigint;
  readonly netMinor: bigint;
  readonly buckets: readonly FinanceReportBucketBar[];
  readonly movement: readonly FinanceReportMovementPoint[];
  readonly incomeCategories: readonly FinanceReportCategoryTotal[];
  readonly expenseCategories: readonly FinanceReportCategoryTotal[];
  /** Number of rows excluded because their currency differed from the report currency and was not converted. */
  readonly excludedOtherCurrencyCount: number;
  readonly excludedOtherCurrencyCurrencies: readonly string[];
}

export type FinanceWalletReportResult =
  | { readonly kind: 'ready'; readonly report: FinanceWalletReportModel }
  | {
      readonly kind: 'missing-rates';
      readonly missingCurrencies: readonly string[];
      readonly excludedCount: number;
    };

export interface BuildFinanceReportOptions {
  readonly period: FinancePeriod;
  readonly transactions: readonly FinanceTransaction[];
  readonly selectedWallet: FinanceReportWallet | null;
  readonly reportWallets: readonly FinanceReportWallet[];
  readonly workspaceCurrency: string;
  readonly exchangeRates: readonly ExchangeRate[];
  readonly timeZone: string;
}

export const TRANSACTION_EXPORT_COLUMNS = [
  'taken_at',
  'amount',
  'transaction_type',
  'description',
  'wallet',
  'category',
  'tags',
  'report_opt_in',
  'created_at',
  'creator_name',
  'creator_email',
  'invoice_for_name',
  'invoice_for_email',
  'currency',
] as const;

export type FinanceExportColumn = (typeof TRANSACTION_EXPORT_COLUMNS)[number];

export type FinanceExportCellValue =
  | string
  | number
  | boolean
  | null
  | undefined;

export interface FinanceExportRow {
  readonly taken_at?: string | null;
  /** Exact decimal string or finite number; exported as numeric without formula prefix. */
  readonly amount?: string | number | null;
  readonly transaction_type?: string | null;
  readonly description?: string | null;
  readonly wallet?: string | null;
  readonly category?: string | null;
  readonly tags?: string | null;
  readonly report_opt_in?: boolean | string | null;
  readonly created_at?: string | null;
  readonly creator_name?: string | null;
  readonly creator_email?: string | null;
  readonly invoice_for_name?: string | null;
  readonly invoice_for_email?: string | null;
  readonly currency?: string | null;
}

export interface FinanceExportFile {
  readonly fileName: string;
  readonly mimeType: 'text/csv';
  /** Raw CSV without BOM (matches Flutter repository output). */
  readonly content: string;
  /** UTF-8 BOM-prefixed CSV used when sharing or saving for spreadsheets. */
  readonly contentWithBom: string;
  readonly rowCount: number;
}

export type FinanceExportErrorCode =
  | 'transfer-unsupported'
  | 'currency-required'
  | 'size-limit';

export type FinanceExportFilterKind = TransactionFilterKind;

export type MoneyLoverDelimiter = '\t' | ',' | ';';

export interface FinancePickedFile {
  readonly name: string;
  readonly content: string;
  readonly byteLength?: number;
}

export interface FinanceImportWalletRef {
  readonly id: string;
  readonly name: string;
  readonly currency: string | null;
}

export type MoneyLoverRowErrorReason =
  | 'columns'
  | 'date'
  | 'category'
  | 'amount'
  | 'currency'
  | 'wallet'
  | 'wallet-mismatch';

export interface MoneyLoverRowError {
  /** 1-based line number in the imported file (header is row 1; first data row is row 2). */
  readonly rowNumber: number;
  readonly reason: MoneyLoverRowErrorReason;
}

export type MoneyLoverFileError =
  | 'too-large'
  | 'too-many-rows'
  | 'invalid-header'
  | 'malformed-quotes'
  | 'empty';

/** Exact 7-field JSON-serializable row accepted by the Money Lover import endpoint (no BigInt). */
export interface MoneyLoverImportRowPayload {
  readonly id: string;
  readonly date: string;
  readonly category: string;
  /** Canonical signed decimal string parsed via the shared exact money parser. */
  readonly amount: string;
  readonly currency: string;
  readonly note: string;
  readonly wallet: string;
}

export interface MoneyLoverParsedRow extends MoneyLoverImportRowPayload {
  /** 1-based line number in the imported file. */
  readonly rowNumber: number;
  readonly minor: bigint;
}

export interface MoneyLoverCurrencySummary {
  readonly currency: string;
  readonly rowCount: number;
  /** Exact signed net amount for this currency only (never mixes currencies). */
  readonly netAmount: string;
  readonly netMinor: bigint;
}

export interface MoneyLoverParseResult {
  readonly fileError: MoneyLoverFileError | null;
  readonly validRows: readonly MoneyLoverParsedRow[];
  readonly invalidRows: readonly MoneyLoverRowError[];
  readonly hasWalletMismatch: boolean;
  readonly totalsByCurrency: readonly MoneyLoverCurrencySummary[];
}

export interface FinanceImportFailedRow {
  readonly rowNumber: number;
  readonly reason?: string | null;
}

export interface FinanceImportOutcome {
  readonly imported: number;
  readonly total: number;
  readonly errors: number;
  /** Exact 1-based file row numbers that were saved. */
  readonly savedRowNumbers?: readonly number[];
  /** Exact 1-based file row numbers that failed to save. */
  readonly failedRows?: readonly FinanceImportFailedRow[];
}
