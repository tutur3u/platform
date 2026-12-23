// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ChatUnreadSummary } from '@tuturuuu/internal-api/chat';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  filterChatConversations,
  normalizeChatConversationScope,
  resolveChatConversationSelection,
} from '@tuturuuu/ui/chat/utils';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../../messages/en.json';
import vietnamese from '../../../../../../../../messages/vi.json';
import { summarizeUnreadChat } from '@/lib/chat/unread';
import { HomeUnread } from './home-unread';

const mocks = vi.hoisted(() => ({ chat: vi.fn(), mail: vi.fn() }));
vi.mock('@tuturuuu/internal-api/chat', () => ({
  getWorkspaceChatUnread: mocks.chat,
}));
vi.mock('@tuturuuu/internal-api/mail', () => ({
  getMailUnreadCounts: mocks.mail,
}));

const chats = (
  ...conversations: Partial<ChatUnreadSummary['conversations'][number]>[]
): ChatUnreadSummary => ({
  conversations: conversations.map((conversation, index) => ({
    id: `chat-${index}`,
    name: `Chat ${index}`,
    scope: 'personal',
    type: 'group',
    unread: 1,
    ...conversation,
  })),
  more: false,
});
const refusal = (status: number) => new InternalApiError('refused', status);
const MINUTE = 60_000;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

let visibility: DocumentVisibilityState;
async function turn(next: DocumentVisibilityState) {
  visibility = next;
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function show(
  userId: string | undefined = 'me',
  locale: 'en' | 'vi' = 'en'
) {
  const client = new QueryClient();
  const page = (person?: string) => (
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? en : vietnamese}
      timeZone="UTC"
    >
      <QueryClientProvider client={client}>
        <HomeUnread userId={person} wsId="ws" />
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
  const view = render(page(userId));
  await pass(0);
  return {
    ...view,
    as: async (person?: string) => {
      view.rerender(page(person));
      await pass(0);
    },
  };
}
const rows = () => screen.queryAllByRole('link');

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visibility
  );
  mocks.chat.mockResolvedValue(chats());
  mocks.mail.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe('unread messages on Home', () => {
  it('says where messages wait, how many, and opens them there', async () => {
    mocks.chat.mockResolvedValue({
      ...chats(
        { name: 'Product team', unread: 3 },
        { scope: 'workspaces', type: 'channel', unread: 120 }
      ),
      more: true,
    });
    mocks.mail.mockResolvedValue({ mine: 4, shared: 2, unknown: null });
    await show();
    expect(screen.getByRole('region', { name: 'Unread' })).toBeVisible();
    expect(rows().map((row) => row.getAttribute('href'))).toEqual([
      '/ws/chat?scope=personal&conversationId=chat-0',
      '/ws/chat?scope=workspaces&conversationId=chat-1',
      '/ws/chat',
      '/ws/mail',
    ]);
    expect(rows()[0]).toHaveAccessibleName(
      'Chat: Product team, 3 unread messages'
    );
    expect(rows()[1]).toHaveTextContent('99+');
    expect(rows()[3]).toHaveAccessibleName('Mail, 6 unread messages');
  });

  it.each(['personal', 'workspaces'] as const)(
    'opens the chat it names when Chat starts on %s',
    async (startsOn) => {
      const conversations = (['direct', 'channel', 'group'] as const).map(
        (type) => ({
          id: type,
          members: [{ userId: 'me' }, { userId: 'friend' }],
          metadata: {},
          title: type,
          type,
          unreadCount: 1,
        })
      ) as never[];
      // What Chat does with the address.
      const opened = (href: string) => {
        const query = new URL(href, 'https://web.example').searchParams;
        const scope = normalizeChatConversationScope(
          query.get('scope'),
          startsOn
        );
        return resolveChatConversationSelection({
          conversationIds: filterChatConversations({
            conversations,
            scope,
          }).map(({ id }) => id),
          requestedConversationId: query.get('conversationId'),
        });
      };

      mocks.chat.mockResolvedValue(summarizeUnreadChat(conversations, 'me'));
      await show();
      expect(
        rows().map((row) => opened(row.getAttribute('href') ?? ''))
      ).toEqual(['direct', 'channel', 'group']);
    }
  );

  it('gives a chat without a name the one Chat would show', async () => {
    mocks.chat.mockResolvedValue(
      chats({ name: null, type: 'direct' }, { name: null, type: 'channel' })
    );
    await show('me', 'vi');
    expect(rows()[0]).toHaveTextContent('Tin nhắn riêng');
    expect(rows()[1]).toHaveTextContent('Kênh');
  });

  it('shows nothing when nothing is unread', async () => {
    mocks.mail.mockResolvedValue({ mine: 0, shared: null });
    expect((await show()).container).toBeEmptyDOMElement();
  });

  it('shows one when the other is refused or fails', async () => {
    mocks.chat.mockResolvedValue(chats({}));
    mocks.mail.mockRejectedValue(refusal(403));
    await show();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent('Chat 0');
    cleanup();

    mocks.chat.mockRejectedValue(new TypeError('Failed to fetch'));
    mocks.mail.mockResolvedValue({ mine: 1 });
    await show();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent('Mail');
  });

  it('takes a row away when a later read fails', async () => {
    mocks.chat.mockResolvedValueOnce(chats({}));
    mocks.chat.mockRejectedValue(refusal(500));
    const { container } = await show();
    expect(rows()).toHaveLength(1);
    await pass(5 * MINUTE + 10);
    expect(container).toBeEmptyDOMElement();
  });

  it('asks every five minutes, and never while Home is hidden', async () => {
    await turn('hidden');
    await show();
    await pass(10 * MINUTE);
    expect(mocks.chat).not.toHaveBeenCalled();
    expect(mocks.mail).not.toHaveBeenCalled();

    await turn('visible');
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    await pass(5 * MINUTE);
    expect(mocks.chat).toHaveBeenCalledTimes(2);
    expect(mocks.mail).toHaveBeenCalledTimes(2);

    await turn('hidden');
    await pass(30 * MINUTE);
    expect(mocks.chat).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['answers', () => mocks.chat.mockResolvedValue(chats({}))],
    ['failures', () => mocks.chat.mockRejectedValue(refusal(500))],
  ])('asks once a minute at most, after %s too', async (_what, given) => {
    given();
    await show();
    for (let second = 0; second < 50; second += 10) {
      await turn('hidden');
      await pass(5000);
      await turn('visible');
      await pass(5000);
    }
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    // The number is renewed as soon as the minute is over.
    await pass(10_000);
    expect(mocks.chat).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403])('does not ask again after a %s', async (status) => {
    mocks.chat.mockRejectedValue(refusal(status));
    await show();
    await pass(20 * MINUTE);
    await turn('hidden');
    await turn('visible');
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    expect(mocks.mail.mock.calls.length).toBeGreaterThan(1);
  });

  it("never shows one person's messages to the next", async () => {
    mocks.chat.mockResolvedValueOnce(chats({ name: 'Only for the first' }));
    mocks.chat.mockReturnValue(new Promise(() => {}));
    const { as, container } = await show('first');
    expect(rows()).toHaveLength(1);
    await as('second');
    expect(container).toBeEmptyDOMElement();
    await as(undefined);
    expect(container).toBeEmptyDOMElement();
    expect(mocks.chat).toHaveBeenCalledTimes(2);
  });

  it('forgets the numbers a minute after Home is closed', async () => {
    mocks.chat.mockResolvedValue(chats({}));
    const client = new QueryClient();
    const view = render(
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <QueryClientProvider client={client}>
          <HomeUnread userId="me" wsId="ws" />
        </QueryClientProvider>
      </NextIntlClientProvider>
    );
    await pass(0);
    expect(client.getQueryCache().getAll()).toHaveLength(2);
    view.unmount();
    await pass(MINUTE);
    expect(client.getQueryCache().getAll()).toHaveLength(0);
  });
});
