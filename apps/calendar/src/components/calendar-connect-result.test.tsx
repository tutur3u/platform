// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../messages/en.json';
import vietnamese from '../../messages/vi.json';
import { CALENDAR_CONNECT_FAILURES } from '../lib/calendar/calendar-connect-failure';

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  replace: vi.fn(),
  search: '',
}));
const router = { replace: mocks.replace };
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: mocks.error } }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/personal',
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

import { CalendarConnectResult } from './calendar-connect-result';

function show(search: string, locale: 'en' | 'vi' = 'en') {
  mocks.search = search;
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? en : vietnamese}
    >
      <CalendarConnectResult wsId="ws" />
    </NextIntlClientProvider>
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('__tuturuuuAppBase', '/calendar');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(['en', 'vi'] as const)(
  'explains every reason in %s and starts again with a new request',
  (locale) => {
    for (const reason of CALENDAR_CONNECT_FAILURES) {
      show(`provider=google&connect_error=${reason}&view=week`, locale);
      const [message, options] = mocks.error.mock.lastCall!;
      expect(message).toMatch(/Google/u);
      expect(message).not.toMatch(/connect_result|\{/u);
      expect(options.action.label).toBe(
        locale === 'en' ? 'Try again' : 'Thử lại'
      );
      expect(mocks.replace).toHaveBeenLastCalledWith('/personal?view=week', {
        scroll: false,
      });
      cleanup();
    }
    const assign = vi.fn();
    vi.stubGlobal('location', { assign, origin: 'https://tuturuuu.com' });
    mocks.error.mock.lastCall![1].action.onClick();
    expect(assign).toHaveBeenCalledWith(
      '/calendar/api/v1/calendar/auth?wsId=ws&navigation=1'
    );
  }
);

it.each([
  '',
  'provider=google',
  'provider=x&connect_error=session',
  'provider=google&connect_error=%3Cb%3E',
])('stays silent for %j', (search) => {
  show(search);
  expect(mocks.error).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();
});
