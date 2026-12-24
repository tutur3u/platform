import { describe, expect, it } from 'vitest';
import { parseParentInvoice } from './parent-portal-invoices';

const childId = '01000000-0000-4000-8000-000000000002';
const invoiceId = '01000000-0000-4000-8000-000000000003';
const child = { id: childId, name: 'Sam' };
const invoice = {
  id: invoiceId,
  publishedAt: '2026-12-03T00:00:00+00:00',
  amount: '1450000',
  paidAmount: '1450000',
  currency: 'VND',
  reference: '01000000-0000-4000-8000-000000000004',
  description: 'December tuition',
  issuedAt: '2026-12-01T02:00:00+00:00',
  paidAt: '2026-12-02T02:00:00+00:00',
  months: ['2026-12-01'],
  classes: ['English A2'],
  lines: [
    {
      name: 'Tuition',
      unit: 'month',
      quantity: '1',
      price: '1500000.5',
      total: '1500000.5',
    },
  ],
  discount: '50000',
  rounding: '-0.5',
  center: { name: 'EASY', address: null, phone: null },
};
const parse = (data: unknown) => parseParentInvoice(data, childId, invoiceId);

describe('parent invoice contract', () => {
  it('passes one invoice through unchanged', () => {
    expect(parse({ child, invoice })).toEqual({ child, invoice });
  });

  it('treats an unreadable child or invoice as not found', () => {
    expect(parse({ child: null })).toBeNull();
    expect(parse({ child, invoice: null })).toBeNull();
  });

  it.each([
    ['another child', { child: { ...child, id: invoiceId }, invoice }],
    ['another invoice', { child, invoice: { ...invoice, id: childId } }],
    ['an internal note', { child, invoice: { ...invoice, note: 'x' } }],
    ['a rounded number', { child, invoice: { ...invoice, amount: 1450000 } }],
    ['no data', null],
  ])('refuses %s', (_name, data) => {
    expect(() => parse(data)).toThrow();
  });
});
