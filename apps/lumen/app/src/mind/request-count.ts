import type { Counted } from '../generate/counted';

/** One request and how it counts for the day. */
export interface RequestCount {
  readonly counted: Counted;
  readonly sent: boolean;
  /** It ended without a reply that can be used, so it counts even when nobody saw it leave. */
  failed(): void;
  /** It was stopped before it was sent. One that had left this computer all the same, such as in a try before, stays counted. */
  unsent(): void;
  /** An event tells of it now. That one counts for the day it is written on, this request for the day it left. */
  told(): void;
}
