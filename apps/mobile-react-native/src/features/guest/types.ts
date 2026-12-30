export type GuestProductKey =
  | 'tasks'
  | 'notes'
  | 'calendar'
  | 'habits'
  | 'finance'
  | 'timer'
  | 'documents'
  | 'contacts'
  | 'inventory'
  | 'mail';

export type GuestLibraryKind = 'chat' | 'drive' | 'cms' | 'education' | 'meet';

export type GuestFinanceCurrency = 'VND' | 'USD';

export type GuestFinanceKind = 'expense' | 'income';

export interface GuestFinanceBalance {
  currency: GuestFinanceCurrency;
  minorTotal: bigint;
}

export interface GuestEntryRecord {
  id: string;
  product: GuestProductKey;
  title: string;
  details: string;
  extra?: string | null;
  done?: boolean;
  habitDaysCount?: number;
  habitDoneToday?: boolean;
  /** Signed minor units for finance entries (negative = expense, positive = income). */
  amountMinor?: bigint | null;
  currency?: GuestFinanceCurrency;
  quantity?: number | null;
  dateIso?: string | null;
  /** Preformatted display date/time label from domain logic. */
  dateLabel?: string | null;
  /** Preformatted elapsed duration for timer entries. */
  elapsedLabel?: string | null;
  isRunning?: boolean;
  /** Additional fields preserved verbatim on save. */
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface GuestEntrySavePayload {
  id?: string;
  product: GuestProductKey;
  title: string;
  details: string;
  extra: string;
  amountMinor?: bigint | null;
  currency?: GuestFinanceCurrency;
  quantity?: number | null;
  dateIso: string;
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface GuestLibraryRecord {
  id: string;
  kind: GuestLibraryKind;
  title: string;
  group: string;
  body: string;
  done?: boolean;
  updatedAtLabel: string;
  /** Additional fields preserved verbatim on save. */
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface GuestLibrarySavePayload {
  id?: string;
  kind: GuestLibraryKind;
  title: string;
  group: string;
  body: string;
  done?: boolean;
  extraFields?: Readonly<Record<string, unknown>>;
}
