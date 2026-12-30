import React from 'react';
import { render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { StorefrontListScreen } from './StorefrontListScreen';
import type { Storefront } from './types';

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
  listingsCount: 1200,
};

describe('StorefrontListScreen', () => {
  it('formats Vietnamese summary numbers and localized listing count', async () => {
    const { getByText } = await wrap(
      <StorefrontListScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        locale="vi"
        storefronts={[STOREFRONT]}
        searchQuery=""
        onSearchChange={jest.fn()}
        statusFilter="all"
        onStatusFilterChange={jest.fn()}
        onSelectStorefront={jest.fn()}
      />
    );

    expect(getByText('1.200')).toBeTruthy();
  });

  it('uses generic no-permission description', async () => {
    const { getByText, queryByText } = await wrap(
      <StorefrontListScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        storefronts={[]}
        searchQuery=""
        onSearchChange={jest.fn()}
        statusFilter="all"
        onStatusFilterChange={jest.fn()}
        onSelectStorefront={jest.fn()}
      />
    );

    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText(/project management/i)).toBeNull();
  });

  it('hides create button, number cards, search, tabs, and cached stores when status is no-permission', async () => {
    const { getByText, queryByTestId, queryByText } = await wrap(
      <StorefrontListScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        storefronts={[STOREFRONT]}
        searchQuery="Booth"
        onSearchChange={jest.fn()}
        statusFilter="published"
        onStatusFilterChange={jest.fn()}
        canManage
        onCreateStorefront={jest.fn()}
        onSelectStorefront={jest.fn()}
      />
    );

    expect(getByText('Storefront')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByTestId('storefronts-create')).toBeNull();
    expect(queryByTestId('storefronts-search')).toBeNull();
    expect(queryByTestId('storefronts-status-tabs')).toBeNull();
    expect(queryByText('1,200')).toBeNull();
    expect(queryByText('Stores')).toBeNull();
    expect(queryByText('Published')).toBeNull();
    expect(queryByText('Listings')).toBeNull();
    expect(queryByText('Booth Shop')).toBeNull();
  });

  it('resets rendered list cleanly when scopeKey changes', async () => {
    const secondStore: Storefront = {
      ...STOREFRONT,
      id: 'sf-2',
      name: 'Campus Kiosk',
      slug: 'campus-kiosk',
      listingsCount: 5,
    };
    const { getByText, queryByText, rerender } = await wrap(
      <StorefrontListScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        storefronts={[STOREFRONT]}
        searchQuery=""
        onSearchChange={jest.fn()}
        statusFilter="all"
        onStatusFilterChange={jest.fn()}
        onSelectStorefront={jest.fn()}
      />
    );

    expect(getByText('Booth Shop')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <StorefrontListScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          storefronts={[secondStore]}
          searchQuery=""
          onSearchChange={jest.fn()}
          statusFilter="all"
          onStatusFilterChange={jest.fn()}
          onSelectStorefront={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByText('Booth Shop')).toBeNull();
    expect(getByText('Campus Kiosk')).toBeTruthy();
  });
});
