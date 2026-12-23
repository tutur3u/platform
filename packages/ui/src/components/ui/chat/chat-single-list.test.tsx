import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ChatConversation } from '@tuturuuu/internal-api';
import { useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '../tooltip';
import { ChatSidebarPanel } from './chat-sidebar-panel';
import {
  formatChatListTime,
  getChatListPreview,
} from './chat-single-list-utils';
import { ChatWorkspace } from './chat-workspace';
import type { ChatConversationScope, ChatQuickFilter } from './utils';

const state = vi.hoisted(() => ({
  all: [] as unknown[],
  dialog: null as Record<string, unknown> | null,
  failing: false,
  list: vi.fn(),
  listeners: new Set<() => void>(),
  query: '',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/ws',
  useRouter: () => router,
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(
        (listener) => {
          state.listeners.add(listener);
          return () => state.listeners.delete(listener);
        },
        () => state.query
      )
    ),
}));
const router = {
  replace: (href: string) => {
    state.query = href.split('?')[1] ?? '';
    for (const listener of state.listeners) listener();
  },
};
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string, values?: { count?: number }) =>
    values?.count === undefined ? key : `${key} ${values.count}`,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  InternalApiError: class extends Error {},
  listWorkspaceChatConversationsPage: (...args: unknown[]) =>
    state.list(...args),
}));
vi.mock('./hooks', async () => {
  const idle = () => ({ isPending: false, mutate: vi.fn() });
  return {
    ...(await vi.importActual<object>('./hooks-conversations')),
    flattenChatMessagePages: () => [],
    useChatMessageSearch: () => ({ data: [] }),
    useChatRealtime: () => ({ typingConversationIds: new Set() }),
    useDeleteChatMessage: idle,
    useGenerateChatConversationTitle: idle,
    useInfiniteChatMessages: () => ({}),
    useMarkChatConversationRead: idle,
    useOpenChatAttachment: idle,
    useToggleChatReaction: idle,
    useUploadChatAttachment: idle,
  };
});
vi.mock('./chat-conversation-thread', () => ({
  ChatConversationThread: ({ conversationId }: { conversationId: string }) => (
    <div data-testid="open">{conversationId}</div>
  ),
}));
vi.mock('./chat-agent-details-sidebar', () => ({
  ChatAgentDetailsSidebar: () => null,
}));
vi.mock('./chat-ai-details-sidebar', () => ({
  ChatAiDetailsSidebar: () => null,
}));
vi.mock('./chat-external-context-sidebar', () => ({
  ChatExternalContextSidebar: () => null,
}));
vi.mock('./chat-shared-content-sidebar', () => ({
  ChatSharedContentSidebar: () => null,
}));
vi.mock('./chat-workspace-header', () => ({
  ChatHeader: () => null,
  EmptyConversationState: () => <p>empty</p>,
}));
vi.mock('./create-conversation-dialog', () => ({
  CreateConversationDialog: (props: Record<string, unknown>) => {
    state.dialog = props;
    return null;
  },
}));

let minute = 0;
/** Each one newer than the next, as the server lists them. */
function chat(title: string, more: Partial<ChatConversation> = {}) {
  minute += 1;
  return {
    archivedAt: null,
    id: title,
    latestMessage: null,
    members: [{ userId: 'me' }],
    metadata: {},
    title,
    type: 'direct',
    unreadCount: 0,
    updatedAt: new Date(Date.UTC(2026, 11, 23) - minute * 60_000).toISOString(),
    ...more,
  } as unknown as ChatConversation;
}
const site = (title: string, more: Partial<ChatConversation> = {}) =>
  chat(title, { metadata: { externalChat: true }, type: 'channel', ...more });

beforeEach(() => {
  localStorage.clear();
  minute = 0;
  state.dialog = null;
  state.failing = false;
  state.query = '';
  state.list.mockReset();
  state.list.mockImplementation(
    async (
      _: string,
      { limit, offset, scope }: Record<string, number> & { scope?: string }
    ) => {
      if (state.failing) throw new Error('offline');
      const all = (state.all as ChatConversation[]).filter(
        (item) => !scope || item.metadata.externalChat === true
      );
      const end = (offset ?? 0) + (limit ?? 0);
      return {
        conversations: all.slice(offset, end),
        nextOffset: all.length > end ? end : null,
      };
    }
  );
  // The list draws only the rows that fit, and jsdom has no sizes.
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(2000);
  document.documentElement.setAttribute('data-desktop-shell', 'apps');
});
afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-desktop-shell');
});

const labels = {
  loadFailed: 'failed',
  loadMore: 'more',
  noneRecent: 'none lately',
  noUnread: 'none',
  tryAgain: 'again',
};
function open({
  isCollapsed = false,
  scope = 'personal',
}: { isCollapsed?: boolean; scope?: ChatConversationScope } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const ui = (quickFilter: ChatQuickFilter) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ChatSidebarPanel
          currentUserId="me"
          defaultConversationScope={scope}
          isCollapsed={isCollapsed}
          singleList={{ labels, quickFilter }}
          wsId="ws"
        />
        <ChatWorkspace
          currentUserId="me"
          defaultConversationScope={scope}
          failureLabels={labels}
          showSidebar={false}
          variant="standalone"
          wsId="ws"
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const view = render(ui('all'));
  return { client, filter: (next: ChatQuickFilter) => view.rerender(ui(next)) };
}
const rows = () =>
  within(screen.getByRole('list'))
    .getAllByRole('button')
    .map((row) => row.querySelector('[title]')?.textContent);
const opened = (title: string) =>
  waitFor(() => expect(screen.getByTestId('open').textContent).toBe(title));

describe('the single chat list of the desktop app', () => {
  it.each(['personal', 'workspaces'] as const)(
    'lists every conversation but those of connected sites, from a %s workspace',
    async (scope) => {
      state.all = [
        chat('Minh'),
        site('Visitor'),
        chat('Product', { type: 'channel' }),
        chat('Mira', { metadata: { source: 'ai-chat' }, type: 'ai' }),
        chat('Old pinned', {
          members: [{ pinnedAt: '2026-01-01', userId: 'me' }],
        } as unknown as Partial<ChatConversation>),
        chat('Team', { type: 'group' }),
      ];
      open({ scope });
      await opened('Minh');
      expect(rows()).toEqual(['Old pinned', 'Minh', 'Product', 'Mira', 'Team']);
      expect(state.query).toBe('conversationId=Minh');
      expect(
        screen.getByRole('button', { current: true }).textContent
      ).toContain('Minh');
    }
  );

  it('filters people, channels and unread messages', async () => {
    state.all = [
      chat('Minh'),
      chat('Product', { type: 'channel', unreadCount: 2 }),
      chat('Mira', { type: 'ai', unreadCount: 1 }),
      chat('Team', { type: 'group' }),
    ];
    const { client, filter } = open();
    await opened('Minh');
    filter('people');
    expect(rows()).toEqual(['Minh', 'Team']);
    filter('channels');
    expect(rows()).toEqual(['Product']);
    filter('unread');
    expect(rows()).toEqual(['Product', 'Mira']);

    // Opening one reads it. It stays until another filter is chosen.
    fireEvent.click(screen.getByRole('button', { name: /Product/ }));
    await opened('Product');
    state.all = (state.all as ChatConversation[]).map((item) =>
      item.id === 'Product' ? { ...item, unreadCount: 0 } : item
    );
    await act(() => client.invalidateQueries());
    await waitFor(() =>
      expect(screen.queryByText('unread_messages_count 2')).toBeNull()
    );
    expect(rows()).toEqual(['Product', 'Mira']);
    filter('all');
    filter('unread');
    expect(rows()).toEqual(['Mira']);
  });

  it('looks further back when few conversations match', async () => {
    state.all = [
      ...Array.from({ length: 90 }, (_, index) => chat(`Chat ${index}`)),
      chat('Far back', { unreadCount: 1 }),
    ];
    const { filter } = open();
    await opened('Chat 0');
    const asked = state.list.mock.calls.length;
    expect(asked).toBe(1);
    filter('unread');
    expect(screen.queryByText('none')).toBeNull();
    await waitFor(() => expect(rows()).toEqual(['Far back']));
    expect(state.list).toHaveBeenCalledTimes(3);
  });

  it('looks only so far back by itself, and forgets it with the filter', async () => {
    state.all = Array.from({ length: 400 }, (_, index) =>
      chat(`Chat ${index}`)
    );
    const { client, filter } = open();
    await opened('Chat 0');
    filter('unread');
    await screen.findByText('none lately');
    expect(state.list).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByRole('button', { name: 'more' }));
    await waitFor(() => expect(state.list).toHaveBeenCalledTimes(4));
    await screen.findByText('none lately');

    // Without the filter a new message asks for one page again, not for four.
    filter('all');
    await waitFor(() => expect(state.list).toHaveBeenCalledTimes(5));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    await act(() => client.invalidateQueries());
    expect(state.list).toHaveBeenCalledTimes(6);
    expect(state.list.mock.lastCall?.[1].offset).toBe(0);
  });

  it('ends where the server refuses to go further', async () => {
    state.all = Array.from({ length: 1100 }, (_, index) =>
      chat(`Chat ${index}`)
    );
    const { filter } = open();
    await opened('Chat 0');
    filter('unread');
    for (let page = 4; page <= 26; page += 1) {
      await screen.findByText('none lately');
      fireEvent.click(screen.getByRole('button', { name: 'more' }));
      await waitFor(() => expect(state.list).toHaveBeenCalledTimes(page));
    }
    expect(await screen.findByText('none')).toBeInTheDocument();
    expect(state.list.mock.lastCall?.[1].offset).toBe(1000);
    expect(screen.queryByRole('button', { name: 'more' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('counts nothing as unread in a channel the person never joined', async () => {
    const never = { type: 'channel', unreadCount: 9 } as const;
    state.all = [
      chat('Never joined', { ...never, members: [] }),
      chat('Joined', never),
    ];
    const { filter } = open();
    await opened('Never joined');
    expect(screen.getAllByText('unread_messages_count 9')).toHaveLength(1);
    filter('unread');
    expect(rows()).toEqual(['Joined']);
  });

  it('marks a new chat of a connected site in the rail', async () => {
    state.all = [site('Visitor', { members: [], unreadCount: 3 })];
    state.query = 'scope=external';
    open({ isCollapsed: true });
    expect(
      await screen.findByRole('button', {
        name: 'Visitor, unread_messages_count 3',
      })
    ).toBeInTheDocument();
  });

  it('shows every conversation in the rail, whatever the filter', async () => {
    state.all = [chat('Minh'), chat('Product', { type: 'channel' })];
    const { filter } = open({ isCollapsed: true });
    await opened('Minh');
    filter('unread');
    expect(
      within(screen.getByRole('list'))
        .getAllByRole('button')
        .map((row) => row.getAttribute('aria-label'))
    ).toEqual(['Minh', 'Product']);
  });

  it('does not speak of unread messages where no site is connected', async () => {
    state.all = [];
    state.query = 'scope=external';
    const { filter } = open();
    filter('unread');
    await screen.findByText('empty_conversations_title');
    expect(screen.queryByText('none')).toBeNull();
  });

  it('says so when nothing is unread', async () => {
    state.all = [chat('Minh')];
    const { filter } = open();
    await opened('Minh');
    filter('unread');
    expect(screen.getByText('none')).toBeInTheDocument();
  });

  it('says when the list does not load, and tries again', async () => {
    state.all = [chat('Minh')];
    state.failing = true;
    open();
    // In the list, and in the page for small windows, where the list is closed.
    const said = await screen.findAllByRole('alert');
    expect(said.map((alert) => alert.textContent)).toEqual([
      'failedagain',
      'failedagain',
    ]);
    expect(said[1]?.parentElement?.className).toContain('md:hidden');
    // The page beside the list must not claim that there are none.
    expect(screen.queryByText('empty')).toBeNull();
    state.failing = false;
    fireEvent.click(within(said[0]!).getByRole('button'));
    await opened('Minh');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['the website', false, 'Minh'],
    ['the desktop app', true, 'Product'],
  ])(
    'opens the first conversation of the list in %s',
    async (_, desktop, title) => {
      if (!desktop)
        document.documentElement.removeAttribute('data-desktop-shell');
      state.all = [chat('Product', { type: 'channel' }), chat('Minh')];
      render(
        <QueryClientProvider client={new QueryClient()}>
          <ChatWorkspace
            currentUserId="me"
            defaultConversationScope="personal"
            showSidebar={false}
            variant="standalone"
            wsId="ws"
          />
        </QueryClientProvider>
      );
      await opened(title);
    }
  );

  it('says it in the rail too', async () => {
    state.all = [chat('Minh')];
    state.failing = true;
    open({ isCollapsed: true });
    const retry = await screen.findByRole('button', { name: 'failed again' });
    state.failing = false;
    fireEvent.click(retry);
    await opened('Minh');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opens a linked channel in the same list', async () => {
    state.all = [chat('Minh'), chat('Product', { type: 'channel' })];
    state.query = 'scope=personal&conversationId=Product';
    open();
    await opened('Product');
    expect(state.query).toBe('scope=personal&conversationId=Product');
    expect(rows()).toEqual(['Minh', 'Product']);
    expect(
      localStorage.getItem('tuturuuu.chat.selectedConversation.ws.all')
    ).toBe('Product');
  });

  it('shows the connected sites for a link to one of their conversations', async () => {
    state.all = [chat('Minh'), site('Visitor')];
    state.query = 'conversationId=Visitor';
    open();
    await waitFor(() => expect(state.query).toContain('scope=external'));
    await opened('Visitor');
    expect(state.query).toContain('conversationId=Visitor');
  });

  it.each([
    ['personal', 'personal'],
    ['workspaces', 'workspaces'],
  ] as const)(
    'creates channels of a %s workspace as the website does',
    async (scope, conversationScope) => {
      state.all = [chat('Minh')];
      open({ scope });
      await opened('Minh');
      expect(state.dialog).toMatchObject({
        allowedTypes: ['direct', 'group', 'channel', 'ai'],
        canCreateFriendRequest: true,
        conversationScope,
      });
    }
  );

  it('keeps the pictures in the rail, with names and unread messages', async () => {
    state.all = [chat('Minh', { unreadCount: 3 }), chat('Team')];
    open({ isCollapsed: true });
    await opened('Minh');
    expect(
      screen.getAllByRole('button').map((row) => row.getAttribute('aria-label'))
    ).toEqual(['Minh, unread_messages_count 3', 'Team']);
  });
});

describe('a row of the list', () => {
  const now = new Date(2026, 11, 23, 15, 0);
  it.each([
    [new Date(2026, 11, 23, 9, 5), /9:05|09:05/],
    [new Date(2026, 11, 22, 23, 59), /^Tue$/],
    [new Date(2026, 11, 17, 8), /^Thu$/],
    [new Date(2026, 11, 16, 8), /^Dec 16$/],
    [new Date(2025, 11, 23, 8), /2025/],
  ])('shows %s as %s', (date, text) => {
    expect(formatChatListTime(date.toISOString(), 'en', now)).toMatch(text);
  });
  it('shows no time for a broken date', () => {
    expect(formatChatListTime('?', 'en', now)).toBe('');
  });

  const message = {
    attachments: [],
    content: 'Done',
    deletedAt: null,
    kind: 'user',
    metadata: {},
    sender: { displayName: 'An' },
  } as unknown as NonNullable<ChatConversation['latestMessage']>;
  it.each([
    ['group', {}, 'An: Done'],
    ['channel', {}, 'An: Done'],
    ['direct', {}, 'Done'],
    ['channel', { deletedAt: '2026-12-01' }, 'deleted'],
    ['channel', { kind: 'system' }, 'updated'],
  ] as const)('names the sender in a %s %o', (type, more, text) => {
    expect(
      getChatListPreview(
        chat('Team', { latestMessage: { ...message, ...more }, type }),
        { messageDeleted: 'deleted', systemEvent: 'updated' }
      )
    ).toBe(text);
  });
});
