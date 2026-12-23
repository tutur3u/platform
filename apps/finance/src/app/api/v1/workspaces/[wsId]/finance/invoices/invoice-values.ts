import { NextResponse } from 'next/server';
import { settleInvoiceTotal } from './amount';
import type { InvoiceProduct } from './period-invoice';

export interface CalculatedPromotion {
  code: string | null;
  description: string | null;
  id: string;
  name: string | null;
  use_ratio: boolean | null;
  value: number;
}

export interface CalculatedValues {
  subtotal: number;
  discount_amount: number;
  total: number;
  values_recalculated: boolean;
  rounding_applied: number;
  allowPromotions: boolean;
  promotion?: CalculatedPromotion;
}

class InvoiceValuesError extends Error {
  constructor(
    readonly code: 'INVOICE_TOTAL_MISMATCH' | 'PROMOTION_LIMIT_REACHED',
    message: string
  ) {
    super(message);
  }
}

/** The response for a refused calculation, or null for an unexpected error. */
export function invoiceValuesErrorResponse(error: unknown) {
  if (!(error instanceof InvoiceValuesError)) return null;
  return NextResponse.json(
    { code: error.code, message: error.message },
    { status: error.code === 'INVOICE_TOTAL_MISMATCH' ? 409 : 400 }
  );
}

interface InvoiceCalculationRpcRow {
  allow_promotions: boolean | null;
  discount_amount: number | string | null;
  promotion_code: string | null;
  promotion_description: string | null;
  promotion_id: string | null;
  promotion_name: string | null;
  promotion_use_ratio: boolean | null;
  promotion_value: number | string | null;
  rounding_applied: number | string | null;
  subtotal: number | string | null;
  total: number | string | null;
  values_recalculated: boolean | null;
}

type InvoiceCalculationRpcClient = {
  rpc: (
    fn: 'calculate_invoice_values',
    args: Record<string, unknown>
  ) => Promise<{
    data: InvoiceCalculationRpcRow[] | InvoiceCalculationRpcRow | null;
    error: { code?: string; message?: string } | null;
  }>;
};

type InvoiceCalculationSchemaClient = {
  schema: (schema: 'private') => InvoiceCalculationRpcClient;
};

const toNumber = (value: number | string | null | undefined) =>
  Number(value ?? 0);

export async function getCalculatedInvoiceValuesFromRpc({
  supabase,
  wsId,
  products,
  promotionId,
  frontendValues,
  isSubscriptionInvoice = false,
  walletCurrency,
}: {
  supabase: unknown;
  wsId: string;
  products: InvoiceProduct[];
  promotionId?: string;
  frontendValues?: {
    subtotal?: number;
    discount_amount?: number;
    total?: number;
  };
  isSubscriptionInvoice?: boolean;
  /** Currency of the stored wallet, never of the request. */
  walletCurrency: string | null;
}): Promise<CalculatedValues> {
  const privateClient = (supabase as InvoiceCalculationSchemaClient).schema(
    'private'
  );

  const { data, error } = await privateClient.rpc('calculate_invoice_values', {
    p_frontend_discount_amount: frontendValues?.discount_amount ?? null,
    p_frontend_subtotal: frontendValues?.subtotal ?? null,
    // The amount to charge is settled here, never taken from the request.
    p_frontend_total: null,
    p_is_subscription_invoice: isSubscriptionInvoice,
    p_products: products.map((product) => ({
      product_id: product.product_id,
      quantity: product.quantity,
      unit_id: product.unit_id,
      warehouse_id: product.warehouse_id,
    })),
    p_promotion_id: promotionId && promotionId !== 'none' ? promotionId : null,
    p_ws_id: wsId,
  });

  if (error) {
    if (error.message?.includes('Promotion usage limit reached')) {
      throw new InvoiceValuesError(
        'PROMOTION_LIMIT_REACHED',
        'Promotion usage limit reached'
      );
    }

    throw new Error(error.message || 'Error calculating invoice values');
  }

  const row = Array.isArray(data) ? data[0] : data;

  if (!row) {
    throw new Error('Invoice value calculation returned no data');
  }

  const settled = settleInvoiceTotal(
    toNumber(row.total),
    frontendValues?.total,
    walletCurrency
  );
  if (!settled) {
    throw new InvoiceValuesError(
      'INVOICE_TOTAL_MISMATCH',
      'Invoice total does not match the calculated total'
    );
  }

  return {
    allowPromotions: Boolean(row.allow_promotions),
    discount_amount: toNumber(row.discount_amount),
    ...(row.promotion_id
      ? {
          promotion: {
            code: row.promotion_code,
            description: row.promotion_description,
            id: row.promotion_id,
            name: row.promotion_name,
            use_ratio: row.promotion_use_ratio,
            value: toNumber(row.promotion_value),
          },
        }
      : {}),
    rounding_applied: settled.rounding,
    subtotal: toNumber(row.subtotal),
    total: settled.total,
    values_recalculated: Boolean(row.values_recalculated),
  };
}
