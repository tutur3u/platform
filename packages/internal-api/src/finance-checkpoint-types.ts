export interface WalletCheckpoint {
  actual_balance: number;
  checked_at: string;
  created_at: string;
  created_by: string | null;
  currency: string;
  current_ledger_balance: number;
  current_variance: number;
  id: string;
  ledger_balance: number;
  note: string | null;
  original_variance: number;
  reviewed_at?: string | null;
  updated_at: string;
  wallet_id: string;
}

/** A saved checkpoint of a wallet whose balance the member may not see. */
export type SavedWalletCheckpoint =
  | WalletCheckpoint
  | (Omit<
      WalletCheckpoint,
      | 'current_ledger_balance'
      | 'current_variance'
      | 'ledger_balance'
      | 'original_variance'
    > & {
      current_ledger_balance: null;
      current_variance: null;
      is_balance_hidden: true;
      ledger_balance: null;
      original_variance: null;
    });
