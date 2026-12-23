import { chatBasePath } from './chat-internal';
import type { ChatConversationType } from './chat-types';
import { getInternalApiClient, type InternalApiClientOptions } from './client';

export interface ChatUnreadConversation {
  id: string;
  /** Null when Chat would show a name of its own, such as "Direct message". */
  name: string | null;
  /** Which of Chat's two lists it is in. A link has to say so. */
  scope: 'personal' | 'workspaces';
  type: ChatConversationType;
  unread: number;
}

export interface ChatUnreadSummary {
  conversations: ChatUnreadConversation[];
  /** There are more conversations with unread messages than listed here. */
  more: boolean;
}

/** Names and numbers only. Asking never marks anything as read. */
export async function getWorkspaceChatUnread(
  workspaceId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<ChatUnreadSummary>(
    `${chatBasePath(workspaceId)}/unread`,
    { cache: 'no-store' }
  );
}
