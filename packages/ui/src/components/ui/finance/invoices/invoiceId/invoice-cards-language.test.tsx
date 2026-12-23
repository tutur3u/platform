import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import en from '../../../../../../../../apps/finance/messages/en.json';
import viMessages from '../../../../../../../../apps/finance/messages/vi.json';
import { ProductCard } from './product-card';
import { PromotionCard } from './promotion-card';

vi.mock('@tuturuuu/ui/finance/shared/finance-display-amount', () => ({
  FinanceDisplayAmount: ({ value }: { value: string }) => <span>{value}</span>,
}));

function show(locale: 'en' | 'vi', card: ReactNode) {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? en : viMessages}
      timeZone="UTC"
    >
      {card}
    </NextIntlClientProvider>
  ).container;
}
const product = (
  <ProductCard
    product={{
      amount: 26,
      price: 1_300_000,
      product_name: 'P',
      product_unit: 'U',
    }}
    currency="VND"
  />
);
const promotion = (use_ratio: boolean, value: number) => (
  <PromotionCard promotion={{ code: 'P', use_ratio, value }} currency="VND" />
);

it('names a large quantity and the unit price in the language of the page', () => {
  expect(show('vi', product)).toHaveTextContent(/Đơn giá 1.300.000/);
  expect(screen.getByText('Số lượng lớn')).toBeInTheDocument();
  expect(screen.queryByText(/Bulk|each/)).not.toBeInTheDocument();
});
it('names a fixed and a percentage discount in the language of the page', () => {
  const fixed = show('vi', promotion(false, 200_000));
  for (const word of ['Số tiền cố định', 'Giá trị cao', 'Giảm'])
    expect(screen.getByText(word)).toBeInTheDocument();
  expect(fixed).not.toHaveTextContent(/Fixed Amount|High Value|Off/);
  const ratio = show('vi', promotion(true, 10));
  expect(ratio).toHaveTextContent(/Phần trăm.*10%.*Giảm Giá/);
  expect(ratio).not.toHaveTextContent(/Percentage|Discount/);
});
it('keeps the English words', () => {
  expect(show('en', product)).toHaveTextContent(/Bulk.*1.300.000.* each/);
  expect(show('en', promotion(false, 200_000))).toHaveTextContent(
    /Fixed AmountHigh Value.*200.000.*Off/
  );
  expect(show('en', promotion(true, 10))).toHaveTextContent(
    /Percentage10%Discount/
  );
});
