import { render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import { FullInvoiceTemplate } from './full-invoice-template';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../../shared/finance-display-amount', () => ({
  FinanceDisplayAmount: ({ value }: { value: string }) => <span>{value}</span>,
}));

type Props = ComponentProps<typeof FullInvoiceTemplate>;

// A quantity next to a price without space reads as one number.
it('keeps space before the quantity, the price and the total of a line', () => {
  render(
    <FullInvoiceTemplate
      invoice={
        {
          created_at: null,
          id: 'i',
          price: 1,
          total_diff: 0,
        } as Props['invoice']
      }
      products={
        [
          {
            amount: 26,
            price: 1_300_000,
            product_id: 'p',
            product_name: 'Tuition',
          },
        ] as Props['products']
      }
      promotions={[]}
      configs={[]}
      isDarkPreview={false}
      lang="vi"
    />
  );
  const rows = within(screen.getByRole('table')).getAllByRole('row');
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    const [, ...numbers] = [...row.children];
    expect(numbers).toHaveLength(3);
    for (const cell of numbers) expect(cell).toHaveClass('pl-3', 'text-right');
  }
});
