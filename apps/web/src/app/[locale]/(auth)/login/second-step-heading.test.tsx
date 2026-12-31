// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import enMessages from '../../../../../messages/en.json';
import viMessages from '../../../../../messages/vi.json';
import { LoginBrandHeader } from './login-brand';
import { useMarkSecondStep } from './second-step-store';

function SecondStep() {
  useMarkSecondStep();
  return null;
}

function page(
  locale: 'en' | 'vi',
  secondStep: boolean,
  app: { logo: null; name: string } | null = null
) {
  const messages = locale === 'vi' ? viMessages : enMessages;
  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <LoginBrandHeader app={app} multiAccount={false} pending={false} />
      {secondStep ? <SecondStep /> : null}
    </NextIntlClientProvider>
  );
}

describe('sign-in heading at the second step', () => {
  it.each([
    ['en', 'Sign in to Tuturuuu', enMessages.login.sign_in_or_create],
    ['vi', 'Đăng nhập vào Tuturuuu', viMessages.login.sign_in_or_create],
  ] as const)(
    'drops the offer to create an account in %s and brings it back afterwards',
    (locale, heading, offer) => {
      const view = render(page(locale, false));
      expect(screen.getByText(offer)).toBeInTheDocument();

      view.rerender(page(locale, true));
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
        heading
      );
      expect(screen.queryByText(offer)).not.toBeInTheDocument();

      view.rerender(page(locale, false));
      expect(screen.getByText(offer)).toBeInTheDocument();
    }
  );

  it('keeps the heading and line of an app sign-in', () => {
    render(page('en', true, { logo: null, name: 'Mail' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Sign in to Mail'
    );
    expect(
      screen.getByText("One quick step, then you're back in Mail.")
    ).toBeInTheDocument();
  });
});
