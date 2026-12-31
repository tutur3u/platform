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
import type { Plan } from './billing-client';
import SubscriptionConfirmationDialog from './subscription-confirmation-dialog';

const messages = { en, vi: viMessages };

function renderDialog(
  locale: 'en' | 'vi',
  cancelAtPeriodEnd: boolean,
  onConfirm = vi.fn().mockResolvedValue(undefined),
  status = 'active'
) {
  const onOpenChange = vi.fn();
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={messages[locale]}
      timeZone="UTC"
    >
      <SubscriptionConfirmationDialog
        currentPlan={
          {
            cancelAtPeriodEnd,
            id: 'subscription',
            name: 'Plus',
            nextBillingDate: '5/1/2027',
            status,
          } as Plan
        }
        onConfirm={onConfirm}
        onOpenChange={onOpenChange}
        open
      />
    </NextIntlClientProvider>
  );
  return { onConfirm, onOpenChange };
}

it('promises no premium access while a payment is retried', () => {
  renderDialog('en', false, undefined, 'past_due');
  expect(
    screen.queryByText(en.billing['cancellation-keep-features'])
  ).toBeNull();
  expect(screen.getByRole('dialog').textContent).toContain('5/1/2027');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SubscriptionConfirmationDialog', () => {
  it.each([
    {
      cancelAtPeriodEnd: false,
      locale: 'en',
      texts: [
        'Are you sure you want to cancel your subscription?',
        'Current Plan',
        'What happens next?',
        'Your subscription will remain active until 5/1/2027',
        "You'll continue to have access to all premium features until then",
        "After 5/1/2027, your subscription will end and you'll be moved to the free plan",
        'No charges will be made after the cancellation date',
      ],
      title: 'Cancel Subscription',
    },
    {
      cancelAtPeriodEnd: true,
      locale: 'en',
      texts: [
        'Reactivate your subscription to continue enjoying premium features.',
        'Current Plan',
        'What happens next?',
        'Your subscription will be reactivated immediately',
        "You'll continue to have access to all premium features without interruption",
        'Your next billing date will be 5/1/2027',
        'Regular billing will resume automatically',
      ],
      title: 'Reactivate Subscription',
    },
    {
      cancelAtPeriodEnd: false,
      locale: 'vi',
      texts: [
        'Bạn có chắc chắn muốn hủy đăng ký không?',
        'Gói hiện tại',
        'Điều gì xảy ra tiếp theo?',
        'Đăng ký của bạn vẫn có hiệu lực đến 5/1/2027',
        'Bạn vẫn dùng được tất cả tính năng cao cấp cho đến lúc đó',
        'Sau 5/1/2027, đăng ký của bạn sẽ kết thúc và bạn sẽ được chuyển sang gói miễn phí',
        'Bạn sẽ không bị tính phí sau ngày hủy',
      ],
      title: 'Hủy đăng ký',
    },
    {
      cancelAtPeriodEnd: true,
      locale: 'vi',
      texts: [
        'Kích hoạt lại đăng ký để tiếp tục sử dụng các tính năng cao cấp.',
        'Gói hiện tại',
        'Điều gì xảy ra tiếp theo?',
        'Đăng ký của bạn sẽ được kích hoạt lại ngay lập tức',
        'Bạn tiếp tục dùng được tất cả tính năng cao cấp mà không bị gián đoạn',
        'Ngày thanh toán tiếp theo của bạn là 5/1/2027',
        'Việc thanh toán định kỳ sẽ tự động tiếp tục',
      ],
      title: 'Kích hoạt lại đăng ký',
    },
  ] as const)(
    'shows "$title" in $locale',
    ({ cancelAtPeriodEnd, locale, texts, title }) => {
      renderDialog(locale, cancelAtPeriodEnd);

      const dialog = screen.getByRole('dialog', { name: title });
      for (const text of texts) expect(dialog.textContent).toContain(text);
      expect(screen.getByRole('button', { name: title })).toBeTruthy();
      // The footer button and the cross in the corner.
      expect(
        screen.getAllByRole('button', { name: messages[locale].billing.close })
      ).toHaveLength(2);
    }
  );

  it.each([
    ['en', 'An error occurred. Please try again.'],
    ['vi', 'Đã xảy ra lỗi. Vui lòng thử lại.'],
  ] as const)('shows a translated error in %s', async (locale, text) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { onConfirm, onOpenChange } = renderDialog(
      locale,
      false,
      vi.fn().mockRejectedValue(new Error('Raw server text'))
    );
    const { billing } = messages[locale];

    fireEvent.click(
      screen.getByRole('button', { name: billing['cancel-subscription'] })
    );
    expect(screen.getByText(billing.processing)).toBeTruthy();

    await waitFor(() => expect(screen.getByText(text)).toBeTruthy());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('subscription');
    expect(screen.queryByText('Raw server text')).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
