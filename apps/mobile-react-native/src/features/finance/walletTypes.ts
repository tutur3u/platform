import type { IconName } from '../../ui';
import type { WalletType } from './types';

export interface SupportedCurrencyOption {
  readonly code: string;
  readonly name: string;
}

export type WalletImageCategory = 'bank' | 'mobile';

export interface WalletImageOption {
  readonly id: string;
  readonly name: string;
  readonly category: WalletImageCategory;
  readonly imageSrc: string;
}

export interface WalletIconOption {
  /** Exact PostgreSQL `public.platform_icon` enum value sent to the server. */
  readonly key: string;
  /** Ionicons glyph rendered in React Native. */
  readonly iconName: IconName;
  readonly label: string;
}

/**
 * Editable wallet snapshot passed into `WalletFormSheet`.
 * Preserves server fields the form does not display so edits never drop them.
 */
export interface WalletEditableRecord {
  readonly id: string;
  readonly name: string;
  readonly description?: string | null;
  readonly type: WalletType;
  readonly currency: string;
  /** Exact server decimal string (never sent back by the wallet form). */
  readonly balance?: string | null;
  readonly icon?: string | null;
  readonly imageSrc?: string | null;
  /** Exact server decimal string for credit limit. */
  readonly creditLimit?: string | null;
  readonly statementDate?: number | null;
  readonly paymentDate?: number | null;
  readonly reportOptIn?: boolean | null;
  readonly archivedAt?: string | null;
  readonly isBalanceHidden?: boolean;
  /** Any additional unshown server fields preserved across edits. */
  readonly preservedFields?: Readonly<Record<string, unknown>>;
}

export interface WalletFormDraft {
  name: string;
  description: string;
  type: WalletType;
  currency: string;
  icon: string | null;
  imageSrc: string | null;
  limit: string;
  statementDate: string;
  paymentDate: string;
}

export interface WalletSavePayload {
  readonly name: string;
  readonly description: string | null;
  readonly type: WalletType;
  readonly currency: string;
  readonly icon: string | null;
  readonly imageSrc: string | null;
  /** Exact canonical decimal string for CREDIT wallets; null for STANDARD. */
  readonly limit: string | null;
  readonly statementDate: number | null;
  readonly paymentDate: number | null;
  /** Included only when the wallet record carries an explicit boolean. */
  readonly reportOptIn?: boolean;
}

export interface WalletFieldErrors {
  name: string | null;
  description: string | null;
  currency: string | null;
  limit: string | null;
  statementDate: string | null;
  paymentDate: string | null;
  form: string | null;
}

export type WalletDeleteErrorCode =
  | 'WALLET_HAS_TRANSFERS'
  | 'WALLET_HAS_INVOICES'
  | 'WALLET_HAS_DEBT_PAYMENTS'
  | 'WALLET_HAS_SEPAY_EVENTS'
  | 'WALLET_IN_USE'
  | 'WALLET_HAS_TRANSACTIONS'
  | 'DELETE_CHECK_FAILED';

export type WalletCreditAction = 'charge' | 'payment' | 'refund';

export interface WalletCreditSummaryData {
  readonly currency: string;
  /** Exact decimal strings from server (no floating-point arithmetic). */
  readonly limit: string;
  readonly available: string;
  readonly outstanding: string;
  readonly statementBalance: string;
  readonly activity: string;
  /** Utilization percentage (0..100+); hidden when amounts are hidden. */
  readonly utilizationPercent: number;
  readonly nextStatementDateLabel: string;
  readonly nextPaymentDateLabel: string;
  /** Marks figures as estimates when converted or approximated. */
  readonly isEstimate?: boolean;
}

export type WalletInterestProvider = 'momo' | 'zalopay';
export type WalletInterestTier = 'standard' | 'gold' | 'diamond';
export type WalletInterestProjectionPeriod =
  | 'week'
  | 'month'
  | 'quarter'
  | 'year';

export interface WalletInterestConfigData {
  readonly provider: WalletInterestProvider;
  readonly tier: WalletInterestTier | null;
  readonly enabled: boolean;
  /** ISO calendar date (`YYYY-MM-DD`) or null for wallet creation date. */
  readonly trackingStartDate: string | null;
  /** ISO calendar date (`YYYY-MM-DD`) or null while ongoing. */
  readonly trackingEndDate: string | null;
  readonly trackingStartDateLabel?: string | null;
  readonly trackingEndDateLabel?: string | null;
  readonly preservedFields?: Readonly<Record<string, unknown>>;
}

export interface WalletInterestRateItem {
  readonly id?: string;
  /** Exact decimal string annual percentage (e.g. "4.8"). */
  readonly annualRate: string;
  readonly effectiveFrom: string;
  readonly effectiveFromLabel: string;
  readonly effectiveTo?: string | null;
  readonly effectiveToLabel?: string | null;
}

export interface WalletInterestPendingDepositItem {
  readonly id?: string;
  readonly depositDate: string;
  readonly depositDateLabel: string;
  /** Exact decimal string amount in wallet currency. */
  readonly amount: string;
  readonly daysUntilInterest: number;
}

export interface WalletInterestProjectionPoint {
  readonly date: string;
  readonly label?: string;
  /** Exact decimal string projected cumulative interest. */
  readonly projectedCumulativeInterest: string;
}

export interface WalletInterestProjectionBucket {
  /** Exact decimal string final projected cumulative interest for the period. */
  readonly total: string;
  readonly series: readonly WalletInterestProjectionPoint[];
}

export interface WalletInterestSummaryData {
  readonly currency: string;
  readonly config: WalletInterestConfigData | null;
  /** Mirrors `ENABLE_EXPERIMENTAL_FINANCE` workspace flag for first-time setup. */
  readonly setupEnabled: boolean;
  /** Exact decimal string current annual rate (e.g. "4.8") or null. */
  readonly currentRate: string | null;
  readonly today: string | null;
  readonly month: string | null;
  readonly year: string | null;
  readonly total: string | null;
  readonly projections: Readonly<
    Partial<
      Record<WalletInterestProjectionPeriod, WalletInterestProjectionBucket>
    >
  >;
  readonly pendingDeposits: readonly WalletInterestPendingDepositItem[];
  readonly rates: readonly WalletInterestRateItem[];
}

export interface WalletInterestSettingsPayload {
  readonly mode: 'enable' | 'update';
  readonly provider: WalletInterestProvider;
  readonly tier: WalletInterestTier | null;
  readonly trackingStartDate: string | null;
  readonly trackingEndDate: string | null;
}

export interface WalletInterestRatePayload {
  /** Annual percentage rate between 0.01 and 100 inclusive. */
  readonly annualRate: number;
  /** Optional ISO calendar date (`YYYY-MM-DD`); omitted when unset so server defaults to today. */
  readonly effectiveFrom?: string;
}

export interface WalletInterestHistoricalResult {
  readonly from: string;
  readonly to: string;
  readonly fromLabel?: string;
  readonly toLabel?: string;
  readonly totalInterest: string;
  readonly currency: string;
  readonly isEstimate?: boolean;
}

export interface CustomDateRangeValue {
  /** Inclusive ISO calendar date (`YYYY-MM-DD`). */
  readonly startDate: string;
  /** Inclusive ISO calendar date (`YYYY-MM-DD`). */
  readonly endDate: string;
}
