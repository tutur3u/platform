import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../messages/en.json';
import viMessages from '../../../../../messages/vi.json';
import PaymentRetryNotice from './payment-retry-notice';

const mocks = vi.hoisted(() => ({ portal: vi.fn(), toast: vi.fn() }));
vi.mock('./actions', () => ({ getWorkspaceCustomerPortalUrl: mocks.portal }));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: mocks.toast } }));

const messages = { en, vi: viMessages };

function renderNotice(locale: 'en' | 'vi') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale={locale}
        messages={messages[locale]}
        timeZone="UTC"
      >
        <PaymentRetryNotice wsId="ws-1" />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('payment retry notice', () => {
  it.each(['en', 'vi'] as const)(
    'opens the card page of this workspace in %s',
    async (locale) => {
      const assign = vi.fn();
      vi.stubGlobal('location', { assign, href: 'https://pay.example/' });
      mocks.portal.mockResolvedValue({
        data: { url: 'https://provider.example/portal?token=t' },
        success: true,
      });
      renderNotice(locale);

      const { billing } = messages[locale];
      expect(screen.getByRole('status').textContent).toContain(
        billing['payment-failed-description']
      );
      fireEvent.click(
        screen.getByRole('button', { name: billing['payment-failed-action'] })
      );

      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith(
          'https://provider.example/portal/settings?token=t'
        )
      );
      expect(mocks.portal).toHaveBeenCalledWith('ws-1');
    }
  );

  it('says so in the page language when the card page cannot open', async () => {
    mocks.portal.mockResolvedValue({ error: 'internal', success: false });
    renderNotice('vi');
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(
        viMessages.billing['failed-to-open-customer-portal']
      )
    );
  });
});
