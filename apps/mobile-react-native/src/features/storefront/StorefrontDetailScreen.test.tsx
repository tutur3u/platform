import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { StorefrontDetailScreen } from './StorefrontDetailScreen';
import type { Storefront, StorefrontListing } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const STOREFRONT: Storefront = {
  id: 'sf-1',
  name: 'Booth Shop',
  slug: 'booth-shop',
  currency: 'VND',
  status: 'published',
  visibility: 'public',
  checkoutMode: 'disabled',
  themePreset: 'minimal',
  layoutStyle: 'grid',
  surfaceStyle: 'solid',
  cornerStyle: 'rounded',
  showInventoryBadges: true,
  analyticsEnabled: true,
  listingsCount: 12,
};

const LISTING: StorefrontListing = {
  id: 'list-1',
  productId: 'p-1',
  unitId: 'u-1',
  warehouseId: 'w-1',
  title: 'Sticker Pack',
  price: 45000,
  status: 'published',
  maxPerOrder: 3,
};

describe('StorefrontDetailScreen', () => {
  it('renders localized Vietnamese status, visibility, formatted price, and storefront.listingsCount', async () => {
    const { getByText, queryByText } = await wrap(
      <StorefrontDetailScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        locale="vi"
        storefront={STOREFRONT}
        listings={[LISTING]}
        hasStockedProducts
        canManage
      />
    );

    expect(queryByText('published')).toBeNull();
    expect(queryByText('public')).toBeNull();
    expect(getByText('45.000 \u20ab · Đã xuất bản')).toBeTruthy();
    expect(getByText(/12/)).toBeTruthy();
  });

  it('awaits async listing delete and shows error inside dialog when rejected', async () => {
    const onDeleteListing = jest
      .fn()
      .mockRejectedValue(new Error('Listing locked'));
    const { getByTestId, getAllByText } = await wrap(
      <StorefrontDetailScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        storefront={STOREFRONT}
        listings={[LISTING]}
        hasStockedProducts
        canManage
        onDeleteListing={onDeleteListing}
      />
    );

    await fireEvent.press(getByTestId('storefront-listing-delete-list-1'));
    const deleteButtons = getAllByText('Delete');
    await fireEvent.press(deleteButtons[deleteButtons.length - 1]!);

    expect(onDeleteListing).toHaveBeenCalledWith(LISTING);
    expect(getByTestId('storefront-listing-delete-error')).toBeTruthy();
  });

  it('offers no product form for a bundle', async () => {
    const { getByTestId, queryByTestId } = await wrap(
      <StorefrontDetailScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        storefront={STOREFRONT}
        listings={[LISTING, { ...LISTING, id: 'b-1', listingType: 'bundle' }]}
        hasStockedProducts
        canManage
        onEditListing={jest.fn()}
        onDeleteListing={jest.fn()}
      />
    );
    expect(getByTestId('storefront-listing-edit-list-1')).toBeTruthy();
    expect(queryByTestId('storefront-listing-edit-b-1')).toBeNull();
    expect(getByTestId('storefront-listing-delete-b-1')).toBeTruthy();
    expect(getByTestId('storefront-bundles-edited-on-website')).toBeTruthy();
  });

  it('hides management actions when canManage is false', async () => {
    const { queryByTestId } = await wrap(
      <StorefrontDetailScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        storefront={STOREFRONT}
        listings={[LISTING]}
        hasStockedProducts
        canManage={false}
        onEditStorefront={jest.fn()}
        onDeleteStorefront={jest.fn()}
        onCreateListing={jest.fn()}
        onEditListing={jest.fn()}
        onDeleteListing={jest.fn()}
      />
    );

    expect(queryByTestId('storefront-edit-button')).toBeNull();
    expect(queryByTestId('storefront-delete-button')).toBeNull();
    expect(queryByTestId('storefront-listing-create')).toBeNull();
    expect(queryByTestId('storefront-listing-edit-list-1')).toBeNull();
    expect(queryByTestId('storefront-listing-delete-list-1')).toBeNull();
  });

  it('shows only the general area title and hides shop name, listings, and buttons when status is no-permission', async () => {
    const { getByText, queryByTestId, queryByText } = await wrap(
      <StorefrontDetailScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        storefront={STOREFRONT}
        listings={[LISTING]}
        hasStockedProducts
        canManage
        onPreview={jest.fn()}
        onEditStorefront={jest.fn()}
        onDeleteStorefront={jest.fn()}
        onCreateListing={jest.fn()}
        onEditListing={jest.fn()}
        onDeleteListing={jest.fn()}
      />
    );

    expect(getByText('Storefront')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText('Booth Shop')).toBeNull();
    expect(queryByText('Sticker Pack')).toBeNull();
    expect(queryByTestId('storefront-edit-button')).toBeNull();
    expect(queryByTestId('storefront-delete-button')).toBeNull();
    expect(queryByTestId('storefront-listing-create')).toBeNull();
  });

  it('closes open delete dialog and ignores late rejection when scopeKey changes', async () => {
    let rejectDelete: ((err: Error) => void) | undefined;
    const onDeleteListing = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectDelete = reject;
        })
    );
    const onDeleteError = jest.fn();

    const { getByTestId, getAllByText, queryByTestId, rerender } = await wrap(
      <StorefrontDetailScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        storefront={STOREFRONT}
        listings={[LISTING]}
        hasStockedProducts
        canManage
        onDeleteListing={onDeleteListing}
        onDeleteError={onDeleteError}
      />
    );

    await fireEvent.press(getByTestId('storefront-listing-delete-list-1'));
    const deleteButtons = getAllByText('Delete');
    await fireEvent.press(deleteButtons[deleteButtons.length - 1]!);
    expect(getByTestId('storefront-listing-delete-dialog')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <StorefrontDetailScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          storefront={null}
          listings={[]}
          hasStockedProducts={false}
          canManage
          onDeleteListing={onDeleteListing}
          onDeleteError={onDeleteError}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('storefront-listing-delete-dialog')).toBeNull();

    await act(async () => {
      rejectDelete?.(new Error('Stale delete error'));
      await Promise.resolve();
    });

    expect(onDeleteError).not.toHaveBeenCalled();
    expect(queryByTestId('screen-error-banner')).toBeNull();
  });
});
