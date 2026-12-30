export type CheckpointWalletFilter =
  | 'all'
  | 'mismatched'
  | 'unchecked'
  | 'archived';

export type CheckpointWalletSort = 'name' | 'variance' | 'lastChecked';

export type CheckpointWalletStatus = 'unchecked' | 'balanced' | 'mismatched';

export type CheckpointSyncStatus = 'synced' | 'queued' | 'failed' | 'conflict';

export type CheckpointAdjustmentBasis = 'checkpoint' | 'interval';

export type CheckpointMutationOutcome =
  | 'saved'
  | 'queued'
  | 'failed'
  | 'conflict'
  | 'clean'
  | 'created';

export interface FinanceCheckpointWallet {
  readonly id: string;
  readonly name: string | null;
  readonly currency: string;
  /** Exact server-formatted decimal string (or null when redacted/unavailable). */
  readonly balance: string | null;
  readonly archivedAt?: string | null;
  readonly isBalanceHidden?: boolean;
}

export interface FinanceCheckpoint {
  readonly id: string;
  readonly walletId: string;
  /** Exact server decimal strings (never floating point). */
  readonly actualBalance: string;
  readonly ledgerBalance: string;
  readonly currentLedgerBalance: string;
  readonly originalVariance: string;
  readonly currentVariance: string;
  readonly currency: string;
  /** ISO-8601 UTC timestamp. */
  readonly checkedAt: string;
  /** Optional preformatted local date-time label. */
  readonly checkedAtLabel?: string;
  /** Optional preformatted local date label for wallet summary rows. */
  readonly checkedDateLabel?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly createdBy?: string | null;
  readonly note?: string | null;
  readonly reviewAvailable?: boolean;
  readonly reviewedAt?: string | null;
  readonly syncStatus?: CheckpointSyncStatus;
}

export interface FinanceCheckpointInterval {
  readonly startCheckpointId: string;
  readonly endCheckpointId: string;
  readonly startCheckedAt: string;
  readonly endCheckedAt: string;
  readonly startCheckedAtLabel?: string;
  readonly endCheckedAtLabel?: string;
  readonly startActualBalance: string;
  readonly endActualBalance: string;
  readonly actualDelta: string;
  readonly ledgerDelta: string;
  readonly intervalVariance: string;
  readonly currency: string;
  readonly transactionCount: number;
  readonly isClean: boolean;
}

export interface FinanceCheckpointCategoryOption {
  readonly id: string;
  readonly name: string;
  /** Null applies to both income and expense adjustments. */
  readonly isExpense: boolean | null;
}

export interface CheckpointWalletEntry {
  readonly wallet: FinanceCheckpointWallet;
  readonly latest: FinanceCheckpoint | null;
  readonly status: CheckpointWalletStatus;
  readonly isArchived: boolean;
}

export interface CheckpointFieldErrors {
  readonly actualBalance?: string;
  readonly checkedAt?: string;
  readonly note?: string;
  readonly categoryId?: string;
  readonly description?: string;
  readonly entries?: string;
  readonly walletErrors?: Readonly<Record<string, string>>;
  readonly form?: string;
}

export interface CheckpointSavePayload {
  readonly id?: string;
  readonly walletId: string;
  readonly currency: string;
  /** Exact canonical decimal string parsed via shared money logic. */
  readonly actualBalance: string;
  /** ISO-8601 timestamp. */
  readonly checkedAt: string;
  readonly note: string | null;
  /** Non-form server fields preserved on edit. */
  readonly expectedUpdatedAt?: string;
  readonly createdAt?: string;
  readonly createdBy?: string | null;
  readonly ledgerBalance?: string;
  readonly currentLedgerBalance?: string;
  readonly originalVariance?: string;
  readonly currentVariance?: string;
  readonly reviewAvailable?: boolean;
  readonly reviewedAt?: string | null;
}

export interface CheckpointBatchEntryPayload {
  readonly walletId: string;
  readonly currency: string;
  readonly actualBalance: string;
  readonly note: string | null;
}

export interface CheckpointBatchSavePayload {
  readonly checkedAt: string;
  readonly entries: readonly CheckpointBatchEntryPayload[];
}

export interface CheckpointReconcilePayload {
  readonly walletId: string;
  readonly checkpointId: string;
  readonly basis: CheckpointAdjustmentBasis;
  readonly currency: string;
  /** Exact signed decimal adjustment amount shown to the user before confirmation. */
  readonly offsetAmount: string;
  readonly checkedAt: string;
  readonly intervalStartCheckpointId?: string;
  readonly intervalEndCheckpointId?: string;
  readonly categoryId: string | null;
  readonly description: string | null;
  readonly expectedUpdatedAt?: string;
}

export interface CheckpointReviewTogglePayload {
  readonly walletId: string;
  readonly checkpointId: string;
  readonly reviewed: boolean;
  readonly expectedUpdatedAt: string;
}

export type CheckpointDatePickerHandler = (
  currentIso: string
) => Promise<string | null> | string | null | void;

export type CheckpointErrorDescriber = (
  error: unknown
) => string | null | undefined;

export type CheckpointFieldErrorDescriber = (
  error: unknown
) => CheckpointFieldErrors | null | undefined;
