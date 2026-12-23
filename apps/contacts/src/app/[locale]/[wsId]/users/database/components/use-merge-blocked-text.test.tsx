import { renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import en from '../../../../../../../messages/en.json';
import vi from '../../../../../../../messages/vi.json';
import { useMergeBlockedText } from './use-merge-blocked-text';

const text = (locale: string, messages: Record<string, unknown>) =>
  renderHook(() => useMergeBlockedText(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <NextIntlClientProvider locale={locale} messages={messages}>
        {children}
      </NextIntlClientProvider>
    ),
  }).result.current;

describe('the text for a refused merge', () => {
  it('names each kind of data once', () => {
    const results = [
      { blockedBy: ['bank_accounts', 'tutoring_sessions'] },
      {},
      { blockedBy: ['tutoring_sessions'] },
    ];
    expect(text('en', en)(results)).toBe(
      'Contacts with this data cannot be merged yet and stay unchanged: bank account, tutoring sessions. Merging will work again after an update.'
    );
    expect(text('vi', vi)(results)).toContain(
      'tài khoản ngân hàng, buổi phụ đạo'
    );
  });

  it('has a text for data it does not know', () => {
    expect(text('en', en)([{ blockedBy: ['new_kind'] }])).toContain(
      'other linked data'
    );
  });

  it('says nothing when no merge was refused', () => {
    expect(text('en', en)([{}, {}])).toBeNull();
  });
});
