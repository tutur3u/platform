import { renderHook } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import en from '../../messages/en.json';
import vi from '../../messages/vi.json';
import { useClassRefusal } from './use-class-refusal';

it.each([
  ['en', en],
  ['vi', vi],
] as const)('explains a class refusal in %s', (locale, messages) => {
  const { result } = renderHook(() => useClassRefusal(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <NextIntlClientProvider locale={locale} messages={messages}>
        {children}
      </NextIntlClientProvider>
    ),
  });
  const explain = (code?: string) =>
    result.current(new InternalApiError('Refused', 403, code));

  expect(explain('USED_IN_OTHER_CLASS')).toBe(
    messages['class-scope'].used_elsewhere
  );
  expect(explain('CLASS_NOT_MANAGED')).toBe(
    messages['class-scope'].not_managed
  );
  expect(explain()).toBeNull();
  expect(result.current(null)).toBeNull();
});
