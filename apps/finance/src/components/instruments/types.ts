export interface InstrumentProduct {
  id: string;
  product_name: string;
  issuer_name: string;
  currency: string;
  face_value: number;
  day_count_basis: number;
  rounding_mode: string;
}

export interface InstrumentSeriesCouponDate {
  id?: string;
  pay_date: string;
  amount_per_certificate: number | null;
  source?: 'manual' | 'receipt';
  note?: string | null;
}

export type SeriesCouponDate = InstrumentSeriesCouponDate;

export interface InstrumentSeries {
  id: string;
  product_id: string;
  series_code: string;
  issue_date: string | null;
  maturity_date: string | null;
  notes: string | null;
  coupon_dates: InstrumentSeriesCouponDate[];
}

export interface RateTableBand {
  band_index: number;
  min_days: number;
  max_days: number;
}

export interface RateTableTier {
  tier_index: number;
  min_amount: number;
  max_amount: number | null;
}

export interface RateTableCell {
  band_index: number;
  tier_index: number;
  annual_rate: number;
}

export interface InstrumentRateTable {
  id: string;
  product_id: string;
  version: string;
  effective_from: string;
  effective_to: string | null;
  status: 'draft' | 'active' | 'retired' | 'superseded';
  source_note: string | null;
  note?: string | null;
  in_use?: boolean;
  is_redacted?: boolean;
  bands: RateTableBand[];
  tiers: RateTableTier[];
  cells: RateTableCell[];
}

/**
 * A bank transaction that a purchase or a coupon is linked to. Only `role`,
 * `ownership` and `is_hidden` are there when the reader may not see it.
 */
export interface InstrumentLink {
  role: string;
  /** `created` when Finance recorded it together with the entry. */
  ownership: 'created' | 'linked';
  is_hidden: boolean;
  transaction_id?: string;
  wallet_id?: string;
  taken_at?: string;
  amount?: number;
  /** The part of it that is for this entry. */
  explained_amount?: number;
  /** How many other entries it also pays for. */
  shared_with?: number;
  /** What none of its entries explains. */
  rest?: number;
  rest_confirmed_at?: string | null;
  rest_confirmed_by?: string | null;
  rest_confirmed_by_name?: string | null;
}

export interface InstrumentCoupon {
  id: string;
  lot_id: string;
  pay_date: string;
  receipt_sequence: number;
  quantity_held?: number | null;
  amount_per_certificate: number | null;
  amount: number | null;
  status: 'projected' | 'received' | 'needs_review' | 'void';
  source: string;
  review_reason: string | null;
  receipt_description: string | null;
  receiving_wallet_id: string | null;
  /** Absent before the database knows it, null without a transaction. */
  link?: InstrumentLink | null;
}

export interface InstrumentDisposal {
  id: string;
  lot_id: string;
  disposal_date: string;
  quantity: number | null;
  days_held: number;
  band_index: number | null;
  applied_rate: number | null;
  principal_returned: number | null;
  table_return: number | null;
  coupons_netted: number | null;
  bank_adjustment: number | null;
  proceeds: number | null;
  counterparty_name: string | null;
  receiving_wallet_id: string;
  status: string;
}

export interface InstrumentLotRow {
  id: string;
  product_id: string;
  series_id: string | null;
  rate_table_id: string | null;
  tier_index: number | null;
  quantity: number | null;
  face_value: number | null;
  /** Null or absent when bought at face value. */
  price_per_certificate?: number | null;
  /** A person chose another tier than the amount paid would give. */
  tier_is_manual?: boolean | null;
  purchase_date: string;
  underlying_series: string | null;
  seller_name: string | null;
  bank_reference: string | null;
  is_confidential: boolean;
  is_redacted: boolean;
  parent_lot_id: string | null;
  /** The lots bought together. Null for a lot entered by itself. */
  purchase_id?: string | null;
  /** The line's number on the bank's confirmation. */
  line_label?: string | null;
  purchase_has_hidden_lines?: boolean;
  links?: InstrumentLink[];
  status: 'holding' | 'sold' | 'void';
  coupons: InstrumentCoupon[];
  disposals: InstrumentDisposal[];
}

export interface PortfolioResponse {
  products: InstrumentProduct[];
  series: InstrumentSeries[];
  rate_tables: InstrumentRateTable[];
  lots: InstrumentLotRow[];
  can_view_confidential: boolean;
  has_hidden_confidential_lots: boolean;
}

export interface RateChangeItem {
  day: number;
  date: string;
  kind: 'rise' | 'drop';
  rateBefore: number;
  rateAfter: number;
  tableReturnBefore: number;
  tableReturnAfter: number;
}

export interface PayoffCurvePoint {
  day: number;
  date: string;
  rate: number;
  tableReturn: number;
  proceeds: number;
}

export interface LotValuationItem {
  lotId: string;
  isRedacted: boolean;
  isConfidential: boolean;
  purchaseDate: string;
  underlyingSeries: string | null;
  quantity: number | null;
  tierIndex: number | null;
  breakdown: {
    daysHeld: number;
    bandIndex: number;
    rate: number;
    quantity: number;
    principal: number;
    tableReturn: number;
    couponsNetted: number;
    proceeds: number;
  } | null;
  rateChanges: RateChangeItem[] | null;
  lastSaleDate: string | null;
  /** The currency the lot's product is held in. */
  currency?: string | null;
  /** Only for a request that names this lot and asks for its curve. */
  payoffCurve: PayoffCurvePoint[] | null;
  payoffCurveTooLarge?: boolean;
  error?: string | null;
}

/** The held certificates of the lots bought together, added up by the server. */
export interface PurchaseValuation {
  /** The purchase, or the lot when it was entered by itself. */
  purchaseId: string;
  lotIds: string[];
  currency: string | null;
  totals: {
    paid: number;
    couponsPaid: number;
    /** What the bank would pay today. */
    saleValue: number;
    /** With the coupons already paid. */
    earned: number;
  } | null;
  noTotals: 'hidden' | 'mixed_currencies' | 'unpriceable' | null;
  nextRateChange: {
    /** The first day with another rate, and the last day before it. */
    date: string;
    dayBefore: string;
    kind: 'rise' | 'drop';
    earnedDayBefore: number;
    earnedOnDate: number;
  } | null;
}

export interface ValuationResponse {
  asOf: string;
  hasHiddenConfidentialLots: boolean;
  hasUnpriceableLots?: boolean;
  /** Lots in more than one currency: nothing is added up across them. */
  hasMixedCurrencies?: boolean;
  /** The one currency of every visible lot, or null. */
  currency?: string | null;
  totals: {
    principal: number;
    tableReturn: number;
    couponsPaid: number;
    proceeds: number;
  } | null;
  lots: LotValuationItem[];
  /** Null when the request names one lot. */
  purchases?: PurchaseValuation[] | null;
}

export interface OptimiserResponse {
  from: string;
  horizon: string;
  alternativeRate: number;
  reinvest?: boolean;
  rollDay?: number;
  rateOffset?: number;
  hasHiddenConfidentialLots: boolean;
  hasUnpriceableLots?: boolean;
  /** Lots in more than one currency: nothing is added up across them. */
  hasMixedCurrencies?: boolean;
  /** The one currency of every visible lot, or null. */
  currency?: string | null;
  totals: {
    bestTerminalValue: number;
    sellTodayTerminalValue: number;
    bestWithReinvestTerminalValue?: number | null;
    reinvestValueDelta?: number | null;
  } | null;
  lots: Array<{
    lotId: string;
    isRedacted: boolean;
    currency?: string | null;
    bestSale: {
      saleDate: string;
      daysHeld: number;
      terminalValue: number;
    } | null;
    bestWithReinvest?: {
      saleDate: string;
      daysHeld: number;
      terminalValue: number;
      dateDeltaDays: number;
      valueDelta: number;
    } | null;
    sellTodayTerminal: number | null;
    error?: string;
  }>;
  cashNeed: {
    planned: Array<{ lotId: string; saleDate: string; proceeds: number }>;
    shortfall: number | null;
    options: Array<{
      lotId: string;
      quantity: number;
      proceeds: number;
      cost: number;
    }>;
    pastLastBand: Array<{ lotId: string; lastSaleDate: string }>;
    incompleteDueToConfidentialLots: boolean;
  } | null;
  rollover: {
    lotId: string;
    keep: { saleDate: string; daysHeld: number; value: number };
    roll: { saleDate: string; daysHeld: number; value: number };
    topUp: number;
    gain: number;
  } | null;
  /** Why the rollover could not be compared, when one was asked for. */
  rolloverError?: string | null;
}

export interface ProjectionMilestoneItem {
  years: number;
  date: string;
  nominal: number;
  real: number;
  effectiveAnnualRate: number;
  doublingYears: number | null;
}

export interface ProjectionScenarioItem {
  rateOffsetBp: number;
  reinvest: boolean;
  wholeCertificates: boolean;
  startValue: number;
  weeklySeries: Array<{ date: string; nominal: number; real: number }>;
  milestones: ProjectionMilestoneItem[];
}

export interface ProjectionLotSummaryRow {
  lotId: string;
  isRedacted: boolean;
  isConfidential: boolean;
  purchaseDate: string;
  quantity: number | null;
  tierIndex: number | null;
  daysHeld: number | null;
  rateNow: number | null;
  returnToDate: number | null;
  nextRateChange: {
    day: number;
    date: string;
    kind: 'rise' | 'drop';
    rateBefore: number;
    rateAfter: number;
  } | null;
  planSaleDate: string | null;
  planRate: number | null;
  planReturn: number | null;
  currency?: string | null;
  error?: string | null;
}

export interface ProjectionResponse {
  asOf: string;
  settings: {
    reinvest: boolean;
    rollDay: number;
    rateOffset: number;
    inflation: number;
    horizonYears: number;
    alternativeRate: number;
    wholeCertificates: boolean;
  };
  hasHiddenConfidentialLots: boolean;
  hasUnpriceableLots?: boolean;
  /** Lots in more than one currency: nothing is added up across them. */
  hasMixedCurrencies?: boolean;
  /** The one currency of every visible lot, or null. */
  currency?: string | null;
  tiles: {
    principal: number;
    returnToDate: number;
    couponsPaid: number;
    saleValueToday: number;
    plannedReturn: number;
    nextRateChange: {
      lotId: string;
      date: string;
      rateBefore: number;
      rateAfter: number;
      kind: 'rise' | 'drop';
    } | null;
  } | null;
  lots: ProjectionLotSummaryRow[];
  /** Why the charts are missing while the tiles and lots are still right. */
  chartsUnavailable?: 'too_large' | 'uncomputable' | null;
  lotReturnSeries: Array<{
    date: string;
    isProjected: boolean;
    byLot: Record<string, number>;
    total: number;
  }> | null;
  returnVsCoupons: {
    series: Array<{
      date: string;
      isProjected: boolean;
      cumulativeReturn: number;
      cumulativeCoupons: number;
    }>;
    crossoverDate: string | null;
  } | null;
  scenarios: {
    today: ProjectionScenarioItem;
    minus2: ProjectionScenarioItem;
    minus4: ProjectionScenarioItem;
    noReinvest: ProjectionScenarioItem;
  } | null;
}

export interface WalletOption {
  id: string;
  name: string;
  type: string;
  currency: string;
}
