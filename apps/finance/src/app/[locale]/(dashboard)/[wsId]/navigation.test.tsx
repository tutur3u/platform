import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));

import { getNavigationLinks } from './navigation';

const feeLockHrefs = async (feeLockEnabled: boolean, canView: boolean) =>
  (
    await getNavigationLinks({
      feeLockEnabled,
      invoicesEnabled: true,
      permissions: {
        withoutPermission: (p: string) => p === 'view_invoices' && !canView,
      } as never,
      personalOrWsId: 'ws-fixture',
    })
  )
    .map((link) => link?.href)
    .filter((href) => href?.endsWith('/fee-lock'));

describe('finance navigation fee-lock item', () => {
  it('appears only with ENABLE_FEE_LOCK on and view_invoices held', async () => {
    expect(await feeLockHrefs(false, true)).toEqual([]);
    expect(await feeLockHrefs(true, false)).toEqual([]);
    expect(await feeLockHrefs(true, true)).toEqual([
      '/ws-fixture/invoices/fee-lock',
    ]);
  });
});

describe('finance navigation promotions', () => {
  it('has no Promotions item; Inventory owns promotions', async () => {
    const links = await getNavigationLinks({
      permissions: { withoutPermission: () => false } as never,
      personalOrWsId: 'ws-fixture',
    });

    expect(links.some((link) => link?.href?.endsWith('/promotions'))).toBe(
      false
    );
  });
});

describe('finance navigation invoices module', () => {
  const hrefs = async (invoicesEnabled: boolean) =>
    (
      await getNavigationLinks({
        feeLockEnabled: true,
        invoicesEnabled,
        permissions: { withoutPermission: () => false } as never,
        personalOrWsId: 'ws-fixture',
      })
    )
      .map((link) => link?.href)
      .filter((href) => href?.includes('/invoices'));

  it('omits Invoices and Fee lock while the module is off (default)', async () => {
    expect(await hrefs(false)).toEqual([]);
    expect(
      (
        await getNavigationLinks({
          permissions: { withoutPermission: () => false } as never,
          personalOrWsId: 'ws-fixture',
        })
      ).some((link) => link?.href?.includes('/invoices'))
    ).toBe(false);
  });

  it('lists Invoices and Fee lock when the module is on', async () => {
    expect(await hrefs(true)).toEqual([
      '/ws-fixture/invoices',
      '/ws-fixture/invoices/fee-lock',
    ]);
  });
});

describe('finance navigation certificates item', () => {
  it('appears only with ENABLE_FINANCE_INSTRUMENTS on and view_transactions held', async () => {
    const prev = process.env.ENABLE_FINANCE_INSTRUMENTS;
    try {
      delete process.env.ENABLE_FINANCE_INSTRUMENTS;
      const offLinks = await getNavigationLinks({
        permissions: { withoutPermission: () => false } as never,
        personalOrWsId: 'ws-fixture',
      });
      expect(offLinks.some((l) => l?.href?.endsWith('/instruments'))).toBe(
        false
      );

      process.env.ENABLE_FINANCE_INSTRUMENTS = 'true';
      const noPermLinks = await getNavigationLinks({
        permissions: {
          withoutPermission: (p: string) => p === 'view_transactions',
        } as never,
        personalOrWsId: 'ws-fixture',
      });
      expect(noPermLinks.some((l) => l?.href?.endsWith('/instruments'))).toBe(
        false
      );

      const onLinks = await getNavigationLinks({
        permissions: { withoutPermission: () => false } as never,
        personalOrWsId: 'ws-fixture',
      });
      expect(onLinks.some((l) => l?.href === '/ws-fixture/instruments')).toBe(
        true
      );
    } finally {
      if (prev === undefined) delete process.env.ENABLE_FINANCE_INSTRUMENTS;
      else process.env.ENABLE_FINANCE_INSTRUMENTS = prev;
    }
  });
});
