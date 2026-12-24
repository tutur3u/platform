import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  invoiceId,
  mocks,
  previewItem,
  previewPath,
  renderWithClient,
  verificationId,
  wsId,
} from './parent-portal-client.fixtures';
import { InvoiceDetails } from './invoice-details';

const details = {
  reference: invoiceId,
  description: 'December tuition',
  issuedAt: '2026-12-01T20:00:00Z',
  paidAt: '2026-12-03T02:00:00Z' as string | null,
  months: ['2026-12-01'],
  classes: ['English A2'],
  lines: [
    {
      name: 'Tuition',
      unit: 'month',
      quantity: '2',
      price: '700000.25',
      total: '1400000.5',
    },
  ],
  discount: '50000',
  rounding: '0',
  center: { name: 'EASY', address: '1 Sample Street', phone: null },
};

function open() {
  renderWithClient(
    <InvoiceDetails
      item={previewItem({
        currency: 'VND',
        kind: 'invoice',
        source_id: invoiceId,
      })}
      verificationId={verificationId}
      wsId={wsId}
    />
  );
  expect(mocks.json).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'invoice.show' }));
}

describe('invoice details for staff', () => {
  afterEach(cleanup);
  beforeEach(() => {
    mocks.json.mockReset();
  });

  it('loads on request and shows exactly what the family reads', async () => {
    mocks.json.mockResolvedValue(details);
    open();
    expect(await screen.findByText('December tuition')).toBeTruthy();
    expect(mocks.json.mock.calls[0]?.[0]).toBe(
      `${previewPath}/invoices/${invoiceId}`
    );
    for (const text of [
      'Tuition',
      '1.400.000,5 VND',
      '50.000 VND',
      'English A2',
      'EASY · 1 Sample Street',
      'invoice.receipt',
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    // The day is the centre's, and an empty amount takes no line.
    expect(screen.getByText(/^2 thg 12, 2026$/)).toBeTruthy();
    expect(screen.queryByText('invoice.rounding')).toBeNull();
  });

  it('promises no receipt until it is paid, and retries a failure', async () => {
    mocks.json.mockRejectedValueOnce(new Error('synthetic'));
    open();
    expect(await screen.findByText('invoice.failed')).toBeTruthy();
    mocks.json.mockResolvedValue({ ...details, paidAt: null });
    fireEvent.click(screen.getByRole('button', { name: 'records.retry' }));
    expect(await screen.findByText('December tuition')).toBeTruthy();
    expect(screen.queryByText('invoice.receipt')).toBeNull();
  });
});
