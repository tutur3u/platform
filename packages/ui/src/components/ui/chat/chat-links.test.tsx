import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { ChatConversation } from '@tuturuuu/internal-api';
import { type Ref, useEffect, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '../sonner';
import { ChatSidebarPanel } from './chat-sidebar-panel';
import { ChatWorkspace } from './chat-workspace';
import { chatQueryKeys } from './query-keys';

const state = vi.hoisted(() => ({
  active: [] as unknown[],
  archived: [] as unknown[],
  asked: [] as (string | null)[],
  create: vi.fn(),
  external: [] as unknown[],
  failing: false,
  list: vi.fn(),
  listeners: new Set<() => void>(),
  mark: vi.fn(),
  mounted: [] as string[],
  /** When set, an address change waits here, as a real navigation does. */
  navigation: null as { href: string | null } | null,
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
    if (state.navigation) {
      state.navigation.href = href;
      return;
    }
    arrive(href);
  },
};
function arrive(href: string) {
  state.query = href.split('?')[1] ?? '';
  for (const listener of state.listeners) listener();
}
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/internal-api', () => ({
  InternalApiError: class extends Error {},
  createWorkspaceChatConversation: (...args: unknown[]) =>
    state.create(...args),
  deleteWorkspaceChatConversation: async (_: string, id: string) => {
    state.archived = state.active.filter((item) => idOf(item) === id);
    state.active = state.active.filter((item) => idOf(item) !== id);
    return { result: { conversationId: id } };
  },
  listWorkspaceChatConversationsPage: (...args: unknown[]) =>
    state.list(...args),
}));
vi.mock('./hooks', async () => {
  const idle = () => ({ isPending: false, mutate: vi.fn() });
  return {
    ...(await vi.importActual<object>('./hooks-conversations')),
    flattenChatMessagePages: () => [
      { createdAt: '2026-12-23T03:00:00Z', id: id(9999) },
    ],
    useChatMessageSearch: () => ({ data: [] }),
    useChatRealtime: () => ({
      onlineConversationIds: new Set(),
      typingConversationIds: new Set(),
    }),
    useDeleteChatMessage: idle,
    useGenerateChatConversationTitle: idle,
    // The server refuses the messages of a chat that the person archived.
    useInfiniteChatMessages: ({
      conversationId,
    }: {
      conversationId: string | null;
    }) => {
      state.asked.push(conversationId);
      return {};
    },
    useMarkChatConversationRead: ({
      conversationId,
    }: {
      conversationId: string;
    }) => ({ mutate: () => state.mark(conversationId) }),
    useOpenChatAttachment: idle,
    useToggleChatReaction: idle,
    useUpdateChatConversation: idle,
    useUploadChatAttachment: idle,
  };
});
vi.mock('./chat-conversation-thread', () => ({
  ChatConversationThread: ({ conversationId }: { conversationId: string }) => {
    useEffect(() => {
      state.mounted.push(conversationId);
    }, [conversationId]);
    return <div data-testid="open">{conversationId}</div>;
  },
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
vi.mock('./chat-sidebar', () => ({
  ChatConversationFilterMenu: () => null,
  ChatSidebar: ({
    onSelectConversation,
    selectedConversationId,
  }: {
    onSelectConversation: (id: string) => void;
    selectedConversationId: string | null;
  }) => (
    <>
      <div data-testid="chosen">{selectedConversationId}</div>
      <button onClick={() => onSelectConversation(id(5))} type="button">
        choose 5
      </button>
    </>
  ),
}));
vi.mock('./chat-workspace-header', async (original) => ({
  ...(await original<object>()),
  ChatHeader: ({
    onDeleteConversation,
    titleRef,
  }: {
    onDeleteConversation: () => void;
    titleRef: Ref<HTMLHeadingElement>;
  }) => (
    <>
      <h1 ref={titleRef} tabIndex={-1}>
        title
      </h1>
      <button onClick={onDeleteConversation} type="button">
        archive
      </button>
    </>
  ),
}));
vi.mock('./create-conversation-dialog', () => ({
  CreateConversationDialog: () => null,
}));
vi.mock('./friend-requests-button', () => ({
  FriendRequestsButton: () => null,
}));

function idOf(item: unknown) {
  return (item as ChatConversation).id;
}
function id(number: number) {
  return `0751d168-30a9-450b-a841-${String(number).padStart(12, '0')}`;
}
function chat(number: number, more: Partial<ChatConversation> = {}) {
  return {
    archivedAt: null,
    id: id(number),
    latestMessage: null,
    members: [{ userId: 'me' }],
    metadata: {},
    title: `Chat ${number}`,
    type: 'group',
    ...more,
  };
}

const archivedAt = '2026-12-01T00:00:00Z';
let client: QueryClient;

beforeEach(() => {
  localStorage.clear();
  state.active = Array.from({ length: 150 }, (_, index) => chat(index));
  state.archived = [];
  state.asked = [];
  state.create.mockReset();
  state.navigation = null;
  state.external = [];
  state.failing = false;
  state.mounted = [];
  state.mark.mockReset();
  state.list.mockReset();
  state.list.mockImplementation(
    async (
      _: string,
      {
        archived,
        limit,
        offset,
        scope,
      }: {
        archived: 'active' | 'archived';
        limit: number;
        offset: number;
        scope?: string;
      }
    ) => {
      if (state.failing && limit === 100) throw new Error('offline');
      const all = scope
        ? archived === 'active'
          ? state.external
          : []
        : state[archived];
      const end = offset + limit;
      return {
        conversations: all.slice(offset, end),
        nextOffset: all.length > end ? end : null,
      };
    }
  );
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => vi.restoreAllMocks());

/** The page and the sidebar of the Chat app, for a personal workspace. */
function openLink(query: string) {
  state.query = query;
  render(
    <QueryClientProvider client={client}>
      <ChatSidebarPanel
        currentUserId="me"
        defaultConversationScope="personal"
        isCollapsed={false}
        wsId="ws"
      />
      <ChatWorkspace
        currentUserId="me"
        defaultConversationScope="personal"
        showSidebar={false}
        wsId="ws"
      />
    </QueryClientProvider>
  );
}
const link = (number: number) => `conversationId=${id(number)}`;
const opened = async (number: number) =>
  waitFor(() =>
    expect(screen.getByTestId('open').textContent).toBe(id(number))
  );
function press(label: string) {
  const button = screen.getByText(label);
  button.focus();
  act(() => button.click());
}
const marked = () => new Set(state.mark.mock.calls.map(([chatId]) => chatId));

describe('a link to a chat', () => {
  it.each([
    ['in the list', 3],
    ['outside the first 40', 60],
    ['on a later page of the search', 140],
  ])('opens one %s and marks no other as read', async (_, number) => {
    openLink(link(number));
    await opened(number);
    expect(state.mounted).toEqual([id(number)]);
    expect(marked()).toEqual(new Set([id(number)]));
    expect(screen.getByTestId('chosen').textContent).toBe(id(number));
    expect(new URLSearchParams(state.query).get('conversationId')).toBe(
      id(number)
    );
  });

  it('shows the list of a channel when the link does not name it', async () => {
    state.active[60] = chat(60, { type: 'channel' });
    openLink(link(60));
    await opened(60);
    await waitFor(() =>
      expect(new URLSearchParams(state.query).get('scope')).toBe('workspaces')
    );
    expect(state.mounted).toEqual([id(60)]);
    expect(marked()).toEqual(new Set([id(60)]));
  });

  it('opens a channel that the person archived but may still read', async () => {
    state.active[60] = chat(60, { archivedAt, type: 'channel' });
    openLink(link(60));
    await opened(60);
  });

  it('keeps the newest of several quick links', async () => {
    openLink(link(140));
    act(() => arrive(`/ws?${link(60)}`));
    act(() => arrive(`/ws?${link(110)}`));
    await opened(110);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(state.mounted).toEqual([id(110)]);
    expect(marked()).toEqual(new Set([id(110)]));
  });

  it('does not take the person back when it is found after a click', async () => {
    state.active[60] = chat(60, { type: 'channel' });
    const answer = state.list.getMockImplementation();
    let find = () => {};
    const found = new Promise<void>((resolve) => {
      find = resolve;
    });
    state.list.mockImplementation(async (...args) => {
      if (args[1].limit === 100) await found;
      return answer?.(...args);
    });
    openLink(link(60));
    await waitFor(() => expect(state.list).toHaveBeenCalledTimes(2));

    state.navigation = { href: null };
    act(() => screen.getByText('choose 5').click());
    await act(async () => find());
    await opened(60);
    const { href } = state.navigation;
    state.navigation = null;
    act(() => arrive(href ?? ''));
    await opened(5);
  });

  it('says that a missing chat is not found and opens no other', async () => {
    openLink(link(700));
    const region = screen
      .getAllByRole('status')
      .find((element) => element.textContent === '');
    const text = await screen.findByText('conversation_not_found');
    expect(region?.contains(text)).toBe(true);
    expect(state.mounted).toEqual([]);
    expect(state.mark).not.toHaveBeenCalled();
    expect(state.query).toBe(link(700));
    expect(localStorage.length).toBe(0);

    press('show_conversations');
    await opened(0);
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('says that it could not open the chat when the search fails', async () => {
    state.failing = true;
    openLink(link(60));
    expect(await screen.findByText('conversation_open_failed')).toBeTruthy();
    expect(state.mark).not.toHaveBeenCalled();

    // It shows that it is trying, keeps the focus and tries only once.
    const answer = state.list.getMockImplementation();
    let connect = () => {};
    const connected = new Promise<void>((resolve) => {
      connect = resolve;
    });
    state.list.mockImplementation(async (...args) => {
      await connected;
      return answer?.(...args);
    });
    state.list.mockClear();
    press('try_again');
    const button = screen.getByText('try_again');
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('true'));
    press('try_again');
    expect(document.activeElement).toBe(button);
    expect(state.list).toHaveBeenCalledTimes(1);

    state.failing = false;
    await act(async () => connect());
    await opened(60);
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('never opens a chat of another list where only one is allowed', async () => {
    state.external = [chat(1, { type: 'channel' })];
    state.query = `scope=external&${link(1)}`;
    render(
      <QueryClientProvider client={client}>
        <ChatWorkspace
          currentUserId="me"
          enforcedConversationScope="external"
          showSidebar={false}
          wsId="ws"
        />
      </QueryClientProvider>
    );
    expect(await screen.findByText('conversation_not_found')).toBeTruthy();
    expect(state.mounted).toEqual([]);
    expect(state.mark).not.toHaveBeenCalled();
  });
});

describe('an archived chat', () => {
  const me = { userId: 'me' };
  const other = { userId: id(77) };

  it('says that its history cannot be shown and asks for nothing', async () => {
    state.archived = [chat(500, { archivedAt, members: [other] as never })];
    openLink(link(500));
    expect(await screen.findByText('conversation_is_archived')).toBeTruthy();
    expect(
      screen.getByText('conversation_is_archived_description')
    ).toBeTruthy();
    // An archived group was left: nothing brings it back.
    expect(screen.queryByText('restore_chat')).toBeNull();
    expect(state.mounted).toEqual([]);
    expect(state.asked).not.toContain(id(500));
    expect(state.mark).not.toHaveBeenCalled();
    expect(screen.getByTestId('chosen').textContent).toBe(id(500));
  });

  it('comes back when a direct chat is restored', async () => {
    const direct = { members: [other] as never, type: 'direct' as const };
    state.archived = [chat(500, { ...direct, archivedAt })];
    const restored = chat(500, { ...direct, members: [me, other] as never });
    let answer = () => {};
    state.create.mockReturnValue(
      new Promise((resolve) => {
        answer = () => resolve({ conversation: restored });
      })
    );
    openLink(link(500));
    await screen.findByText('conversation_is_archived_restorable');
    press('restore_chat');
    await waitFor(() =>
      expect(screen.getByText('restore_chat').getAttribute('aria-busy')).toBe(
        'true'
      )
    );
    press('restore_chat');
    await act(async () => answer());
    await opened(500);
    expect(state.create.mock.calls).toEqual([
      ['ws', { participantUserIds: [id(77)], type: 'direct' }],
    ]);
    expect(state.mounted).toEqual([id(500)]);
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('stays closed when it cannot be restored', async () => {
    state.archived = [
      chat(500, { archivedAt, members: [other] as never, type: 'direct' }),
    ];
    state.create.mockRejectedValue(new Error('refused'));
    openLink(link(500));
    await screen.findByText('restore_chat');
    press('restore_chat');
    await waitFor(() => expect(state.create).toHaveBeenCalled());
    expect(await screen.findByText('restore_chat')).toBeTruthy();
    expect(state.mounted).toEqual([]);
  });

  it('does not open another chat that the server restored instead', async () => {
    const failed = vi.spyOn(toast, 'error');
    const direct = { members: [other] as never, type: 'direct' as const };
    state.archived = [chat(500, { ...direct, archivedAt })];
    state.create.mockResolvedValue({ conversation: chat(400, direct) });
    openLink(link(500));
    await screen.findByText('restore_chat');
    press('restore_chat');
    await waitFor(() =>
      expect(failed).toHaveBeenCalledWith('restore_chat_failed', {
        description: undefined,
      })
    );
    expect(screen.getByTestId('chosen').textContent).toBe(id(500));
    expect(screen.getByText('restore_chat')).toBeTruthy();
    expect(state.mounted).toEqual([]);
  });

  it('does not pull the person back from the chat they moved to', async () => {
    const direct = { members: [other] as never, type: 'direct' as const };
    state.archived = [chat(500, { ...direct, archivedAt })];
    let answer = () => {};
    state.create.mockReturnValue(
      new Promise((resolve) => {
        answer = () => resolve({ conversation: chat(500, direct) });
      })
    );
    openLink(link(500));
    await screen.findByText('restore_chat');
    press('restore_chat');
    await waitFor(() => expect(state.create).toHaveBeenCalled());
    press('choose 5');
    await opened(5);
    await act(async () => answer());
    await opened(5);
    expect(screen.getByTestId('chosen').textContent).toBe(id(5));
    expect(state.mounted).toEqual([id(5)]);
  });

  it('stays restored when an older lookup answers late', async () => {
    const direct = { members: [other] as never, type: 'direct' as const };
    state.archived = [chat(500, { ...direct, archivedAt })];
    state.create.mockResolvedValue({ conversation: chat(500, direct) });
    openLink(link(500));
    await screen.findByText('restore_chat');
    const list = state.list.getMockImplementation();
    let late = () => {};
    state.list.mockImplementation(async (...args) => {
      const page = await list?.(...args);
      if (args[1].limit === 100)
        await new Promise<void>((resolve) => {
          late = resolve;
        });
      return page;
    });
    const queryKey = chatQueryKeys.linkedConversation('ws', id(500), 'all');
    void client.refetchQueries({ queryKey });
    await waitFor(() => expect(client.isFetching({ queryKey })).toBe(1));
    press('restore_chat');
    await opened(500);
    // The late one goes on to the archived chats, where it finds the old state.
    state.list.mockImplementation(async (...args) => list?.(...args));
    await act(async () => late());
    await opened(500);
    expect(screen.queryByText('conversation_is_archived')).toBeNull();
  });

  it('closes when it is archived on another device', async () => {
    openLink(link(3));
    await opened(3);
    state.archived = [chat(3, { archivedAt, members: [other] as never })];
    state.active = state.active.filter((item) => idOf(item) !== id(3));
    await act(() => client.invalidateQueries());
    expect(await screen.findByText('conversation_is_archived')).toBeTruthy();
    expect(screen.queryByTestId('open')).toBeNull();
  });
});

describe('the open chat', () => {
  it.each(['nothing', 'an old "not found"'])(
    'stays open when the search fails after it left the list, with %s known',
    async (known) => {
      openLink(link(39));
      await opened(39);
      if (known !== 'nothing')
        client.setQueryData(
          chatQueryKeys.linkedConversation('ws', id(39), 'all'),
          null,
          // An answer from this very millisecond would count as a new one.
          { updatedAt: Date.now() - 1000 }
        );
      state.active = [chat(900), ...state.active];
      state.failing = true;
      await act(() => client.invalidateQueries());
      await waitFor(() =>
        expect(
          state.list.mock.calls.some(([, { limit }]) => limit === 100)
        ).toBe(true)
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(state.mounted).toEqual([id(39)]);
      await opened(39);

      // Only an answer can close it.
      state.failing = false;
      state.active = state.active.filter((item) => idOf(item) !== id(39));
      await act(() => client.invalidateQueries());
      expect(await screen.findByText('conversation_not_found')).toBeTruthy();
      expect(state.mounted).toEqual([id(39)]);
    }
  );

  it('stays open when newer chats push it out of the list', async () => {
    openLink(link(39));
    await opened(39);
    state.active = [chat(900), ...state.active];
    await act(() => client.invalidateQueries());
    await waitFor(() =>
      expect(state.list.mock.calls.some(([, { limit }]) => limit === 100)).toBe(
        true
      )
    );
    await opened(39);
    expect(state.mounted).toEqual([id(39)]);
  });

  it('makes room for the next one once it is archived', async () => {
    openLink('');
    await opened(0);
    // The old list is still there until the new one arrives.
    const answer = state.list.getMockImplementation();
    state.list.mockImplementation(async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return answer?.(...args);
    });
    act(() => screen.getByText('archive').click());
    await opened(1);
    await act(() => client.invalidateQueries());
    await opened(1);
    expect(state.mounted).toEqual([id(0), id(1)]);
  });

  it('is the newest one without a link', async () => {
    openLink('');
    await opened(0);
    expect(state.list.mock.calls.every(([, { limit }]) => limit === 40)).toBe(
      true
    );
  });
});
