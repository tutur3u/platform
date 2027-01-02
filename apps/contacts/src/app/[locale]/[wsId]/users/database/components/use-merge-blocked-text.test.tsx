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
      'Contacts with this data cannot be merged yet: bank account, tutoring sessions. Merging will work again after an update.'
    );
    expect(text('vi', vi)(results)).toContain(
      'tài khoản ngân hàng, buổi phụ đạo'
    );
  });

  it('says how to solve two marks in the same column', () => {
    const doubleMarks = [{ blockedBy: ['double_marks'] }];
    expect(text('en', en)(doubleMarks)).toBe(
      'Contacts with a mark or feedback in the same gradebook column were not merged. Clear one of the two in the gradebook, then merge again.'
    );
    expect(text('vi', vi)(doubleMarks)).toContain('Hãy xóa một trong hai');
    const both = text(
      'en',
      en
    )([...doubleMarks, { blockedBy: ['bank_accounts'] }]);
    expect(both).toContain('Clear one of the two');
    expect(both).toContain('merged yet: bank account.');
  });

  it('says how to solve different accounts', () => {
    const accounts = { blockedBy: ['different_accounts'] };
    expect(text('en', en)([accounts])).toBe(en['ws-users'].both_linked_warning);
    expect(text('vi', vi)([accounts])).toBe(vi['ws-users'].both_linked_warning);
    const both = text('en', en)([accounts, { blockedBy: ['bank_accounts'] }]);
    expect(both).toContain('Please unlink one user first.');
    expect(both).toContain('merged yet: bank account.');
  });

  it('says when a merge stopped partway', () => {
    const stopped = { blockedBy: ['double_marks'], partial: true };
    expect(text('en', en)([stopped])).toBe(
      'The merge stopped partway, and some data may already have moved to the contact you keep. Contacts with a mark or feedback in the same gradebook column were not merged. Clear one of the two in the gradebook, then merge again.'
    );
    expect(text('vi', vi)([stopped])).toContain('đã dừng giữa chừng');
    expect(text('en', en)([{ ...stopped, partial: false }])).not.toContain(
      'partway'
    );
    // A stop for another reason is not a refusal.
    expect(text('en', en)([{ partial: true }])).toBeNull();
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
