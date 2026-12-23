import { describe, expect, it, vi } from 'vitest';
import CheckoutPage from './checkout/page';
import CheckoutsPage from './checkouts/page';
import CommercePage from './commerce/page';
import SalesPage from './sales/page';

const redirectMock = vi.hoisted(() =>
  vi.fn((href: string) => {
    throw new Error(`redirect:${href}`);
  })
);

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: redirectMock,
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(async () => {}),
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: vi.fn(async () => null),
}));

describe('Inventory commerce route redirects', () => {
  it('redirects legacy checkout pages to the checkout commerce tab', async () => {
    await expect(
      CheckoutPage({ params: Promise.resolve({ wsId: 'acme' }) })
    ).rejects.toThrow('redirect:/acme/commerce?tab=checkouts');
    await expect(
      CheckoutsPage({ params: Promise.resolve({ wsId: 'acme' }) })
    ).rejects.toThrow('redirect:/acme/commerce?tab=checkouts');
  });

  it('renders sales as a first-class Inventory workspace', async () => {
    const page = await SalesPage({
      params: Promise.resolve({ wsId: 'acme' }),
    });

    expect(page.props).toMatchObject({ view: 'sales', wsId: 'acme' });
  });

  it('redirects the legacy Commerce sales tab to first-class Sales', async () => {
    await expect(
      CommercePage({
        params: Promise.resolve({ wsId: 'acme' }),
        searchParams: Promise.resolve({ tab: 'sales' }),
      })
    ).rejects.toThrow('redirect:/acme/sales');
  });
});
