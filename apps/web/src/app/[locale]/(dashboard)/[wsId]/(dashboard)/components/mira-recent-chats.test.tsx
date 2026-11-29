// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MiraRecentChats, selectRecentChats } from './mira-recent-chats';

const listCurrentUserAiChats = vi.fn();

vi.mock('@tuturuuu/internal-api/ai', () => ({
  listCurrentUserAiChats: () => listCurrentUserAiChats(),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useFormatter: () => ({ relativeTime: () => '2 hours ago' }),
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const chat = (id: string, title: string | null) => ({
  id,
  title,
  created_at: '2026-11-29T00:00:00.000Z',
});

beforeEach(() => listCurrentUserAiChats.mockReset());

describe('selectRecentChats', () => {
  it('keeps the newest titled chats once each, up to the limit', () => {
    const chats = [
      chat('a', 'Plan'),
      chat('b', '   '),
      chat('a', 'Plan again'),
      chat('c', null),
      chat('d', ' Budget '),
      chat('e', 'Notes'),
    ];
    expect(selectRecentChats(chats, 2)).toEqual([
      { ...chat('a', 'Plan') },
      { ...chat('d', 'Budget') },
    ]);
  });
});

describe('MiraRecentChats', () => {
  it('renders dense 44px rows that open the chosen chat', async () => {
    listCurrentUserAiChats.mockResolvedValue([
      chat('a', 'Weekly review'),
      chat('b', 'Trip budget'),
    ]);
    const onOpenChat = vi.fn();
    render(<MiraRecentChats onOpenChat={onOpenChat} />, { wrapper });

    const row = await screen.findByRole('button', { name: /Trip budget/ });
    expect(screen.getByRole('heading', { name: 'recent_chats' })).toBeVisible();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(row.className).toContain('min-h-11');
    expect(row).toHaveTextContent('2 hours ago');

    fireEvent.click(row);
    expect(onOpenChat).toHaveBeenCalledWith('b');
  });

  it('renders nothing without history or when the list fails', async () => {
    listCurrentUserAiChats.mockResolvedValueOnce([]);
    const { container, unmount } = render(
      <MiraRecentChats onOpenChat={vi.fn()} />,
      { wrapper }
    );
    await vi.waitFor(() =>
      expect(listCurrentUserAiChats).toHaveBeenCalledTimes(1)
    );
    expect(container).toBeEmptyDOMElement();
    unmount();

    listCurrentUserAiChats.mockRejectedValueOnce(new Error('offline'));
    const failed = render(<MiraRecentChats onOpenChat={vi.fn()} />, {
      wrapper,
    });
    await vi.waitFor(() =>
      expect(listCurrentUserAiChats).toHaveBeenCalledTimes(2)
    );
    expect(failed.container).toBeEmptyDOMElement();
  });
});
