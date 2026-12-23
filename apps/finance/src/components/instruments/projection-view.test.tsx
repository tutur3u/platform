// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectionView } from './projection-view';
import type { ProjectionResponse } from './types';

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

function makeSampleProjection(hidden: boolean): ProjectionResponse {
  return {
    asOf: '2026-12-20',
    settings: {
      reinvest: true,
      rollDay: 184,
      rateOffset: 0,
      inflation: 4,
      horizonYears: 20,
      alternativeRate: 0,
      wholeCertificates: true,
    },
    hasHiddenConfidentialLots: hidden,
    // Defense-in-depth: pass sentinel tiles even when hidden=true so any
    // removal of client-side hideTotals masking leaks immediately and fails.
    tiles: {
      principal: hidden ? 987_654_321 : 500_000_000,
      returnToDate: hidden ? 123_456_789 : 20_000_000,
      couponsPaid: hidden ? 11_222_333 : 15_000_000,
      saleValueToday: hidden ? 999_888_777 : 505_000_000,
      plannedReturn: 48_000_000,
      nextRateChange: {
        lotId: 'lot-syn-1',
        date: '2027-02-01',
        rateBefore: 830,
        rateAfter: 910,
        kind: 'rise',
      },
    },
    lots: [
      {
        lotId: 'lot-syn-1',
        isRedacted: hidden,
        isConfidential: hidden,
        purchaseDate: '2026-08-01',
        quantity: hidden ? null : 5,
        tierIndex: hidden ? null : 1,
        daysHeld: hidden ? null : 141,
        rateNow: hidden ? null : 830,
        returnToDate: hidden ? null : 20_000_000,
        nextRateChange: null,
        planSaleDate: hidden ? null : '2027-08-25',
        planRate: hidden ? null : 910,
        planReturn: hidden ? null : 48_000_000,
      },
    ],
    lotReturnSeries: [
      {
        date: '2026-08-01',
        isProjected: false,
        byLot: { 'lot-syn-1': 0 },
        total: 0,
      },
      {
        date: '2026-12-20',
        isProjected: false,
        byLot: { 'lot-syn-1': 20_000_000 },
        total: 20_000_000,
      },
      {
        date: '2027-08-25',
        isProjected: true,
        byLot: { 'lot-syn-1': 48_000_000 },
        total: 48_000_000,
      },
    ],
    returnVsCoupons: {
      crossoverDate: '2026-11-10',
      series: [
        {
          date: '2026-08-01',
          isProjected: false,
          cumulativeReturn: 0,
          cumulativeCoupons: 0,
        },
        {
          date: '2026-11-10',
          isProjected: false,
          cumulativeReturn: 15_000_000,
          cumulativeCoupons: 15_000_000,
        },
      ],
    },
    scenarios: {
      today: {
        rateOffsetBp: 0,
        reinvest: true,
        wholeCertificates: true,
        startValue: 520_000_000,
        weeklySeries: [
          { date: '2026-12-20', nominal: 520_000_000, real: 520_000_000 },
          { date: '2046-12-20', nominal: 3_000_000_000, real: 1_369_000_000 },
        ],
        milestones: [
          {
            years: 5,
            date: '2031-12-20',
            nominal: 810_000_000,
            real: 665_000_000,
            effectiveAnnualRate: 0.092,
            doublingYears: 7.9,
          },
          {
            years: 10,
            date: '2036-12-20',
            nominal: 1_260_000_000,
            real: 851_000_000,
            effectiveAnnualRate: 0.093,
            doublingYears: 7.8,
          },
          {
            years: 20,
            date: '2046-12-20',
            nominal: 3_000_000_000,
            real: 1_369_000_000,
            effectiveAnnualRate: 0.094,
            doublingYears: 7.7,
          },
        ],
      },
      minus2: {
        rateOffsetBp: -200,
        reinvest: true,
        wholeCertificates: true,
        startValue: 520_000_000,
        weeklySeries: [
          { date: '2026-12-20', nominal: 520_000_000, real: 520_000_000 },
          { date: '2046-12-20', nominal: 2_100_000_000, real: 958_000_000 },
        ],
        milestones: [],
      },
      minus4: {
        rateOffsetBp: -400,
        reinvest: true,
        wholeCertificates: true,
        startValue: 520_000_000,
        weeklySeries: [
          { date: '2026-12-20', nominal: 520_000_000, real: 520_000_000 },
          { date: '2046-12-20', nominal: 1_450_000_000, real: 661_000_000 },
        ],
        milestones: [],
      },
      noReinvest: {
        rateOffsetBp: 0,
        reinvest: false,
        wholeCertificates: true,
        startValue: 520_000_000,
        weeklySeries: [
          { date: '2026-12-20', nominal: 520_000_000, real: 520_000_000 },
          { date: '2046-12-20', nominal: 548_000_000, real: 250_000_000 },
        ],
        milestones: [],
      },
    },
  };
}

describe('ProjectionView', () => {
  afterEach(() => {
    cleanup();
    visibility.isConfidential = false;
  });

  it('renders tiles, charts, crossover label, 5/10/20y milestone cards, and inflation toggle', () => {
    render(
      <ProjectionView
        wsId="ws-syn-1"
        currency="VND"
        initialProjection={makeSampleProjection(false)}
      />
    );

    expect(
      document.body.contains(screen.getByText('projection.stacked_title'))
    ).toBe(true);
    expect(
      document.body.contains(
        screen.getByText('projection.rvc_crossover:{"date":"10 Nov 2026"}')
      )
    ).toBe(true);
    expect(
      document.body.contains(screen.getByText('projection.scenarios_title'))
    ).toBe(true);
    expect(document.body.contains(screen.getByText(/810,000,000/))).toBe(true);

    fireEvent.click(
      screen.getByLabelText('projection.inflation_adjusted_toggle')
    );
    expect(document.body.contains(screen.getByText(/665,000,000/))).toBe(true);
  });

  it('masks totals and suppresses aggregate charts when hidden confidential lots exist', () => {
    render(
      <ProjectionView
        wsId="ws-syn-1"
        currency="VND"
        initialProjection={makeSampleProjection(true)}
      />
    );

    expect(
      document.body.contains(
        screen.getByText('holdings.hidden_confidential_notice')
      )
    ).toBe(true);
    expect(screen.getAllByText('••••••')).toHaveLength(6);

    // Negative leak assertions: sentinel tiles & charts must never appear
    expect(screen.queryByText(/987,654,321/)).toBeNull();
    expect(screen.queryByText(/123,456,789/)).toBeNull();
    expect(screen.queryByText(/11,222,333/)).toBeNull();
    expect(screen.queryByText(/999,888,777/)).toBeNull();
    expect(screen.queryByText('projection.stacked_title')).toBeNull();
    expect(screen.queryByText('projection.scenarios_title')).toBeNull();
  });
});
