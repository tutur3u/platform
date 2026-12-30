export type BillSplitAllocationKind = 'equal' | 'exact' | 'percentage';

export type BillSplitPersonKind = 'member' | 'contact';

export interface BillSplitCurrency {
  readonly code: string;
  readonly minorDigits: number;
}

export interface BillSplitDirectoryPerson {
  readonly id: string;
  readonly kind: BillSplitPersonKind;
  readonly displayName: string;
}

export interface BillSplitParticipant {
  readonly id: string;
  readonly displayName: string;
  readonly kind?: BillSplitPersonKind;
  readonly memberId?: string | null;
  readonly contactId?: string | null;
  readonly canReport?: boolean;
  readonly canConfirm?: boolean;
  readonly preservedFields?: Readonly<Record<string, unknown>>;
}

export interface BillSplitBalanceRow {
  readonly participantId: string;
  /** Exact signed integer minor units (never floating point). */
  readonly amountMinor: bigint;
  /** True when this participant absorbed an indivisible smallest unit. */
  readonly carriesRemainder?: boolean;
  readonly remainderMinor?: bigint;
}

export interface BillSplitTransferRow {
  readonly from: string;
  readonly to: string;
  /** Exact positive integer minor units. */
  readonly amountMinor: bigint;
}

export interface BillSplitSettlementPlan {
  readonly optimal: boolean;
  readonly transfers: readonly BillSplitTransferRow[];
}

export interface BillSplitLedger {
  readonly balances: readonly BillSplitBalanceRow[];
  readonly settlement: BillSplitSettlementPlan;
}

export interface BillSplitListItem {
  readonly id: string;
  readonly title: string;
  readonly currency?: BillSplitCurrency;
  readonly finalized?: boolean;
  readonly preservedFields?: Readonly<Record<string, unknown>>;
}

export interface BillSplitRecord {
  readonly id: string;
  readonly title: string;
  readonly currency: BillSplitCurrency;
  readonly finalized: boolean;
  readonly participants: readonly BillSplitParticipant[];
  readonly ledger: BillSplitLedger;
  readonly preservedFields?: Readonly<Record<string, unknown>>;
}

export type BillSplitProofContentType =
  | 'image/png'
  | 'image/jpeg'
  | 'image/webp';

export interface BillSplitProofAttachment {
  readonly fileName: string;
  readonly contentType: BillSplitProofContentType;
  readonly sizeBytes: number;
  readonly base64: string;
}

export interface BillSplitProofInput {
  readonly fileName: string;
  readonly contentType?: string | null;
  readonly sizeBytes: number;
  readonly base64: string;
}

export type BillSplitActivityEvent =
  | {
      readonly id: string;
      readonly kind: 'comment';
      readonly comment: string;
      readonly createdAt?: string;
    }
  | {
      readonly id: string;
      readonly kind: 'payment_report';
      readonly from: string;
      readonly to: string;
      /** Exact positive integer minor units. */
      readonly amountMinor: bigint;
      readonly hasProof?: boolean;
      readonly createdAt?: string;
    }
  | {
      readonly id: string;
      readonly kind: 'payment_confirm';
      readonly reportId: string;
      readonly createdAt?: string;
    };

export interface BillSplitComputedShare {
  readonly participantId: string;
  /** Exact integer minor units for this attendee. */
  readonly amountMinor: bigint;
  /** True if this attendee carries a leftover smallest currency unit. */
  readonly carriesRemainder: boolean;
  /** Leftover minor units carried by this attendee (0n or 1n). */
  readonly remainderMinor: bigint;
  /** Basis points (0n..10000n) when allocation is percentage. */
  readonly basisPoints?: bigint;
}

export type BillSplitAllocationPayload =
  | {
      readonly kind: 'equal';
      readonly participantIds: readonly string[];
    }
  | {
      readonly kind: 'exact';
      readonly shares: readonly {
        readonly participantId: string;
        readonly amountMinor: number;
      }[];
    }
  | {
      readonly kind: 'percentage';
      readonly shares: readonly {
        readonly participantId: string;
        readonly basisPoints: number;
      }[];
    };

export interface BillSplitCreatePayload {
  readonly id: string;
  readonly title: string;
  readonly currency: BillSplitCurrency;
  readonly finalized: boolean;
  readonly participants: readonly {
    readonly id: string;
    readonly kind: BillSplitPersonKind;
    readonly displayName: string;
    readonly memberId?: string;
    readonly contactId?: string;
  }[];
  readonly expenses: readonly {
    readonly label: string;
    readonly currency: BillSplitCurrency;
    readonly attendeeIds: readonly string[];
    readonly lines: readonly {
      readonly label: string;
      readonly amountMinor: number;
      readonly allocation: BillSplitAllocationPayload;
    }[];
    readonly payments: readonly {
      readonly participantId: string;
      readonly amountMinor: number;
    }[];
  }[];
}

export interface BillSplitCommentPayload {
  readonly eventId: string;
  readonly kind: 'comment';
  readonly comment: string;
}

export interface BillSplitSettlementRecordPayload {
  readonly eventId: string;
  readonly kind: 'payment_report';
  readonly from: string;
  readonly to: string;
  readonly amountMinor: number;
  readonly proof?: {
    readonly contentType: BillSplitProofContentType;
    readonly base64: string;
  };
}

export interface BillSplitPaymentConfirmPayload {
  readonly eventId: string;
  readonly kind: 'payment_confirm';
  readonly reportId: string;
}

export interface BillSplitProofImage {
  readonly uri: string;
}
