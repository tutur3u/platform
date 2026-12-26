import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import {
  formatListingPrice,
  readListingPrice,
  stockPriceInputText,
} from './listingPrice';
import { StorefrontListingFormScreen } from './StorefrontListingFormScreen';
import type { StorefrontListing, StorefrontProductOption } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const PRODUCTS: readonly StorefrontProductOption[] = [
  {
    id: 'prod-1',
    name: 'Notebook',
    stockRows: [
      {
        unitId: 'u-1',
        unitName: 'pcs',
        warehouseId: 'w-1',
        warehouseName: 'HQ',
        amount: 20,
        price: 45000,
      },
    ],
  },
];

const LISTING: StorefrontListing = {
  id: 'list-1',
  productId: 'prod-1',
  unitId: 'u-1',
  warehouseId: 'w-1',
  title: 'Notebook A5',
  price: 45000,
  compareAtPrice: 55000,
  status: 'published',
  maxPerOrder: 5,
  sortOrder: 3,
};

describe('StorefrontListingFormScreen', () => {
  it('rejects invalid or negative compareAtPrice instead of silently coercing to null', async () => {
    const onSave = jest.fn();
    const { getByTestId } = await wrap(
      <StorefrontListingFormScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        currency="USD"
        products={PRODUCTS}
        initialListing={LISTING}
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      getByTestId('listing-form-compare-price'),
      'abc'
    );
    await fireEvent.press(getByTestId('listing-form-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(getByTestId('listing-form-error')).toBeTruthy();

    await fireEvent.changeText(
      getByTestId('listing-form-compare-price'),
      '-500'
    );
    await fireEvent.press(getByTestId('listing-form-save'));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('parses Vietnamese comma decimals for price and compareAtPrice and preserves hidden fields', async () => {
    const onSave = jest.fn();
    const { getByTestId } = await wrap(
      <StorefrontListingFormScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        locale="vi"
        currency="USD"
        products={PRODUCTS}
        initialListing={LISTING}
        onSave={onSave}
      />
    );

    await fireEvent.changeText(getByTestId('listing-form-price'), '12,60');
    await fireEvent.changeText(
      getByTestId('listing-form-compare-price'),
      '15,40'
    );
    await fireEvent.press(getByTestId('listing-form-save'));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'list-1',
        price: 1260,
        compareAtPrice: 1540,
        sortOrder: 3,
      })
    );
  });

  it('preserves maxPerOrder edits across refresh and clears draft on scopeKey change', async () => {
    const onSave = jest.fn();
    const { getByTestId, rerender } = await wrap(
      <StorefrontListingFormScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        currency="USD"
        products={PRODUCTS}
        initialListing={LISTING}
        onSave={onSave}
      />
    );

    await fireEvent.changeText(getByTestId('listing-form-max-per-order'), '9');
    await rerender(
      <ThemeProvider mode="light">
        <StorefrontListingFormScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          currency="USD"
          products={PRODUCTS}
          initialListing={{ ...LISTING, maxPerOrder: 5 }}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(getByTestId('listing-form-max-per-order').props.value).toBe('9');

    await rerender(
      <ThemeProvider mode="light">
        <StorefrontListingFormScreen
          status="ready"
          scopeKey="acct-2:ws-2"
          currency="USD"
          products={PRODUCTS}
          initialListing={null}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(getByTestId('listing-form-title').props.value).toBe('');
  });

  it('reads EN/VI typed and pasted VND and USD prices via shared reader and preserves stored price unchanged', async () => {
    const onSave = jest.fn();
    const { getByTestId, rerender } = await wrap(
      <StorefrontListingFormScreen
        status="ready"
        scopeKey="acct-vi-vnd"
        locale="vi"
        currency="VND"
        products={PRODUCTS}
        initialListing={LISTING}
        onSave={onSave}
      />
    );

    // Open stored listing and save unchanged.
    await fireEvent.press(getByTestId('listing-form-save'));
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'list-1',
        price: 45000,
        compareAtPrice: 55000,
      })
    );

    for (const [locale, currency, cases] of [
      [
        'en',
        'VND',
        [
          ['50.000', 50000],
          ['50,000', 50000],
        ],
      ],
      [
        'vi',
        'VND',
        [
          ['50.000', 50000],
          ['50,000', 50000],
        ],
      ],
      [
        'en',
        'USD',
        [
          ['100.50', 10050],
          ['100,50', 10050],
          ['1.250,50', 125050],
          ['1,250.50', 125050],
        ],
      ],
      [
        'vi',
        'USD',
        [
          ['100.50', 10050],
          ['100,50', 10050],
          ['1.250,50', 125050],
          ['1,250.50', 125050],
        ],
      ],
    ] as const) {
      await rerender(
        <ThemeProvider mode="light">
          <StorefrontListingFormScreen
            status="ready"
            scopeKey={`acct-${locale}-${currency}`}
            locale={locale}
            currency={currency}
            products={PRODUCTS}
            initialListing={LISTING}
            onSave={onSave}
          />
        </ThemeProvider>
      );
      for (const [rawPrice, expectedPrice] of cases) {
        await fireEvent.changeText(getByTestId('listing-form-price'), rawPrice);
        await fireEvent.changeText(
          getByTestId('listing-form-compare-price'),
          ''
        );
        await fireEvent.press(getByTestId('listing-form-save'));
        expect(onSave).toHaveBeenLastCalledWith(
          expect.objectContaining({
            price: expectedPrice,
            compareAtPrice: null,
          })
        );
      }
    }

    // Ambiguous 1,000 in USD VI and cents in VND are refused.
    const callsBefore = onSave.mock.calls.length;
    await fireEvent.changeText(getByTestId('listing-form-price'), '1,000');
    await fireEvent.press(getByTestId('listing-form-save'));
    expect(onSave).toHaveBeenCalledTimes(callsBefore);
  });

  it('shows and saves cents, and fills in the stock price as an amount', async () => {
    const onSave = jest.fn();
    const { getByTestId } = await wrap(
      <StorefrontListingFormScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        currency="USD"
        products={PRODUCTS}
        initialListing={{ ...LISTING, price: 4950, compareAtPrice: 6000 }}
        onSave={onSave}
      />
    );
    expect(getByTestId('listing-form-price').props.value).toBe('49.5');
    expect(getByTestId('listing-form-compare-price').props.value).toBe('60');
    await fireEvent.press(getByTestId('listing-form-save'));
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ price: 4950, compareAtPrice: 6000 })
    );

    expect(stockPriceInputText(12, 'USD', 'en')).toBe('12');
    expect(readListingPrice('12', 'USD', 'en')).toBe(1200);
    expect(stockPriceInputText(45000, 'VND', 'vi')).toBe('45000');
    expect(readListingPrice('45000', 'VND', 'vi')).toBe(45000);
    expect(stockPriceInputText(0, 'USD', 'en')).toBe('');
    expect(formatListingPrice(4900, 'USD', 'en')).toContain('49.00');
  });

  it('shows only the general area title and hides listing title, subtitle, and form when status is no-permission', async () => {
    const { getByText, queryByTestId, queryByText } = await wrap(
      <StorefrontListingFormScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        currency="USD"
        products={PRODUCTS}
        initialListing={LISTING}
        canManage
        onSave={jest.fn()}
      />
    );

    expect(getByText('Storefront')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText('Edit listing')).toBeNull();
    expect(queryByText('Notebook A5')).toBeNull();
    expect(
      queryByText(
        'Choose a stocked product and set how it appears in this storefront.'
      )
    ).toBeNull();
    expect(queryByTestId('listing-form-title')).toBeNull();
    expect(queryByTestId('listing-form-save')).toBeNull();
  });

  it('closes open picker sheet, unlocks save, and ignores late save rejection when scopeKey changes', async () => {
    let rejectSave: ((err: Error) => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        })
    );
    const onSaveError = jest.fn();

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <StorefrontListingFormScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        currency="USD"
        products={PRODUCTS}
        initialListing={LISTING}
        onSave={onSave}
        onSaveError={onSaveError}
      />
    );

    await fireEvent.press(getByTestId('listing-form-status'));
    expect(
      getByTestId('listing-form-status').props.accessibilityState.expanded
    ).toBe(true);

    await fireEvent.press(getByTestId('listing-form-save'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <StorefrontListingFormScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          currency="USD"
          products={PRODUCTS}
          initialListing={null}
          onSave={onSave}
          onSaveError={onSaveError}
        />
      </ThemeProvider>
    );

    expect(
      getByTestId('listing-form-status').props.accessibilityState.expanded
    ).toBe(false);

    await act(async () => {
      rejectSave?.(new Error('Stale listing error'));
      await Promise.resolve();
    });

    expect(onSaveError).not.toHaveBeenCalled();
    expect(queryByTestId('screen-error-banner')).toBeNull();
  });
});
