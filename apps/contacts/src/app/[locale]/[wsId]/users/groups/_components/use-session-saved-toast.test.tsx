import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../messages/en.json';
import viMessages from '../../../../../../../messages/vi.json';
import { useSessionSavedToast } from './use-session-saved-toast';

const mocks = vi.hoisted(() => ({
  restore: vi.fn(),
  toast: {
    dismiss: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(() => 'list'),
  },
}));

vi.mock('@tuturuuu/internal-api', () => ({
  restoreWorkspaceUserGroupSession: mocks.restore,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: mocks.toast }));

const restorable = [
  { date: '2026-12-27', id: 'a', updatedAt: '1' },
  { date: '2027-01-03', id: 'b', updatedAt: '2' },
];
const saved = {
  cancelledDays: { oneByOne: ['2026-12-20'], restorable },
  message: 'success',
};

function show(locale: 'en' | 'vi', response: Parameters<Shown>[1]) {
  const { result } = renderHook(() => useSessionSavedToast('ws-1'), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider
          locale={locale}
          messages={locale === 'en' ? en : viMessages}
        >
          {children}
        </NextIntlClientProvider>
      </QueryClientProvider>
    ),
  });
  result.current('Saved', response);
  // The toaster shows the list outside the page, so without its translations.
  const [, options] = (mocks.toast.warning.mock.calls[0] ?? []) as unknown as [
    string?,
    { description: ReactElement; duration: number }?,
  ];
  return {
    duration: options?.duration,
    text: options && render(options.description).container.textContent,
  };
}
type Shown = ReturnType<typeof useSessionSavedToast>;
const restoreButton = () =>
  screen.getByRole<HTMLButtonElement>('button', {
    name: 'Restore these sessions',
  });

describe('the message after a change is saved', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it('only says so when no day is still cancelled', () => {
    show('en', { message: 'success' });
    expect(mocks.toast.success).toHaveBeenCalledWith('Saved');
    expect(mocks.toast.warning).not.toHaveBeenCalled();
  });

  it.each([
    [
      'en',
      ['Restore these sessions', 'Select all'],
      ['Dec 27', 'Jan 3', 'Dec 20'],
    ],
    [
      'vi',
      ['Khôi phục các buổi này', 'Chọn tất cả'],
      ['27 thg 12', '3 thg 1', '20 thg 12'],
    ],
  ] as const)('lists the days in %s and stays open', (locale, labels, days) => {
    const { duration, text } = show(locale, saved);
    expect(duration).toBe(Number.POSITIVE_INFINITY);
    for (const label of labels) expect(text).toContain(label);
    const places = days.map((day) => text?.indexOf(day) ?? -1);
    expect(places).not.toContain(-1);
    // The past day comes last, apart from the days that can be ticked.
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(mocks.restore).not.toHaveBeenCalled();
  });

  it('has nothing ticked at first and restores only the ticked day', async () => {
    mocks.restore.mockResolvedValue({ data: [{}] });
    show('en', saved);
    const boxes = screen.getAllByRole('checkbox');
    // "Select all" and the two days. The past day has no box.
    expect(boxes.map((box) => box.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
    ]);
    expect(restoreButton().disabled).toBe(true);

    fireEvent.click(screen.getByRole('checkbox', { name: /Jan 3/u }));
    fireEvent.click(restoreButton());
    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith('1 session restored')
    );
    expect(mocks.restore).toHaveBeenCalledExactlyOnceWith('ws-1', 'b', {
      days: [{ id: 'b', updatedAt: '2' }],
    });
    expect(mocks.toast.dismiss).toHaveBeenCalledWith('list');
  });

  it('ticks and unticks every day with "Select all"', async () => {
    mocks.restore.mockResolvedValue({ data: [{}] });
    show('en', saved);
    const all = screen.getByRole('checkbox', { name: 'Select all' });
    fireEvent.click(all);
    expect(all.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(all);
    expect(restoreButton().disabled).toBe(true);

    fireEvent.click(all);
    fireEvent.click(screen.getByRole('checkbox', { name: /Dec 27/u }));
    expect(all.getAttribute('aria-checked')).toBe('mixed');
    fireEvent.click(all);
    fireEvent.click(restoreButton());
    await waitFor(() =>
      expect(mocks.toast.warning.mock.lastCall).toEqual([
        expect.stringContaining('1 of 2'),
        expect.anything(),
      ])
    );
    expect(mocks.restore).toHaveBeenCalledExactlyOnceWith('ws-1', 'a', {
      days: [
        { id: 'a', updatedAt: '1' },
        { id: 'b', updatedAt: '2' },
      ],
    });
  });

  it('keeps the list open when restoring fails', async () => {
    mocks.restore.mockRejectedValue(new Error('offline'));
    show('en', saved);
    fireEvent.click(screen.getByRole('checkbox', { name: /Dec 27/u }));
    fireEvent.click(restoreButton());
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled());
    expect(mocks.toast.dismiss).not.toHaveBeenCalled();
    await waitFor(() => expect(restoreButton().disabled).toBe(false));
  });

  it.each([
    ['en', 'These days were cancelled before', 'Dec 27'],
    ['vi', 'Các ngày này trước đây đã bị hủy', '27 thg 12'],
  ] as const)(
    'names days cancelled before a new schedule in %s',
    (locale, ...parts) => {
      const { duration, text } = show(locale, {
        cancelledBefore: ['2026-12-27'],
        message: 'success',
      });
      for (const part of parts) expect(text).toContain(part);
      expect(duration).toBe(Number.POSITIVE_INFINITY);
      expect(screen.queryAllByRole('checkbox')).toEqual([]);
    }
  );

  it.each([
    ['en', 'These sessions were moved on their own', /Jan 2.*→.*Jan 4.*8:00/u],
    ['vi', 'Các buổi này trước đây đã được dời riêng', /2 thg 1.*→.*4 thg 1/u],
  ] as const)(
    'names sessions that did not follow in %s',
    (locale, intro, move) => {
      const { duration, text } = show(locale, {
        message: 'success',
        movedSessions: [
          {
            date: '2027-01-02',
            startTimezone: 'Asia/Ho_Chi_Minh',
            startsAt: '2027-01-04T01:00:00.000Z',
          },
        ],
      });
      expect(text).toContain(intro);
      expect(text).toMatch(move);
      expect(duration).toBe(Number.POSITIVE_INFINITY);
    }
  );

  it('has no boxes when every day has to be restored on its own', () => {
    show('en', {
      ...saved,
      cancelledDays: { oneByOne: ['2026-12-20'], restorable: [] },
    });
    expect(screen.queryAllByRole('checkbox')).toEqual([]);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
