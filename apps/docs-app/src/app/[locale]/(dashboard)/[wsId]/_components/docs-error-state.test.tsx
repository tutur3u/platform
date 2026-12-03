// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../messages/en.json';
import vi_ from '../../../../../../messages/vi.json';
import { DocsErrorState } from './docs-error-state';

afterEach(cleanup);
function mount(error: unknown, locale: 'en' | 'vi' = 'en') {
  const onRetry = vi.fn();
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? en : vi_}
    >
      <DocsErrorState error={error} onRetry={onRetry} />
    </NextIntlClientProvider>
  );
  return onRetry;
}

it('names a server failure and keeps its code for reporting', () => {
  const onRetry = mount(
    new InternalApiError('x', 503, 'DOCS_STORAGE_UNAVAILABLE')
  );
  const alert = screen.getByRole('alert');
  expect(alert.textContent).toContain(en['docs-app'].error.server_title);
  expect(alert.textContent).toContain('DOCS_STORAGE_UNAVAILABLE · 503');
  fireEvent.click(screen.getByRole('button', { name: en['docs-app'].retry }));
  expect(onRetry).toHaveBeenCalledOnce();
});

it('tells a signed-out person to sign in without a technical code', () => {
  mount(new InternalApiError('x', 401), 'vi');
  const alert = screen.getByRole('alert');
  expect(alert.textContent).toContain(vi_['docs-app'].error.sign_in_title);
  expect(alert.textContent).not.toContain('401');
});
