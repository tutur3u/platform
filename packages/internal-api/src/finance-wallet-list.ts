import type { Wallet } from '@tuturuuu/types';

export interface InfiniteWalletsQuery {
  /** true lists only archived wallets, false only active ones; unset lists all. */
  archived?: boolean;
  limit?: number;
  offset?: number;
  q?: string;
}

export interface InfiniteWalletsResponse {
  data: Wallet[];
  hasMore: boolean;
  nextOffset: number | null;
  totalCount: number;
}
