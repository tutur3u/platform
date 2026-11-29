import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { MoneyLoverImportStats } from './money-lover-import-stats';

const messages = {
  'money-lover-import': {
    categories: 'Categories',
    invalid_rows_count:
      '{count, plural, one {# invalid row} other {# invalid rows}}',
    transactions: 'Transactions',
    wallets: 'Wallets',
  },
};

const valid = {
  amount: '-50000',
  category: 'Food',
  date: '30/11/2026',
  wallet: 'Cash',
};

function renderStats(rows: (typeof valid)[]) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <MoneyLoverImportStats rows={rows} />
    </NextIntlClientProvider>
  );
}

describe('MoneyLoverImportStats', () => {
  it('counts invalid rows across the whole file, not only the preview', () => {
    renderStats([
      ...Array.from({ length: 5 }, () => valid),
      { ...valid, amount: '-50,000' },
      { ...valid, date: '31/02/2026', category: 'Rent' },
      { ...valid, wallet: ' ', category: 'Rent' },
    ]);
    expect(screen.getByRole('status')).toHaveTextContent('3 invalid rows');
    expect(screen.getByText('8')).toBeInTheDocument();
  });

  it('omits the invalid notice when every row imports', () => {
    renderStats([valid, { ...valid, wallet: 'Bank' }]);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
