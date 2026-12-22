// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CmsStorefrontClient } from './cms-storefront-client';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

function renderListing(currency: string, price: number) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(['cms-commerce-products', 'ws-1'], []);
  queryClient.setQueryData(['cms-storefront', 'ws-1'], {
    listings: [
      {
        id: 'listing-1',
        price,
        productId: 'product-1',
        status: 'published',
        title: 'Poster',
      },
    ],
    storefront: {
      currency,
      id: 'storefront-1',
      name: 'Shop',
      slug: 'shop',
      status: 'published',
      visibility: 'public',
    },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <CmsStorefrontClient workspaceId="ws-1" />
    </QueryClientProvider>
  );
}

describe('CmsStorefrontClient', () => {
  afterEach(cleanup);

  it.each([
    ['USD', 1081, /^\$10\.81$/u],
    ['VND', 185_000, /^185\.000\s₫$/u],
  ])('shows a saved %s price as shoppers see it', (currency, price, shown) => {
    renderListing(currency, price);

    expect(screen.getByText(shown)).toBeTruthy();
  });
});
