import type { CalendarDate } from '../../logic/shared/zonedTime';
import type {
  ChatAttachmentItemData,
  ChatMessagePermissions,
  ChatRichMessage,
  ChatSafetyActionKind,
  ChatSendPayload,
} from './messageTypes';
import type {
  ChatConversationMemberItem,
  ChatUserProfile,
} from './peopleTypes';
import type { ChatConversationKind } from './types';

export type {
  ChatAttachmentItemData,
  ChatConversationKind,
  ChatConversationMemberItem,
  ChatMessagePermissions,
  ChatRichMessage,
  ChatSafetyActionKind,
  ChatSendPayload,
  ChatUserProfile,
};

/**
 * Thread message extending `ChatRichMessage` with server fields used by
 * day dividers, unread placement, read receipts, and external-chat rendering.
 */
export interface ChatThreadMessage extends ChatRichMessage {
  /** ISO-8601 / PostgreSQL timestamptz timestamp from the server. */
  readonly createdAt?: string | null;
  readonly editedAt?: string | null;
  readonly deletedAt?: string | null;
  /** True when `message.metadata.externalChat === true` (bridged external chat). */
  readonly externalChat?: boolean;
  readonly senderAvatarUrl?: string | null;
}

/**
 * Server-resolved link preview payload matching Flutter `ChatLinkPreview`.
 * `imageUrl` is kept only for schema parity and is never fetched or rendered.
 */
export interface ChatLinkPreviewData {
  readonly url: string;
  readonly title?: string | null;
  readonly description?: string | null;
  readonly imageUrl?: string | null;
  readonly siteName?: string | null;
  readonly error?: string | null;
}

export interface ChatThreadConversation {
  readonly id: string;
  readonly wsId?: string;
  readonly kind: ChatConversationKind;
  readonly title?: string | null;
  readonly description?: string | null;
  readonly members: readonly ChatConversationMemberItem[];
  readonly isReadOnlyAgent?: boolean;
  readonly latestMessageContent?: string | null;
}

export interface ChatTypingPerson {
  readonly userId: string;
  readonly displayName?: string | null;
}

export interface ChatReadReceiptInfo {
  readonly messageId: string;
  readonly readers: readonly ChatUserProfile[];
}

export interface ChatDayRow {
  readonly kind: 'day';
  readonly id: string;
  readonly day: CalendarDate;
  readonly label: string;
}

export interface ChatUnreadRow {
  readonly kind: 'unread';
  readonly id: string;
}

export interface ChatThreadMessageItemRow {
  readonly kind: 'message';
  readonly id: string;
  readonly message: ChatThreadMessage;
  readonly isMine: boolean;
  readonly startsGroup: boolean;
  readonly endsGroup: boolean;
}

export interface ChatStreamingItemRow {
  readonly kind: 'streaming';
  readonly id: string;
  readonly content: string;
  readonly senderName: string;
}

export type ChatThreadRow =
  | ChatDayRow
  | ChatUnreadRow
  | ChatThreadMessageItemRow
  | ChatStreamingItemRow;

export interface ChatCheckedLink {
  readonly href: string;
  readonly scheme: 'http' | 'https';
  readonly host: string;
  readonly displayHost: string;
  readonly visibleText: string;
  readonly mismatchedHost: boolean;
}

export type ChatMarkdownInline =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'bold'; readonly children: readonly ChatMarkdownInline[] }
  | {
      readonly type: 'italic';
      readonly children: readonly ChatMarkdownInline[];
    }
  | {
      readonly type: 'strike';
      readonly children: readonly ChatMarkdownInline[];
    }
  | { readonly type: 'code'; readonly code: string }
  | { readonly type: 'link'; readonly link: ChatCheckedLink };

export interface ChatMarkdownListItem {
  readonly depth: number;
  readonly ordered: boolean;
  readonly marker: string;
  readonly children: readonly ChatMarkdownInline[];
}

export type ChatMarkdownBlock =
  | {
      readonly type: 'paragraph';
      readonly children: readonly ChatMarkdownInline[];
    }
  | {
      readonly type: 'heading';
      readonly level: number;
      readonly children: readonly ChatMarkdownInline[];
    }
  | {
      readonly type: 'codeBlock';
      readonly language: string | null;
      readonly code: string;
    }
  | {
      readonly type: 'blockquote';
      readonly lines: readonly (readonly ChatMarkdownInline[])[];
    }
  | { readonly type: 'list'; readonly items: readonly ChatMarkdownListItem[] };

export type ChatVideoPlaybackState =
  | 'loading'
  | 'playing'
  | 'paused'
  | 'ended'
  | 'error';

/**
 * Props handed to an optional native video surface adapter (e.g. `expo-video`)
 * so `ChatFullScreenVideoModal` stays free of direct native-module imports.
 */
export interface ChatVideoSurfaceProps {
  readonly uri: string;
  readonly playing: boolean;
  readonly onReady: () => void;
  readonly onError: () => void;
  readonly onEnded: () => void;
}

export interface ChatThreadScrollState {
  readonly isAtNewest: boolean;
  readonly pendingNewCount: number;
  readonly lastSeenNewestId: string | null;
  readonly oldestMessageId: string | null;
  readonly seenMessageIds?: readonly string[];
  readonly streamingPendingCounted?: boolean;
}

export type ChatOpenLinkHandler = (
  href: string,
  host: string
) => void | Promise<void>;
