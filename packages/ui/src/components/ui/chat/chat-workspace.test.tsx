import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChatWorkspace } from './chat-workspace';

const state = vi.hoisted(() => ({
  conversation: null as unknown,
  mark: vi.fn(),
  messages: [] as unknown[],
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/ws',
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('./hooks', () => {
  const idle = () => ({ isPending: false, mutate: vi.fn() });
  return {
    flattenChatConversationPages: () => [state.conversation],
    flattenChatMessagePages: () => state.messages,
    useChatMessageSearch: () => ({ data: [] }),
    useChatRealtime: () => ({
      onlineConversationIds: new Set(),
      typingConversationIds: new Set(),
    }),
    useCreateChatConversation: idle,
    useDeleteChatConversation: idle,
    useDeleteChatMessage: idle,
    useGenerateChatConversationTitle: idle,
    useInfiniteChatConversations: () => ({}),
    useInfiniteChatMessages: () => ({}),
    useMarkChatConversationRead: () => ({ mutate: state.mark }),
    useOpenChatAttachment: idle,
    useToggleChatReaction: idle,
    useUpdateChatConversation: idle,
    useUploadChatAttachment: idle,
  };
});
vi.mock('./chat-agent-details-sidebar', () => ({
  ChatAgentDetailsSidebar: () => null,
}));
vi.mock('./chat-ai-details-sidebar', () => ({
  ChatAiDetailsSidebar: () => null,
}));
vi.mock('./chat-conversation-thread', () => ({
  ChatConversationThread: () => null,
}));
vi.mock('./chat-external-context-sidebar', () => ({
  ChatExternalContextSidebar: () => null,
}));
vi.mock('./chat-shared-content-sidebar', () => ({
  ChatSharedContentSidebar: () => null,
}));
vi.mock('./chat-sidebar', () => ({
  ChatConversationFilterMenu: () => null,
  ChatSidebar: () => null,
}));
vi.mock('./chat-workspace-header', () => ({
  ChatHeader: () => null,
  EmptyConversationState: () => null,
  LinkedConversationState: () => null,
}));
vi.mock('./create-conversation-dialog', () => ({
  CreateConversationDialog: () => null,
}));
vi.mock('./friend-requests-button', () => ({
  FriendRequestsButton: () => null,
}));

const CHAT = '0751d168-30a9-450b-a841-863e0fa805df';
const MESSAGE = '1751d168-30a9-450b-a841-863e0fa805df';
let visibility: DocumentVisibilityState;

beforeEach(() => {
  visibility = 'hidden';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visibility
  );
  state.mark.mockReset();
  state.messages = [{ createdAt: '2026-12-23T03:00:00Z', id: MESSAGE }];
  state.conversation = {
    id: CHAT,
    latestMessage: null,
    members: [{ userId: 'me' }],
    metadata: {},
    title: 'Team',
    type: 'channel',
  };
});

afterEach(() => vi.restoreAllMocks());

function open(userId: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChatWorkspace currentUserId={userId} wsId="ws" />
    </QueryClientProvider>
  );
}

function show() {
  visibility = 'visible';
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

it('marks the open conversation as read only once someone can see it', () => {
  open('me');
  expect(state.mark).not.toHaveBeenCalled();
  show();
  expect(state.mark).toHaveBeenCalledTimes(1);
  expect(state.mark.mock.calls[0]?.[0]).toBe(MESSAGE);
});

it('never marks a conversation the person is not a member of', () => {
  open('someone-else');
  show();
  expect(state.mark).not.toHaveBeenCalled();
});
