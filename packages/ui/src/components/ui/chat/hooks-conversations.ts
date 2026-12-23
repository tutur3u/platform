'use client';

import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  type ChatConversation,
  type ChatConversationPage,
  type CreateChatConversationPayload,
  createWorkspaceChatConversation,
  deleteWorkspaceChatConversation,
  listWorkspaceChatConversations,
  listWorkspaceChatConversationsPage,
  markWorkspaceChatConversationRead,
  type UpdateChatConversationPayload,
  updateWorkspaceChatConversation,
} from '@tuturuuu/internal-api';
import {
  encodePathSegment,
  getInternalApiClient,
} from '@tuturuuu/internal-api/client';
import { chatQueryKeys } from './query-keys';
import { LAST_CHAT_OFFSET } from './utils';

export function useChatConversations(
  wsId: string,
  archived: 'active' | 'all' | 'archived' = 'active'
) {
  return useQuery({
    queryFn: () => listWorkspaceChatConversations(wsId, { archived }),
    queryKey: chatQueryKeys.conversations(wsId, archived),
    staleTime: 15_000,
  });
}

export function useInfiniteChatConversations({
  archived = 'active',
  limit = 40,
  scope,
  wsId,
}: {
  archived?: 'active' | 'all' | 'archived';
  limit?: number;
  scope?: 'external';
  wsId: string;
}) {
  return useInfiniteQuery<
    ChatConversationPage,
    Error,
    InfiniteData<ChatConversationPage>,
    ReturnType<typeof chatQueryKeys.conversationsInfinite>,
    number
  >({
    getNextPageParam: ({ nextOffset }) =>
      nextOffset === null || nextOffset > LAST_CHAT_OFFSET
        ? undefined
        : nextOffset,
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      listWorkspaceChatConversationsPage(wsId, {
        archived,
        limit,
        offset: pageParam,
        scope,
      }),
    queryKey: chatQueryKeys.conversationsInfinite(
      wsId,
      archived,
      limit,
      scope ?? 'all'
    ),
    staleTime: 15_000,
  });
}

/**
 * Cuts every list back to its newest page. All pages that are loaded are asked
 * for again after each new message, so a filter must not leave its own behind.
 */
export async function keepNewestChatConversations(
  queryClient: QueryClient,
  wsId: string
) {
  const lists = queryClient
    .getQueriesData<InfiniteData<ChatConversationPage>>({
      queryKey: [...chatQueryKeys.all(wsId), 'conversations'],
    })
    .filter(([, data]) => (data?.pages?.length ?? 0) > 1);
  await Promise.all(
    lists.map(async ([queryKey]) => {
      // A request on its way would bring the other pages back.
      await queryClient.cancelQueries({ exact: true, queryKey });
      queryClient.setQueryData<InfiniteData<ChatConversationPage>>(
        queryKey,
        (data) =>
          data && {
            pageParams: data.pageParams.slice(0, 1),
            pages: data.pages.slice(0, 1),
          }
      );
      await queryClient.invalidateQueries({ exact: true, queryKey });
    })
  );
}

export function flattenChatConversationPages(
  data?: InfiniteData<ChatConversationPage>
) {
  return data?.pages.flatMap((page) => page.conversations) ?? [];
}

export function useCreateChatConversation(wsId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: CreateChatConversationPayload) =>
      createWorkspaceChatConversation(wsId, payload),
    onSuccess: ({ conversation }) => {
      queryClient.setQueryData<ChatConversation[]>(
        chatQueryKeys.conversations(wsId, 'active'),
        (current = []) => {
          const withoutDuplicate = current.filter(
            (item) => item.id !== conversation.id
          );
          return [conversation, ...withoutDuplicate];
        }
      );
      queryClient.invalidateQueries({
        queryKey: [...chatQueryKeys.all(wsId), 'conversations'],
      });
    },
  });
}

export function useDeleteChatConversation(wsId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (conversationId: string) =>
      deleteWorkspaceChatConversation(wsId, conversationId),
    onSuccess: ({ result }) => {
      queryClient.setQueryData<ChatConversation[]>(
        chatQueryKeys.conversations(wsId, 'active'),
        (current = []) =>
          current.filter((item) => item.id !== result.conversationId)
      );
      // At once, so the next conversation opens instead of this one again.
      queryClient.setQueriesData<InfiniteData<ChatConversationPage>>(
        {
          queryKey: [
            ...chatQueryKeys.conversations(wsId, 'active'),
            'infinite',
          ],
        },
        (current) =>
          current && {
            ...current,
            pages: current.pages.map((page) => ({
              ...page,
              conversations: page.conversations.filter(
                (item) => item.id !== result.conversationId
              ),
            })),
          }
      );
      queryClient.invalidateQueries({
        queryKey: [...chatQueryKeys.all(wsId), 'conversations'],
      });
    },
  });
}

export function useUpdateChatConversation(wsId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      conversationId,
      payload,
    }: {
      conversationId: string;
      payload: UpdateChatConversationPayload;
    }) => updateWorkspaceChatConversation(wsId, conversationId, payload),
    onSuccess: ({ conversation }) => {
      queryClient.setQueryData<ChatConversation[]>(
        chatQueryKeys.conversations(wsId, 'active'),
        (current = []) =>
          current.map((item) =>
            item.id === conversation.id ? conversation : item
          )
      );
      queryClient.invalidateQueries({
        queryKey: [...chatQueryKeys.all(wsId), 'conversations'],
      });
    },
  });
}

export function useGenerateChatConversationTitle(wsId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (conversationId: string) =>
      generateChatConversationTitle(wsId, conversationId),
    onSuccess: ({ conversation }) => {
      queryClient.setQueryData<ChatConversation[]>(
        chatQueryKeys.conversations(wsId, 'active'),
        (current = []) =>
          current.map((item) =>
            item.id === conversation.id ? conversation : item
          )
      );
      queryClient.invalidateQueries({
        queryKey: [...chatQueryKeys.all(wsId), 'conversations'],
      });
    },
  });
}

function generateChatConversationTitle(wsId: string, conversationId: string) {
  const client = getInternalApiClient();
  return client.json<{ conversation: ChatConversation; title: string }>(
    `/api/v1/workspaces/${encodePathSegment(
      wsId
    )}/chat/conversations/${encodePathSegment(conversationId)}/title`,
    {
      cache: 'no-store',
      method: 'POST',
    }
  );
}

export function useMarkChatConversationRead({
  conversationId,
  wsId,
}: {
  conversationId?: string | null;
  wsId: string;
}) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (messageId?: string | null) => {
      if (!conversationId) {
        throw new Error('Conversation is required');
      }

      return markWorkspaceChatConversationRead(wsId, conversationId, {
        messageId,
      });
    },
    onSuccess: ({ conversation }) => {
      queryClient.setQueryData<ChatConversation[]>(
        chatQueryKeys.conversations(wsId, 'active'),
        (current = []) =>
          current.map((item) =>
            item.id === conversation.id ? conversation : item
          )
      );
    },
  });
}
