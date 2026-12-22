/**
 * Finance invoice amounts are stored in major currency units with up to six
 * decimals. Trim JavaScript floating-point noise while preserving cents and
 * legitimate sub-cent currencies.
 */
export function normalizeInvoiceStoredAmount(value: number) {
  return Number(value.toFixed(6));
}

export function calculateCustomInvoiceSubtotal(
  products: Array<{ price: number; quantity: number }>
) {
  return normalizeInvoiceStoredAmount(
    products.reduce((subtotal, product) => {
      if (
        !Number.isFinite(product.price) ||
        product.price < 0 ||
        !Number.isFinite(product.quantity) ||
        product.quantity <= 0
      ) {
        throw new RangeError(
          'Custom invoice prices and quantities are invalid'
        );
      }

      return subtotal + product.price * product.quantity;
    }, 0)
  );
}

export function resolveCustomInvoicePricing({
  priceMode,
  products,
  promotionId,
}: {
  priceMode?: 'catalog' | 'custom';
  products: Array<{ price: number; quantity: number }>;
  promotionId?: string;
}) {
  if (priceMode !== 'custom') {
    return { ok: true as const, values: null };
  }

  if (promotionId && promotionId !== 'none') {
    return {
      message: 'Custom invoice prices cannot be combined with promotions',
      ok: false as const,
    };
  }

  try {
    const subtotal = calculateCustomInvoiceSubtotal(products);
    return {
      ok: true as const,
      values: {
        allowPromotions: false,
        discount_amount: 0,
        rounding_applied: 0,
        subtotal,
        total: subtotal,
        values_recalculated: false,
      },
    };
  } catch {
    return {
      message: 'Custom invoice prices and quantities are invalid',
      ok: false as const,
    };
  }
}

const INVOICE_ROUNDING_STEP = 1000;
const INVOICE_TOTAL_TOLERANCE = 0.01;

/**
 * Settles what an invoice charges. The calculated total wins; a requested
 * total only picks between it and the two amounts the checkout's rounding
 * buttons produce. Anything else returns null: a stale price, a tampered
 * amount, a negative total, or rounding a charge down to nothing.
 */
export function settleInvoiceTotal(
  calculatedTotal: number,
  requestedTotal?: number | null
): { rounding: number; total: number } | null {
  const calculated = normalizeInvoiceStoredAmount(calculatedTotal);
  if (!Number.isFinite(calculated) || calculated < 0) return null;
  if (requestedTotal === undefined || requestedTotal === null)
    return { rounding: 0, total: calculated };
  if (typeof requestedTotal !== 'number' || !Number.isFinite(requestedTotal))
    return null;
  if (Math.abs(requestedTotal - calculated) <= INVOICE_TOTAL_TOLERANCE)
    return { rounding: 0, total: calculated };

  const steps = Math.round(calculated) / INVOICE_ROUNDING_STEP;
  const rounded = [Math.floor(steps), Math.ceil(steps)]
    .map((step) => step * INVOICE_ROUNDING_STEP)
    .find((total) => total > 0 && total === requestedTotal);
  return rounded === undefined
    ? null
    : {
        rounding: normalizeInvoiceStoredAmount(rounded - calculated),
        total: rounded,
      };
}
