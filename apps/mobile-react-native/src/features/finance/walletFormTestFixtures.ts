import type { WalletEditableRecord } from './walletTypes';

export const editableCreditWallet: WalletEditableRecord = {
  id: 'w-credit-1',
  name: 'Travel Card',
  description: 'Flights and hotels',
  type: 'CREDIT',
  currency: 'USD',
  balance: '-250.00',
  icon: 'CreditCard',
  imageSrc: null,
  creditLimit: '5000',
  statementDate: 15,
  paymentDate: 28,
  reportOptIn: false,
  archivedAt: '2026-12-01T00:00:00Z',
  preservedFields: { customTag: 'vip' },
};
