import { act, fireEvent, screen } from '@testing-library/react-native';
import { Share } from 'react-native';
import { hasReceipt, parseInvoiceDetails } from '../src/data/invoices';
import { addAmounts, FormatError, negate } from '../src/data/models';
import { supportedLanguages, translator } from '../src/l10n/strings';
import { formatCenterDay, formatMonth } from '../src/ui/format';
import { receiptText } from '../src/ui/invoices/receipt';
import {
  apiFor,
  childA,
  childB,
  FakeAuth,
  FakeBackend,
  invoiceId,
  invoiceJson,
  invoicePath,
  json,
  parent,
  renderApp,
  status,
  twoChildren,
} from './fakes';

const paid = { paidAmount: '150000', paidAt: '2026-01-02T03:00:00Z' };

async function open(backend = twoChildren(), language: 'en' | 'vi' = 'en') {
  const app = await renderApp({
    auth: new FakeAuth(parent),
    backend,
    language,
  });
  await screen.findByText('December 2025', { exact: false }).catch(() => null);
  await fireEvent(
    await screen.findByTestId('bottom-navigation-bar-content'),
    'layout',
    { nativeEvent: { layout: { width: 390, height: 80 } } }
  );
  await fireEvent.press(await screen.findByTestId('tab-invoices'));
  await fireEvent.press(await screen.findByTestId(`invoice-${invoiceId}`));
  return app;
}

const paidBackend = (change: object = {}) => {
  const backend = twoChildren();
  backend.routes[invoicePath(childA)] = () =>
    json(invoiceJson(childA, { ...paid, ...change }));
  return backend;
};

describe('invoice data', () => {
  test('adds decimal money exactly', () => {
    expect(addAmounts('160000', negate('10000.5'), '0.5')).toBe('150000');
    expect(addAmounts('0.1', '0.2')).toBe('0.3');
    expect(addAmounts('-0.5', '0.25')).toBe('-0.25');
    expect(addAmounts()).toBe('0');
  });

  test.each([
    ['a number instead of text', { discount: 5 }],
    ['an impossible month', { months: ['2026-13-01'] }],
    ['a line without a total', { lines: [{ name: 'x', quantity: '1' }] }],
    ['no center', { center: null }],
  ])('rejects %s', (_name, change) => {
    expect(() => parseInvoiceDetails(invoiceJson(childA, change))).toThrow(
      FormatError
    );
  });

  test('only a full payment of something makes a receipt', () => {
    const receipt = (change: object) =>
      hasReceipt(parseInvoiceDetails(invoiceJson(childA, change)).invoice);
    expect(receipt({})).toBe(false);
    expect(receipt(paid)).toBe(true);
    // The center did not record the day; it is still paid.
    expect(receipt({ ...paid, paidAt: null })).toBe(true);
    expect(receipt({ amount: '0', paidAmount: '0' })).toBe(false);
  });

  test("days are the center's and months never shift", () => {
    const { invoice } = parseInvoiceDetails(invoiceJson(childA));
    expect(formatCenterDay(invoice.issuedAt, 'en')).toBe('Jan 2, 2026');
    expect(formatMonth('2026-01-01', 'en')).toBe('Jan 2026');
    expect(formatMonth('2026-01-01', 'vi')).toMatch(/1.2026$/);
  });

  test('an invoice for a different child or with another ID is refused', async () => {
    const backend = new FakeBackend({
      [invoicePath(childA)]: () => json(invoiceJson(childB)),
    });
    const read = () => apiFor(backend).invoice(childA, invoiceId);
    await expect(read()).rejects.toMatchObject({ failure: 'malformed' });
    backend.routes[invoicePath(childA)] = () =>
      json(invoiceJson(childA, { id: childB }));
    await expect(read()).rejects.toMatchObject({ failure: 'malformed' });
  });
});

describe('Invoices tab', () => {
  test('an invoice opens to what it is for, and Back returns to the list', async () => {
    await open();
    expect(await screen.findByText('January tuition')).toBeOnTheScreen();
    for (const text of [
      'Jan 2026, Feb 2026',
      'Tuition',
      '2 month × ₫80,000',
      '-10000.5 VND',
      'Still to pay',
      '₫100,000',
      'Jan 2, 2026',
      '00000000-0000-4000-8000-000000000033',
    ]) {
      expect(screen.getByText(text)).toBeOnTheScreen();
    }
    // Not fully paid, so there is nothing to show a receipt for.
    expect(screen.queryByTestId('viewReceipt')).toBeNull();
    await fireEvent.press(screen.getByTestId('closePage'));
    expect(screen.queryByText('January tuition')).toBeNull();
    expect(screen.getByText('Partly paid')).toBeOnTheScreen();
  });

  test('a paid invoice has a receipt to read and share', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction' });
    try {
      await open(paidBackend());
      await fireEvent.press(await screen.findByTestId('viewReceipt'));
      expect(screen.getByTestId('receiptScreen')).toBeOnTheScreen();
      for (const text of ['EASY', '1 Sample Street', 'Sam', /not a tax/]) {
        expect(screen.getByText(text)).toBeOnTheScreen();
      }
      expect(screen.queryByText('Still to pay')).toBeNull();
      await fireEvent.press(screen.getByTestId('shareReceipt'));
      expect(share.mock.calls[0]?.[0]).toMatchObject({
        message: expect.stringContaining('Total: ₫150,000'),
      });
      expect(share.mock.calls[0]?.[0]).toMatchObject({
        message: expect.stringMatching(/^Payment receipt\n/),
      });
      await fireEvent.press(screen.getByTestId('closePage'));
      expect(screen.getByTestId('viewReceipt')).toBeOnTheScreen();
    } finally {
      share.mockRestore();
    }
  });

  test('a refresh keeps the receipt, unless the payment was undone', async () => {
    const backend = paidBackend();
    const { session } = await open(backend);
    await fireEvent.press(await screen.findByTestId('viewReceipt'));
    const refresh = () =>
      act(async () => session.getSnapshot().controller?.refresh());
    await refresh();
    expect(await screen.findByTestId('receiptScreen')).toBeOnTheScreen();
    backend.routes[invoicePath(childA)] = () => json(invoiceJson(childA));
    await refresh();
    expect(await screen.findByTestId('invoiceScreen')).toBeOnTheScreen();
    expect(screen.queryByTestId('viewReceipt')).toBeNull();
  });

  test('a withdrawn invoice is explained and a failed one can be retried', async () => {
    const backend = twoChildren();
    const success = backend.routes[invoicePath(childA)];
    if (!success) throw new Error('missing route');
    backend.routes[invoicePath(childA)] = () => status(503);
    await open(backend);
    await screen.findByText(/unavailable right now/);
    backend.routes[invoicePath(childA)] = success;
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByText('January tuition')).toBeOnTheScreen();
    backend.routes[invoicePath(childA)] = () => status(404);
    await fireEvent.press(screen.getByTestId('closePage'));
    await fireEvent.press(screen.getByTestId(`invoice-${invoiceId}`));
    expect(await screen.findByText(/no longer shared/)).toBeOnTheScreen();
  });

  test.each(supportedLanguages)(
    'an invoice with nothing filled in still shows its total in %s',
    async (language) => {
      const t = translator(language);
      await open(
        paidBackend({
          description: null,
          months: [],
          classes: [],
          lines: [],
          discount: '0',
          rounding: '0',
          paidAt: null,
          center: { name: null, address: null, phone: null },
        }),
        language
      );
      expect(await screen.findByText(t('total'))).toBeOnTheScreen();
      expect(screen.queryByText(t('invoiceFor'))).toBeNull();
      expect(screen.queryByText(t('subtotal'))).toBeNull();
      await fireEvent.press(screen.getByTestId('viewReceipt'));
      expect(screen.getByText(t('receiptTitle'))).toBeOnTheScreen();
      expect(screen.queryByText(t('paidOn'))).toBeNull();
    }
  );

  // Contacts shows staff the same receipt; its invoice-details.test.tsx
  // expects this text too.
  test('the shared text is the receipt staff preview', () => {
    const { invoice } = parseInvoiceDetails(invoiceJson(childA, paid));
    const text = receiptText(translator('vi'), 'vi', invoice, 'Sam');
    expect(text.replaceAll('\u00a0', ' ')).toBe(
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
        'Mã hóa đơn: 00000000-0000-4000-8000-000000000033',
        '',
        'Xác nhận trung tâm đã nhận khoản thanh toán này. Đây không phải hóa đơn thuế (VAT).',
      ].join('\n')
    );
  });

  test('the shared text leaves out what the center did not fill in', () => {
    const { invoice } = parseInvoiceDetails(
      invoiceJson(childA, { ...paid, description: null })
    );
    const text = receiptText(translator('vi'), 'vi', invoice, 'Sam');
    expect(text).toContain('Học viên: Sam');
    expect(text).not.toContain('null');
  });
});
