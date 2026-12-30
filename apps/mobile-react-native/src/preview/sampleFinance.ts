import type {
  FinanceCheckpoint,
  FinanceCheckpointCategoryOption,
  FinanceCheckpointWallet,
} from '../features/finance/checkpointTypes';
import type { FinancePromotionRecord } from '../features/finance/promotionTypes';
import type {
  BillSplitActivityEvent,
  BillSplitLedger,
  BillSplitListItem,
  BillSplitRecord,
} from '../features/finance/splitTypes';
import type { FinanceSelectOption } from '../features/finance/types';

export const walletOptions: readonly FinanceSelectOption[] = [
  { id: 'w-1', label: 'Main Checking', currency: 'USD' },
  { id: 'w-2', label: 'Travel Card', currency: 'USD' },
];

export const categoryOptions: readonly FinanceSelectOption[] = [
  { id: 'cat-1', label: 'Groceries' },
  { id: 'cat-2', label: 'Utilities' },
  { id: 'cat-3', label: 'Salary' },
];

export const checkpointWallets: readonly FinanceCheckpointWallet[] = [
  { id: 'w-1', name: 'Main Checking', currency: 'USD', balance: '2450.00' },
  { id: 'w-2', name: 'Cash Pouch', currency: 'USD', balance: '185.50' },
  { id: 'w-3', name: 'Savings Vault', currency: 'USD', balance: '8200.00' },
];

export const latestCheckpoints: readonly FinanceCheckpoint[] = [
  {
    id: 'cp-1',
    walletId: 'w-1',
    actualBalance: '2450.00',
    ledgerBalance: '2450.00',
    currentLedgerBalance: '2450.00',
    originalVariance: '0.00',
    currentVariance: '0.00',
    currency: 'USD',
    checkedAt: '2026-12-25T18:00:00Z',
    checkedAtLabel: 'Dec 25, 2026 18:00',
    checkedDateLabel: 'Dec 25, 2026',
    createdAt: '2026-12-25T18:00:00Z',
    updatedAt: '2026-12-25T18:00:00Z',
    note: 'Matched bank statement',
    reviewAvailable: true,
    reviewedAt: '2026-12-25T18:05:00Z',
    syncStatus: 'synced',
  },
  {
    id: 'cp-2',
    walletId: 'w-2',
    actualBalance: '175.50',
    ledgerBalance: '185.50',
    currentLedgerBalance: '185.50',
    originalVariance: '-10.00',
    currentVariance: '-10.00',
    currency: 'USD',
    checkedAt: '2026-12-24T12:00:00Z',
    checkedAtLabel: 'Dec 24, 2026 12:00',
    checkedDateLabel: 'Dec 24, 2026',
    createdAt: '2026-12-24T12:00:00Z',
    updatedAt: '2026-12-24T12:00:00Z',
    note: 'Missing coffee receipt',
    reviewAvailable: true,
    reviewedAt: null,
    syncStatus: 'synced',
  },
];

export const checkpointCategories: readonly FinanceCheckpointCategoryOption[] =
  [
    { id: 'cat-1', name: 'Groceries', isExpense: true },
    { id: 'cat-3', name: 'Adjustment', isExpense: null },
  ];

export const samplePromotions: readonly FinancePromotionRecord[] = [
  {
    id: 'prm-1',
    name: 'Winter Member Discount',
    code: 'WINTER15',
    value: '15',
    useRatio: true,
    description: '15% off December invoices.',
    maxUses: 100,
    currentUses: 42,
    createdAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'prm-2',
    name: 'Referral Credit',
    code: 'WELCOME25',
    value: '25',
    useRatio: false,
    description: 'Flat credit for referred clients.',
    maxUses: null,
    currentUses: 18,
    createdAt: '2026-11-10T00:00:00Z',
  },
  {
    id: 'prm-3',
    name: 'Early Bird Pass',
    code: 'EARLY10',
    value: '10',
    useRatio: true,
    maxUses: 20,
    currentUses: 20,
    createdAt: '2026-10-01T00:00:00Z',
  },
];

export const sampleSplitLedger: BillSplitLedger = {
  balances: [
    { participantId: 'p-1', amountMinor: 4000n },
    { participantId: 'p-2', amountMinor: -2000n },
    {
      participantId: 'p-3',
      amountMinor: -2000n,
      carriesRemainder: true,
      remainderMinor: 1n,
    },
  ],
  settlement: {
    optimal: true,
    transfers: [
      { from: 'p-2', to: 'p-1', amountMinor: 2000n },
      { from: 'p-3', to: 'p-1', amountMinor: 2000n },
    ],
  },
};

export const sampleSplits: readonly BillSplitListItem[] = [
  {
    id: 'bs-1',
    title: 'Team Year-End Dinner',
    currency: { code: 'USD', minorDigits: 2 },
    finalized: false,
  },
  {
    id: 'bs-2',
    title: 'Da Lat Cabin Trip',
    currency: { code: 'USD', minorDigits: 2 },
    finalized: true,
  },
  {
    id: 'bs-3',
    title: 'Office Snack Run',
    currency: { code: 'VND', minorDigits: 0 },
    finalized: false,
  },
];

export const sampleSplitRecord: BillSplitRecord = {
  id: 'bs-1',
  title: 'Team Year-End Dinner',
  currency: { code: 'USD', minorDigits: 2 },
  finalized: false,
  participants: [
    {
      id: 'p-1',
      displayName: 'An Le',
      kind: 'member',
      memberId: 'u-1',
      canReport: true,
      canConfirm: true,
    },
    {
      id: 'p-2',
      displayName: 'Minh Tran',
      kind: 'member',
      memberId: 'u-2',
      canReport: true,
      canConfirm: false,
    },
    {
      id: 'p-3',
      displayName: 'Linh Pham',
      kind: 'contact',
      contactId: 'c-1',
      canReport: true,
      canConfirm: false,
    },
  ],
  ledger: sampleSplitLedger,
};

export const sampleSplitEvents: readonly BillSplitActivityEvent[] = [
  {
    id: 'ev-1',
    kind: 'comment',
    comment: 'Includes drinks and dessert at the table.',
    createdAt: '2026-12-25T21:15:00Z',
  },
  {
    id: 'ev-2',
    kind: 'payment_report',
    from: 'p-2',
    to: 'p-1',
    amountMinor: 2000n,
    hasProof: false,
    createdAt: '2026-12-26T08:30:00Z',
  },
];
