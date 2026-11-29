import type { RetryBudget } from '@tuturuuu/realtime/core/retry-budget';
import type { DocsRoomLease } from '@tuturuuu/realtime/documents/server';

export type Metadata = DocsRoomLease & {
  stopped: boolean;
  fenced: boolean;
  unseeded?: boolean;
  joins: number;
  updates: number;
  bytes: number;
  cursor: number;
  published: number;
  checkpointAt: number;
  retry?: RetryBudget;
  blocked?: boolean;
  flushBlocked?: boolean;
};
