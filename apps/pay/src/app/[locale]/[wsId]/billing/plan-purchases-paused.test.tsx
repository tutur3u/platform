import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import enMessages from '../../../../../messages/en.json';
import viMessages from '../../../../../messages/vi.json';

const mocks = vi.hoisted(() => ({
  checkout: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@tuturuuu/internal-api', async (load) => ({
  ...(await load<typeof import('@tuturuuu/internal-api')>()),
  createPaySubscriptionCheckout: mocks.checkout,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { info: mocks.info, error: mocks.error },
}));
vi.mock('./plan-list-dialog', () => ({
  default: ({ open }: { open: boolean }) => (open ? <p>plan list</p> : null),
}));

import { BillingClient } from './billing-client';
import PurchaseLink from './purchase-link';

const plan: ComponentProps<typeof BillingClient>['currentPlan'] = {
  id: 'sub',
  productId: 'plus',
  name: 'Plus',
  tier: 'PLUS',
  billingCycle: 'month',
  startDate: '-',
  nextBillingDate: '-',
  cancelAtPeriodEnd: false,
  status: 'active',
  pricingModel: 'fixed',
  seatCount: null,
  seatList: [],
  price: 900,
  pricePerSeat: null,
  maxSeats: null,
  minSeats: null,
};

function renderBilling(locale: 'en' | 'vi', planPurchasesOpen: boolean) {
  const messages = locale === 'en' ? enMessages : viMessages;
  render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <BillingClient
        currentPlan={plan}
        isPersonalWorkspace
        openPlansOnLoad
        planPurchasesOpen={planPurchasesOpen}
        products={[]}
        requiredSeats={1}
        wsId="workspace"
      />
    </NextIntlClientProvider>
  );
  return messages.billing;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('billing page during a pause', () => {
  it.each(['en', 'vi'] as const)(
    'explains the pause in %s and keeps cancellation available',
    (locale) => {
      const t = renderBilling(locale, false);
      const button = (name: string) =>
        screen.getByRole<HTMLButtonElement>('button', { name });
      expect(screen.getByRole('status').textContent).toBe(
        t['plan-purchases-paused']
      );
      expect(button(t['upgrade-plan']).disabled).toBe(true);
      expect(button(t['cancel-subscription']).disabled).toBe(false);
      expect(screen.queryByText('plan list')).toBeNull();
    }
  );

  it('offers the plans when purchases are open', () => {
    renderBilling('en', true);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('plan list')).toBeTruthy();
  });

  it('explains a refusal on a page opened before the pause', async () => {
    mocks.checkout.mockRejectedValue(
      new InternalApiError('paused', 409, 'PLAN_PURCHASES_PAUSED')
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider
          locale="vi"
          messages={viMessages}
          timeZone="UTC"
        >
          <PurchaseLink productId="plus" subscriptionId="sub" wsId="workspace">
            Plus
          </PurchaseLink>
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() =>
      expect(mocks.info).toHaveBeenCalledWith(
        viMessages.billing['plan-purchases-paused']
      )
    );
    expect(mocks.error).not.toHaveBeenCalled();
  });
});
