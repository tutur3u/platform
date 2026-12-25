import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../messages/en.json';
import vietnamese from '../../../../../../messages/vi.json';
import type { ParentPortalPreviewItem } from './api';
import { InvoiceDetails } from './invoice-details';
import type { InvoiceState } from './item-previews';

const reference = '00000000-0000-4000-8000-000000000033';
const details = {
  reference,
  description: 'January tuition' as string | null,
  issuedAt: '2026-01-01T20:00:00Z',
  paidAt: '2026-01-02T03:00:00Z' as string | null,
  months: ['2026-01-01', '2026-02-01'],
  classes: ['Reading'],
  lines: [
    {
      name: 'Tuition',
      unit: 'month',
      quantity: '2',
      price: '80000',
      total: '160000',
    },
  ],
  discount: '10000.5',
  rounding: '0.5',
  center: { name: 'EASY', address: '1 Sample Street', phone: null },
};
const item: ParentPortalPreviewItem = {
  kind: 'invoice',
  source_id: reference,
  title: null,
  grade: null,
  amount: '150000',
  paid_amount: '150000',
  currency: 'VND',
  digest: '1'.repeat(64),
  release_id: null,
  release_state: 'unpublished',
  published_at: null,
};
const ready = (shared: typeof details | null = null): InvoiceState => ({
  status: 'ready',
  preview: { current: details, digest: '2'.repeat(64), shared },
});

function show(
  props: Partial<Parameters<typeof InvoiceDetails>[0]> = {},
  locale: 'en' | 'vi' = 'en'
) {
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? en : vietnamese}
      timeZone="UTC"
    >
      <InvoiceDetails
        childName="Sam"
        item={item}
        selected={false}
        state={ready()}
        {...props}
      />
    </NextIntlClientProvider>
  );
}

const plain = (text: string | null) => text?.replaceAll('\u00a0', ' ');

describe('invoice details for staff', () => {
  afterEach(cleanup);

  it('adds up in the order the family reads it', () => {
    show();
    expect(
      screen
        .getAllByRole('term')
        .map((term) => [
          term.textContent,
          plain(term.nextElementSibling?.textContent ?? null),
        ])
    ).toEqual([
      ['Class', 'Reading'],
      ['Months', 'Jan 2026, Feb 2026'],
      ['Subtotal', '₫160,000'],
      ['Discount', '-10000.5 VND'],
      ['Rounding', '0.5 VND'],
      ['Total', '₫150,000'],
      ['Paid', '₫150,000'],
      // The center's day: still 1 January in UTC.
      ['Issued', 'Jan 2, 2026'],
      ['Paid on', 'Jan 2, 2026'],
      ['Invoice number', reference],
    ]);
  });

  // apps/easy-learning-center-react-native/test/invoices.test.tsx expects the
  // same text from the app.
  it('shows the receipt text a parent gets', () => {
    show({}, 'vi');
    fireEvent.click(
      screen.getByRole('button', { name: 'Xem biên nhận điện tử' })
    );
    expect(plain(screen.getByTestId('receipt').textContent)).toBe(
      [
        'Biên nhận thanh toán',
        'EASY',
        '1 Sample Street',
        '',
        'Học viên: Sam',
        'January tuition',
        '- Tuition: 160.000 ₫',
        'Tổng cộng: 150.000 ₫',
        'Đã trả: 150.000 ₫',
        'Ngày thanh toán: 2 thg 1, 2026',
        `Mã hóa đơn: ${reference}`,
        '',
        'Xác nhận trung tâm đã nhận khoản thanh toán này. Đây không phải hóa đơn thuế (VAT).',
      ].join('\n')
    );
  });

  it('offers no receipt before it is fully paid', () => {
    show({ item: { ...item, paid_amount: '50000' } });
    expect(screen.getByText('Partly paid')).toBeTruthy();
    expect(
      screen.getByText('Still to pay').nextElementSibling?.textContent
    ).toBe('₫100,000');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows the copy the family has until staff tick it to share again', () => {
    const shared = { ...details, description: 'What was shared' };
    const published = { ...item, release_state: 'published' as const };
    show({ item: published, state: ready(shared) });
    expect(screen.getByText('What was shared')).toBeTruthy();
    cleanup();
    show({ item: published, selected: true, state: ready(shared) });
    expect(screen.getByText('January tuition')).toBeTruthy();
    cleanup();
    show({ item: published, state: ready(null) });
    expect(screen.getByText(/The family sees no details/)).toBeTruthy();
  });

  it('can be retried after a failure', () => {
    const retry = vi.fn();
    show({ state: { status: 'error', retry } });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
