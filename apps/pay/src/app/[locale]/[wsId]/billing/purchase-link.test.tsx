import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import viMessages from '../../../../../messages/vi.json';
import PurchaseLink from './purchase-link';

const mocks = vi.hoisted(() => ({
  createCheckout: vi.fn(),
  openEmbed: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  createPaySubscriptionCheckout: mocks.createCheckout,
}));
vi.mock('@tuturuuu/payment/polar/checkout/embed', () => ({
  PolarEmbedCheckout: { create: mocks.openEmbed },
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: mocks.toastError } }));
vi.mock('next-themes', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));

const ERROR = 'Không thể mở trang thanh toán. Vui lòng thử lại.';
const CHECKOUT_URL = 'https://checkout.test/session';

/** Adds the same page elements as the real embed, which never rejects. */
function openOverlay() {
  document.body.append(
    document.createElement('div'),
    document.createElement('iframe')
  );
  document.body.classList.add('polar-no-scroll');
  return new Promise(() => {});
}

function renderLink() {
  const onCheckoutOpened = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="vi" messages={viMessages} timeZone="UTC">
        <PurchaseLink
          onCheckoutOpened={onCheckoutOpened}
          productId="product"
          subscriptionId="subscription"
          wsId="ws"
        >
          Nâng cấp
        </PurchaseLink>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return onCheckoutOpened;
}

const button = () => screen.getByRole<HTMLButtonElement>('button');
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

function expectErrorAndWorkingButton() {
  expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(ERROR);
  expect(button().disabled).toBe(false);
  expect(button().textContent).toBe('Nâng cấp');
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.createCheckout.mockResolvedValue({ url: CHECKOUT_URL });
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  document.body.className = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe('PurchaseLink', () => {
  it('waits in Vietnamese while the checkout opens', async () => {
    mocks.openEmbed.mockImplementation(async (_url, { onLoaded }) => {
      onLoaded();
      return { close: vi.fn() };
    });
    let finish: (value: { url: string }) => void = () => {};
    mocks.createCheckout.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const onCheckoutOpened = renderLink();

    fireEvent.click(button());
    await wait(10);
    expect(button().textContent).toBe('Đang mở trang thanh toán...');
    expect(button().disabled).toBe(true);

    finish({ url: CHECKOUT_URL });
    await wait(10);
    expect(onCheckoutOpened).toHaveBeenCalledOnce();
    expect(button().disabled).toBe(false);

    await wait(60_000);
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('shows an error when the checkout cannot be created', async () => {
    mocks.createCheckout.mockRejectedValue(new Error('refused'));
    renderLink();

    fireEvent.click(button());
    await wait(10);

    expectErrorAndWorkingButton();
    expect(mocks.openEmbed).not.toHaveBeenCalled();
  });

  it('shows an error when no address is returned', async () => {
    mocks.createCheckout.mockResolvedValue({ url: null });
    renderLink();

    fireEvent.click(button());
    await wait(10);

    expectErrorAndWorkingButton();
    expect(mocks.openEmbed).not.toHaveBeenCalled();
  });

  it('takes the overlay away when the checkout never loads', async () => {
    mocks.openEmbed.mockImplementation(openOverlay);
    renderLink();

    fireEvent.click(button());
    await wait(29_000);
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(document.querySelector('iframe')).not.toBeNull();

    await wait(2_000);
    expectErrorAndWorkingButton();
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.body.classList.contains('polar-no-scroll')).toBe(false);

    fireEvent.click(button());
    await wait(10);
    expect(mocks.createCheckout).toHaveBeenCalledTimes(2);
  });
});
