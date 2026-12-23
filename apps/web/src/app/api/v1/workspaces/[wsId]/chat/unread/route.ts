import { type NextRequest, NextResponse } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import {
  type ChatConversation,
  callPrivateChatRpc,
  chatRpcErrorResponse,
  resolveChatRouteContext,
} from '@/lib/chat/private-rpc';
import { summarizeUnreadChat, UNREAD_LOOKBACK } from '@/lib/chat/unread';

type RouteParams = {
  wsId: string;
};

// Read-only: the latest conversations the signed-in person has unread messages
// in. It answers names and numbers, and never marks anything as read.
export const GET = withSessionAuth<RouteParams>(
  async (_request: NextRequest, auth, params) => {
    const context = await resolveChatRouteContext({
      auth,
      permission: 'view_chat',
      wsId: params.wsId,
    });
    if (!context.ok) return context.response;

    try {
      const conversations = await callPrivateChatRpc<ChatConversation[] | null>(
        'chat_list_conversations_by_recency',
        {
          p_actor_user_id: auth.user.id,
          p_archived: 'active',
          p_limit: UNREAD_LOOKBACK,
          p_ws_id: context.context.normalizedWsId,
        }
      );
      return NextResponse.json(
        summarizeUnreadChat(conversations ?? [], auth.user.id),
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    } catch (error) {
      return chatRpcErrorResponse(error, 'Failed to load unread chats');
    }
  },
  {
    // Home asks once a minute at most. The count is per address or person,
    // and shared with the other limited reads.
    rateLimit: { windowMs: 60_000, maxRequests: 120 },
    rateLimitKind: 'read',
  }
);
