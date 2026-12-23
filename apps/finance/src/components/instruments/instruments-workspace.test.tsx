// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HoldingsView } from './holdings-view';
import { AddLotDialog } from './instrument-dialogs';
import { OptimiserView } from './optimiser-view';
import { flatRates } from './rate-table.fixture';
import type { PortfolioResponse, ValuationResponse } from './types';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

const visibility = vi.hoisted(() => ({ isConfidential: false }));

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}));

vi.mock(
  '@tuturuuu/ui/finance/shared/charts/use-finance-confidential-visibility',
  () => ({
    FINANCE_HIDDEN_AMOUNT: '••••••',
    useFinanceConfidentialVisibility: () => visibility,
  })
);

function makeRedactedFixtures(): {
  portfolio: PortfolioResponse;
  valuation: ValuationResponse;
} {
  const portfolio: PortfolioResponse = {
    products: [],
    series: [],
    rate_tables: [],
    lots: [
      {
        id: '16810000-0000-4000-8000-000000000301',
        product_id: 'prod-1',
        series_id: null,
        rate_table_id: 'tbl-1',
        tier_index: null,
        quantity: null,
        face_value: null,
        purchase_date: '2026-01-15',
        underlying_series: 'C.SYN.CMB.2026.101.000',
        seller_name: null,
        bank_reference: null,
        is_confidential: true,
        is_redacted: true,
        parent_lot_id: null,
        status: 'holding',
        coupons: [
          {
            id: 'cp-review-1',
            lot_id: '16810000-0000-4000-8000-000000000301',
            pay_date: '2026-01-15',
            receipt_sequence: 1,
            quantity_held: null,
            amount_per_certificate: null,
            amount: null,
            status: 'needs_review',
            source: 'receipt',
            review_reason: 'same_day_purchase_coupon_ambiguous',
            receipt_description: null,
            receiving_wallet_id: null,
          },
        ],
        disposals: [],
      },
    ],
    can_view_confidential: false,
    has_hidden_confidential_lots: true,
  };

  // Defense-in-depth: even if sentinel totals were passed alongside
  // hasHiddenConfidentialLots=true, HoldingsView must still mask them
  // and never render any partial or sentinel aggregate figure.
  const valuation: ValuationResponse = {
    asOf: '2026-12-20',
    hasHiddenConfidentialLots: true,
    totals: {
      principal: 987_654_321,
      tableReturn: 123_456_789,
      couponsPaid: 11_222_333,
      proceeds: 999_888_777,
    },
    lots: [
      {
        lotId: '16810000-0000-4000-8000-000000000301',
        isRedacted: true,
        isConfidential: true,
        purchaseDate: '2026-01-15',
        underlyingSeries: 'C.SYN.CMB.2026.101.000',
        quantity: null,
        tierIndex: null,
        breakdown: null,
        rateChanges: null,
        lastSaleDate: null,
        payoffCurve: null,
      },
    ],
  };

  return { portfolio, valuation };
}

describe('HoldingsView confidential masking and O1 review queue', () => {
  afterEach(() => {
    cleanup();
    visibility.isConfidential = false;
  });

  it('masks aggregate totals when hasHiddenConfidentialLots is true and displays §11.5 wallet balance notice', () => {
    const { portfolio, valuation } = makeRedactedFixtures();

    render(
      <HoldingsView
        portfolio={portfolio}
        valuation={valuation}
        currency="VND"
        canManage={true}
        onSelectLot={vi.fn()}
        onResolveCouponReview={vi.fn(async () => {})}
      />
    );

    expect(
      document.body.contains(screen.getByText('holdings.wallet_balance_notice'))
    ).toBe(true);
    expect(
      document.body.contains(screen.getByText('holdings.review_queue_title'))
    ).toBe(true);
    expect(screen.getAllByText('••••••')).toHaveLength(5);

    // Negative leak assertions: sentinel aggregate figures must never render
    expect(screen.queryByText(/987,654,321/)).toBeNull();
    expect(screen.queryByText(/123,456,789/)).toBeNull();
    expect(screen.queryByText(/11,222,333/)).toBeNull();
    expect(screen.queryByText(/999,888,777/)).toBeNull();
  });

  it('masks all visible amounts when global confidential visibility is active', () => {
    visibility.isConfidential = true;
    const { portfolio, valuation } = makeRedactedFixtures();
    portfolio.has_hidden_confidential_lots = false;
    portfolio.lots[0]!.is_confidential = false;
    portfolio.lots[0]!.is_redacted = false;
    portfolio.lots[0]!.quantity = 3;
    portfolio.lots[0]!.face_value = 100_000_000;
    valuation.hasHiddenConfidentialLots = false;
    valuation.lots[0]!.isRedacted = false;
    valuation.lots[0]!.isConfidential = false;
    valuation.lots[0]!.breakdown = {
      daysHeld: 180,
      bandIndex: 1,
      rate: 910,
      quantity: 3,
      principal: 300_000_000,
      tableReturn: 13_463_014,
      couponsNetted: 0,
      proceeds: 313_463_014,
    };

    render(
      <HoldingsView
        portfolio={portfolio}
        valuation={valuation}
        currency="VND"
        canManage={false}
        onSelectLot={vi.fn()}
        onResolveCouponReview={vi.fn(async () => {})}
      />
    );

    expect(screen.queryByText(/987,654,321/)).toBeNull();
    expect(screen.queryByText(/313,463,014/)).toBeNull();
    expect(screen.getAllByText('••••••').length).toBeGreaterThanOrEqual(4);
  });

  it('Finding 20: AddLotDialog reuses the exact same idempotency key on resubmission after a dropped response', async () => {
    const sentIds: string[] = [];
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        sentIds.push(body.id);
        throw new Error('Network dropped');
      })
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        sentIds.push(body.id);
        return new Response(JSON.stringify({ id: body.id }), { status: 201 });
      });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const onCreated = vi.fn(async () => {});
      const onOpenChange = vi.fn();
      render(
        <AddLotDialog
          open={true}
          onOpenChange={onOpenChange}
          wsId="ws-1"
          products={[
            {
              id: 'prod-1',
              issuer_name: 'Synthetic Bank',
              product_name: 'Synthetic CD',
              currency: 'VND',
              face_value: 100_000_000,
              day_count_basis: 365,
              rounding_mode: 'half_up',
            },
          ]}
          rateTables={[flatRates('prod-1')]}
          series={[]}
          wallets={[
            {
              id: 'w-fund',
              name: 'Funding',
              currency: 'VND',
              type: 'STANDARD',
            },
          ]}
          canCreateConfidential={false}
          onCreated={onCreated}
        />
      );

      const form = document.body.querySelector('form')!;
      fireEvent.submit(form);
      await waitFor(() => expect(sentIds).toHaveLength(1));

      fireEvent.submit(form);
      await waitFor(() => expect(sentIds).toHaveLength(2));

      expect(sentIds[0]).toBeTruthy();
      expect(sentIds[1]).toBe(sentIds[0]);
      // After the lost reply the list is read again, and once more when saved.
      expect(onCreated).toHaveBeenCalledTimes(2);
      expect(onOpenChange).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('Finding 21: OptimiserView masks cash-need shortfall when hidden confidential lots exist while keeping visible options', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            from: '2026-07-04',
            horizon: '2027-12-31',
            alternativeRate: 5,
            reinvest: false,
            rollDay: 184,
            rateOffset: 0,
            hasHiddenConfidentialLots: true,
            totals: null,
            lots: [],
            cashNeed: {
              planned: [],
              shortfall: 250_000_000,
              incompleteDueToConfidentialLots: true,
              options: [
                {
                  lotId: 'lot-visible-1',
                  quantity: 1,
                  proceeds: 105_000_000,
                  cost: 0,
                },
              ],
              pastLastBand: [],
            },
            rollover: null,
          }),
          { status: 200 }
        )
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <OptimiserView wsId="ws-1" currency="VND" lots={[]} />
        </QueryClientProvider>
      );
      fireEvent.click(screen.getByText('plan.change'));
      const runBtn = screen.getByRole('button', {
        name: /actions\.recalculate/i,
      });
      fireEvent.click(runBtn);
      await waitFor(() =>
        expect(screen.getByText(/^plan\.sell_count/)).toBeTruthy()
      );
      expect(screen.getByText(/optimiser\.shortfall.*••••••/)).toBeTruthy();
      expect(screen.queryByText(/250,000,000/)).toBeNull();
      expect(screen.getByText(/105,000,000/)).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('L5: AddLotDialog keeps the same idempotency key after a dropped reply even if a field is edited, surfacing 409 conflict', async () => {
    const sentIds: string[] = [];
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        sentIds.push(body.id);
        throw new Error('Network dropped');
      })
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        sentIds.push(body.id);
        return new Response(
          JSON.stringify({ message: 'Idempotency key conflict' }),
          { status: 409 }
        );
      });
    vi.stubGlobal('fetch', fetchMock);
    try {
      render(
        <AddLotDialog
          open={true}
          onOpenChange={vi.fn()}
          wsId="ws-1"
          products={[
            {
              id: 'prod-1',
              issuer_name: 'Synthetic Bank',
              product_name: 'Synthetic CD',
              currency: 'VND',
              face_value: 100_000_000,
              day_count_basis: 365,
              rounding_mode: 'half_up',
            },
          ]}
          rateTables={[flatRates('prod-1')]}
          series={[]}
          wallets={[
            {
              id: 'w-fund',
              name: 'Funding',
              currency: 'VND',
              type: 'STANDARD',
            },
          ]}
          canCreateConfidential={false}
          onCreated={vi.fn(async () => {})}
        />
      );
      const form = document.body.querySelector('form')!;
      fireEvent.submit(form);
      await waitFor(() => expect(sentIds).toHaveLength(1));

      // Edit quantity after dropped reply, then resubmit -> MUST reuse identical key & show 409
      const qtyInput = document.body.querySelector('input[type="number"]')!;
      fireEvent.change(qtyInput, { target: { value: '2' } });
      fireEvent.submit(form);
      await waitFor(() => expect(sentIds).toHaveLength(2));

      expect(sentIds[1]).toBe(sentIds[0]);
      await waitFor(() =>
        expect(screen.getByText('errors.idempotency_conflict')).toBeTruthy()
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
