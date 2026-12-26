import { getMessages } from '../../l10n';
import { MASKED_AMOUNT, UNREADABLE_AMOUNT } from '../../logic/shared/money';
import {
  computeSaleLineTotalMinor,
  computeSalesTotalsByCurrency,
  currenciesMatch,
  describeSaleMutationError,
  filterInventorySales,
  formatExactMoney,
  formatInventoryQuantity,
  isFinishedInventorySale,
  isScheduledSaleReadOnly,
  parseInventoryQuantity,
  parseServerDecimalRational,
  processScanFrame,
  resolveInventoryScanCode,
} from './partsLogic';
import type {
  InventorySaleDetail,
  InventorySaleLine,
  InventorySaleSummary,
} from './partsTypes';
import { INVENTORY_SCAN_MAX_SEARCH_LENGTH } from './types';

function makeSale(
  overrides: Partial<InventorySaleSummary> & { id: string }
): InventorySaleSummary {
  return {
    paidAmount: '0',
    itemsCount: 1,
    totalQuantity: 1,
    owners: [],
    source: 'finance_invoice',
    ...overrides,
  };
}

describe('inventory partsLogic', () => {
  describe('exact money totals and currency separation', () => {
    it('sums decimal strings in exact BigInt minor units without floating-point drift', () => {
      const result = computeSalesTotalsByCurrency([
        makeSale({ id: 's-1', currency: 'USD', paidAmount: '0.10' }),
        makeSale({ id: 's-2', currency: 'USD', paidAmount: '0.20' }),
        makeSale({ id: 's-3', currency: 'usd', paidAmount: 19.99 }),
      ]);

      expect(result.byCurrency).toEqual([
        { currency: 'USD', totalMinor: 2029n },
      ]);
      expect(result.unknownCurrencyCount).toBe(0);
      expect(result.unreadableAmountCount).toBe(0);
      expect(result.sampleCount).toBe(3);
    });

    it('separates currencies, deduplicates by sale id, and excludes pending and unknown currencies', () => {
      const result = computeSalesTotalsByCurrency(
        [
          makeSale({ id: 'usd', currency: 'USD', paidAmount: 2 }),
          makeSale({ id: 'vnd', currency: 'VND', paidAmount: 3000 }),
          makeSale({ id: 'unknown', currency: null, paidAmount: 123 }),
          makeSale({ id: 'bad-code', currency: 'US', paidAmount: 50 }),
          makeSale({ id: 'pending-cb', currency: 'USD', paidAmount: 777 }),
          makeSale({
            id: 'pending-flag',
            currency: 'USD',
            paidAmount: 999,
            pendingCreate: true,
          }),
          makeSale({ id: 'usd', currency: 'USD', paidAmount: 2 }),
        ],
        (id) => id === 'pending-cb'
      );

      expect(result.byCurrency).toEqual([
        { currency: 'USD', totalMinor: 200n },
        { currency: 'VND', totalMinor: 3000n },
      ]);
      expect(result.unknownCurrencyCount).toBe(2);
      expect(result.sampleCount).toBe(7);
      expect(currenciesMatch('usd', 'USD')).toBe(true);
      expect(currenciesMatch('USD', 'VND')).toBe(false);
    });

    it('computes line totals using locale-independent server decimals and refuses mismatched currencies', () => {
      const line: InventorySaleLine = {
        productId: 'p-1',
        productName: 'Oat milk',
        quantity: '3.5',
        price: '0.30',
        unitId: 'u-1',
        warehouseId: 'w-1',
      };

      expect(computeSaleLineTotalMinor(line, 'USD')).toBe(105n);
      expect(
        computeSaleLineTotalMinor({ ...line, currency: 'EUR' }, 'USD')
      ).toBeNull();
      expect(computeSaleLineTotalMinor(line, 'VND')).toBe(1n);

      // Server 3-decimal quantity "1.250" is always 1.25, never 1,250 even in Vietnamese.
      const threeDecimalLine: InventorySaleLine = {
        ...line,
        quantity: '1.250',
        price: '4.00',
      };
      expect(computeSaleLineTotalMinor(threeDecimalLine, 'USD')).toBe(500n);
      expect(parseServerDecimalRational('1.250')).toEqual({ num: 5n, den: 4n });
    });

    it('hides amounts in both display text and accessibilityLabel when showAmounts is false', () => {
      const formatted = formatExactMoney(25000n, 'VND', {
        locale: 'en',
        showAmounts: false,
        hiddenLabel: 'Hidden amount',
        unreadableLabel: 'Unavailable amount',
      });
      expect(formatted.text).toBe(MASKED_AMOUNT);
      expect(formatted.accessibilityLabel).toBe('Hidden amount');
      expect(formatted.accessibilityLabel).not.toContain('25');
    });
  });

  describe('shared quantity parser', () => {
    it('parses unambiguous typed quantities through amountExpression and refuses ambiguous 3-decimal inputs', () => {
      expect(parseInventoryQuantity('100,50', 'vi')).toEqual({
        num: 201n,
        den: 2n,
      });
      expect(parseInventoryQuantity('100.50', 'en')).toEqual({
        num: 201n,
        den: 2n,
      });
      expect(parseInventoryQuantity('100,50', 'en')).toEqual({
        num: 201n,
        den: 2n,
      });
      expect(parseInventoryQuantity('1.250,5', 'vi')).toEqual({
        num: 2501n,
        den: 2n,
      });
      expect(parseInventoryQuantity('1,250.5', 'en')).toEqual({
        num: 2501n,
        den: 2n,
      });
      expect(parseInventoryQuantity('0.125', 'en')).toEqual({
        num: 1n,
        den: 8n,
      });
      expect(parseInventoryQuantity('0,125', 'vi')).toEqual({
        num: 1n,
        den: 8n,
      });
      // Ambiguous inputs that could mean a thousandth of themselves are refused.
      expect(parseInventoryQuantity('1.250', 'en')).toBeNull();
      expect(parseInventoryQuantity('1,250', 'vi')).toBeNull();
      expect(parseInventoryQuantity('50.000', 'en')).toBeNull();
      expect(parseInventoryQuantity('50,000', 'vi')).toBeNull();
      expect(parseInventoryQuantity('10+2', 'en')).toBeNull();
      expect(parseInventoryQuantity('abc', 'en')).toBeNull();
    });

    it('formats canonical server whole and fractional quantities cleanly in EN and VI', () => {
      expect(formatInventoryQuantity(3, 'en')).toBe('3');
      expect(formatInventoryQuantity('3.50', 'en')).toBe('3.5');
      expect(formatInventoryQuantity('3.50', 'vi')).toBe('3,5');
      expect(formatInventoryQuantity('1.250', 'vi')).toBe('1,25');
      expect(formatInventoryQuantity('1.250', 'en')).toBe('1.25');
      expect(formatInventoryQuantity('bad', 'en')).toBe(UNREADABLE_AMOUNT);
    });
  });

  describe('scan resolution and frame deduplication', () => {
    const productUuid = '3f2b8c1e-6a4d-4e2f-9b1a-7c5d0e8f9a10';

    it('resolves plain codes to search and rejects codes over 500 chars', () => {
      expect(resolveInventoryScanCode('   ')).toBeNull();
      expect(resolveInventoryScanCode(' 8934567890123 ')).toEqual({
        kind: 'search',
        query: '8934567890123',
      });
      const max = 'A'.repeat(INVENTORY_SCAN_MAX_SEARCH_LENGTH);
      expect(resolveInventoryScanCode(max)).toEqual({
        kind: 'search',
        query: max,
      });
      expect(resolveInventoryScanCode(`${max}A`)).toEqual({
        kind: 'unsupported',
      });
    });

    it('extracts lowercased product UUID from Tuturuuu HTTPS links and rejects all other URI schemes', () => {
      for (const link of [
        `https://tuturuuu.com/inventory/products/${productUuid.toUpperCase()}`,
        `https://tuturuuu.com/ws-1/inventory/products/${productUuid}`,
        `https://www.tuturuuu.com/vi/ws-1/inventory/products/${productUuid.toUpperCase()}`,
      ]) {
        expect(resolveInventoryScanCode(link)).toEqual({
          kind: 'product',
          productId: productUuid,
        });
      }

      for (const payload of [
        `http://tuturuuu.com/ws-1/inventory/products/${productUuid}`,
        `https://example.com/ws-1/inventory/products/${productUuid}`,
        'https://tuturuuu.com/ws-1/inventory/products/create',
        'https://tuturuuu.com/ws-1/inventory/products/..%2Fsecrets',
        'otpauth://totp/Acme:ada?secret=JBSWY3DPEHPK3PXP',
        'WIFI:T:WPA;S:Booth;P:hunter2;;',
        'javascript:alert(1)',
        'mailto:ada@example.com',
        'tel:+84123456789',
        'BEGIN:VCARD',
      ]) {
        expect(resolveInventoryScanCode(payload)).toEqual({
          kind: 'unsupported',
        });
      }
    });

    it('counts consecutive identical camera frames once until the code leaves the picture', () => {
      let state = { activeCode: null as string | null };

      const first = processScanFrame(state, '8934567890123');
      expect(first.accepted).toBe(true);
      expect(first.code).toBe('8934567890123');
      state = first.nextState;

      const repeat = processScanFrame(state, '8934567890123');
      expect(repeat.accepted).toBe(false);
      state = repeat.nextState;

      const empty = processScanFrame(state, '');
      expect(empty.accepted).toBe(false);
      state = empty.nextState;

      const again = processScanFrame(state, '8934567890123');
      expect(again.accepted).toBe(true);
      expect(again.code).toBe('8934567890123');
    });
  });

  describe('sales filtering, scheduled read-only, and refusal errors', () => {
    it('filters sales across notice, customer, creator, wallet, and owners', () => {
      const sales = [
        makeSale({
          id: '1',
          notice: 'Morning latte',
          customerName: 'Linh',
          creatorName: 'Minh',
          walletName: 'Cash box',
          owners: ['Booth A'],
        }),
        makeSale({
          id: '2',
          notice: 'Stickers',
          walletName: 'Bank',
        }),
      ];

      expect(filterInventorySales(sales, 'booth a').map((s) => s.id)).toEqual([
        '1',
      ]);
      expect(filterInventorySales(sales, 'bank').map((s) => s.id)).toEqual([
        '2',
      ]);
      expect(
        isFinishedInventorySale(
          makeSale({ id: 'a', source: 'finance_invoice' })
        )
      ).toBe(true);
      expect(
        isFinishedInventorySale(
          makeSale({ id: 'b', source: 'checkout_session' })
        )
      ).toBe(false);
    });

    it('marks scheduled period sales as read-only and localizes currency refusal codes', () => {
      const detail: InventorySaleDetail = {
        id: 'sale-1',
        paidAmount: 10,
        itemsCount: 1,
        totalQuantity: 1,
        owners: [],
        lines: [],
        source: 'finance_invoice',
        period: { id: 'sp-1', name: 'TuCon', pricingMode: 'scheduled' },
      };
      expect(isScheduledSaleReadOnly(detail)).toBe(true);
      expect(
        isScheduledSaleReadOnly(
          {
            ...detail,
            period: { id: 'sp-2', name: 'Legacy', pricingMode: 'legacy' },
          },
          [
            {
              id: 'sp-2',
              name: 'Legacy',
              saleCount: 1,
              archived: false,
              pricingMode: 'legacy',
            },
          ],
          false
        )
      ).toBe(true);

      const m = getMessages('en');
      expect(
        describeSaleMutationError(
          { code: 'INVOICE_CURRENCY_CHANGE_NOT_ALLOWED', statusCode: 409 },
          m
        )
      ).toBe(m.financeInvoiceCurrencyRefused);
    });
  });
});
