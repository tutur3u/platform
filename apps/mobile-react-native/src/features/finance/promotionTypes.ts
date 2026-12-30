export type PromotionDiscountUnit = 'percentage' | 'currency';

/**
 * Invoice promotion record matching Flutter `FinancePromotion`.
 * Uses exact decimal strings for money/percentage values so no float rounding
 * ever enters forms or display.
 */
export interface FinancePromotionRecord {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  /** Exact decimal string (e.g. "10", "12.5", "50000"). */
  readonly value: string;
  /** True for percentage discounts, false for fixed workspace currency amounts. */
  readonly useRatio: boolean;
  readonly description?: string | null;
  /** Null means unlimited uses. */
  readonly maxUses: number | null;
  readonly currentUses: number;
  readonly createdAt?: string | null;
  readonly updatedAt?: string | null;
  /** Any additional unshown server fields preserved across edits. */
  readonly preservedFields?: Readonly<Record<string, unknown>>;
}

export interface PromotionFormDraft {
  name: string;
  code: string;
  unit: PromotionDiscountUnit;
  value: string;
  maxUses: string;
  description: string;
}

/** Exact JSON wire body accepted by `POST/PUT /api/v1/workspaces/{wsId}/promotions`. */
export interface PromotionApiPayload {
  readonly name: string;
  readonly code: string;
  /** Omitted when blank on create; `""` when cleared on edit. Never `null`. */
  readonly description?: string;
  /** Exact canonical decimal string accepted by server `z.coerce.number().min(0)`. */
  readonly value: string;
  readonly unit: PromotionDiscountUnit;
  /** Null means unlimited. Matches server `max_uses`. */
  readonly max_uses: number | null;
}

export interface PromotionSavePayload extends PromotionApiPayload {
  /** Present on edit to route `PUT .../promotions/{id}`; strip with `toPromotionApiBody` before sending JSON. */
  readonly id?: string;
}

export interface PromotionFieldErrors {
  name: string | null;
  code: string | null;
  value: string | null;
  maxUses: string | null;
  form: string | null;
}
