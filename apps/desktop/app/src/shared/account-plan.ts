export type Cycle = 'month' | 'year';
/** Each amount is in US cents, as the website keeps it. */
export type OfferedPlan = {
  name: string;
  isCurrent: boolean;
  /** Paid for each seat, and not once for all of them. */
  isPerSeat: boolean;
  /** Free without any. */
  prices: { cycle: Cycle; cents: number }[];
};
export type Plan = {
  /** Null: the free one. */
  current: {
    name: string;
    cycle: Cycle | null;
    seats: number | null;
    /** The day it renews, or with `isEnding` its last one. Empty if unknown. */
    until: string;
    isEnding: boolean;
  } | null;
  offered: OfferedPlan[];
};
export type Credits = {
  left: number;
  total: number;
  /** When the included ones start again. Empty if unknown. */
  until: string;
};
