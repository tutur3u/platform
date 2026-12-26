import {
  foldSearchText,
  matchesFoldedSearch,
} from '../../logic/shared/searchText';
import type { ChatConversationKind, ChatConversationSummary } from './types';

export type ChatScope = 'workspaces' | 'personal';

export type ChatArchivedFilter = 'active' | 'archived' | 'all';

/** Order shown in the Filters sheet (matches Flutter `_ChatFilters`). */
export const CHAT_FILTER_CONVERSATION_KINDS: readonly ChatConversationKind[] = [
  'channel',
  'direct',
  'group',
  'ai',
];

/** Order shown in the Create Conversation sheet (matches Flutter `ChatConversationType.values`). */
export const CHAT_CREATE_CONVERSATION_KINDS: readonly ChatConversationKind[] = [
  'ai',
  'channel',
  'direct',
  'group',
];

export const CHAT_ARCHIVED_FILTERS: readonly ChatArchivedFilter[] = [
  'active',
  'archived',
  'all',
];

export const CHAT_SEARCH_MIN_QUERY_LENGTH = 2;
export const CHAT_SEARCH_DEBOUNCE_MS = 300;
export const CHAT_SEARCH_MAX_CONVERSATIONS = 8;

export const CHAT_CONVERSATION_TITLE_MAX_LENGTH = 255;
export const CHAT_CONVERSATION_DESCRIPTION_MAX_LENGTH = 2000;
export const CHAT_CONVERSATION_MAX_PARTICIPANTS = 50;

export interface ChatDirectoryPerson {
  id: string;
  displayName: string;
  handle?: string | null;
  avatarUrl?: string | null;
  blocked?: boolean;
  canContact?: boolean;
}

export interface ChatCreateConversationDraft {
  type: ChatConversationKind;
  title?: string;
  description?: string;
  participantUserIds?: readonly string[];
  aiEnabled?: boolean;
  autoReply?: boolean;
}

export interface ChatSearchConversationHit {
  id: string;
  title?: string | null;
  kind: ChatConversationKind;
  avatarUrl?: string | null;
  memberNames?: readonly string[];
}

export interface ChatSearchMessageHit {
  id: string;
  conversationId: string;
  conversationTitle?: string | null;
  senderId?: string | null;
  senderName?: string | null;
  senderAvatarUrl?: string | null;
  senderBlocked?: boolean;
  kind: 'user' | 'assistant' | 'system';
  content: string;
  deleted?: boolean;
  deletedAt?: string | null;
  attachmentFilenames?: readonly string[];
  timeLabel?: string | null;
}

export interface ChatSearchResponse {
  conversations?: readonly ChatSearchConversationHit[] | null;
  messages: readonly ChatSearchMessageHit[];
}

export interface ChatFilterState {
  scope: ChatScope;
  typeFilters: readonly ChatConversationKind[];
  archivedFilter: ChatArchivedFilter;
}

export function requiresChatParticipants(kind: ChatConversationKind): boolean {
  return kind === 'direct' || kind === 'group';
}

export function isPlainTextQueryReady(query: string): boolean {
  return query.trim().length >= CHAT_SEARCH_MIN_QUERY_LENGTH;
}

/**
 * Toggles a conversation type filter while enforcing Flutter's rule that at
 * least one type remains selected (`next.length > 1` before removing).
 */
export function toggleChatTypeFilter(
  current: readonly ChatConversationKind[],
  kind: ChatConversationKind
): ChatConversationKind[] {
  const next = new Set<ChatConversationKind>(current);
  if (next.has(kind)) {
    if (next.size > 1) {
      next.delete(kind);
    }
  } else {
    next.add(kind);
  }
  return CHAT_FILTER_CONVERSATION_KINDS.filter((item) => next.has(item));
}

/** Matches Flutter `ChatState._matchesScope` for scope + type filters. */
export function conversationMatchesChatFilters(
  conversation: Pick<ChatConversationSummary, 'kind'>,
  filters: Pick<ChatFilterState, 'scope' | 'typeFilters'>
): boolean {
  const inScope =
    filters.scope === 'personal'
      ? conversation.kind === 'direct' || conversation.kind === 'group'
      : conversation.kind === 'channel' || conversation.kind === 'ai';
  return inScope && filters.typeFilters.includes(conversation.kind);
}

/**
 * Matches plain text with Vietnamese diacritic folding and case insensitivity.
 * Never constructs a RegExp from the query.
 */
export function matchPlainTextSearch(
  haystack: string | null | undefined,
  query: string
): boolean {
  if (query.trim().length === 0) return false;
  return matchesFoldedSearch(haystack, query);
}

/** Matches any non-null field using plain-text substring matching. */
export function matchPlainTextFields(
  fields: readonly (string | null | undefined)[],
  query: string
): boolean {
  const foldedQuery = foldSearchText(query);
  if (foldedQuery.length === 0) return false;
  return fields.some(
    (field) => field != null && foldSearchText(field).includes(foldedQuery)
  );
}

/** Matches Flutter `chatPersonName`: trims name or falls back to localized Unknown. */
export function resolveChatPersonName(
  displayName: string | null | undefined,
  unknownLabel: string
): string {
  const trimmed = displayName?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : unknownLabel;
}

/** Matches Flutter `chatSenderName`: assistant falls back to Mira, user to localized Unknown. */
export function resolveChatSenderName(
  hit: Pick<ChatSearchMessageHit, 'kind' | 'senderName'>,
  unknownLabel: string
): string {
  if (hit.kind === 'assistant') {
    const trimmed = hit.senderName?.trim() ?? '';
    return trimmed.length > 0 ? trimmed : 'Mira';
  }
  return resolveChatPersonName(hit.senderName, unknownLabel);
}

/** Matches Flutter `ChatConversation.displayTitle`. */
export function resolveChatConversationTitle(
  conversation: Pick<
    ChatSearchConversationHit,
    'title' | 'kind' | 'memberNames'
  >,
  untitledLabel: string
): string {
  const trimmed = conversation.title?.trim() ?? '';
  if (trimmed.length > 0) return trimmed;
  if (conversation.kind === 'ai') return 'Mira';
  const names = (conversation.memberNames ?? [])
    .map((name) => name.trim())
    .filter((name) => name.length > 0)
    .slice(0, 3);
  if (names.length > 0) return names.join(', ');
  return untitledLabel;
}

/**
 * Excludes blocked or non-contactable people and deduplicates by id.
 * Never surfaces blocked people in participant pickers.
 */
export function filterContactableDirectoryPeople(
  people: readonly ChatDirectoryPerson[],
  blockedUserIds: ReadonlySet<string>
): ChatDirectoryPerson[] {
  const seen = new Set<string>();
  const visible: ChatDirectoryPerson[] = [];
  for (const person of people) {
    if (!person.id || seen.has(person.id)) continue;
    if (blockedUserIds.has(person.id)) continue;
    if (person.blocked === true) continue;
    if (person.canContact === false) continue;
    seen.add(person.id);
    visible.push(person);
  }
  return visible;
}

/** Matches Flutter `ChatState.visibleSearchResults`: excludes messages from blocked senders. */
export function filterVisibleSearchMessages(
  messages: readonly ChatSearchMessageHit[],
  blockedUserIds: ReadonlySet<string>
): ChatSearchMessageHit[] {
  return messages.filter((message) => {
    if (message.senderBlocked === true) return false;
    if (message.senderId && blockedUserIds.has(message.senderId)) return false;
    return true;
  });
}

/**
 * Plain-text local title match over loaded conversations, capped at 8 rows
 * matching Flutter `ChatSearchResults`.
 */
export function matchLocalConversations(
  conversations: readonly ChatSearchConversationHit[],
  query: string,
  untitledLabel: string,
  limit: number = CHAT_SEARCH_MAX_CONVERSATIONS
): ChatSearchConversationHit[] {
  if (query.trim().length === 0) return [];
  const matches: ChatSearchConversationHit[] = [];
  for (const conversation of conversations) {
    const title = resolveChatConversationTitle(conversation, untitledLabel);
    if (matchPlainTextSearch(title, query)) {
      matches.push(conversation);
      if (matches.length >= limit) break;
    }
  }
  return matches;
}

const MARKDOWN_NOISE = new Set(['*', '_', '`', '>', '#']);

function stripInlinePreviewNoise(raw: string): string {
  let out = '';
  let prevSpace = false;
  for (const ch of raw) {
    if (MARKDOWN_NOISE.has(ch)) continue;
    const isSpace = ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t';
    if (isSpace) {
      if (!prevSpace && out.length > 0) {
        out += ' ';
        prevSpace = true;
      }
    } else {
      out += ch;
      prevSpace = false;
    }
  }
  return out.trim();
}

/** Matches Flutter `chatMessagePreview`. */
export function formatChatSearchMessagePreview(
  message: Pick<
    ChatSearchMessageHit,
    'content' | 'deleted' | 'deletedAt' | 'attachmentFilenames'
  >,
  deletedLabel: string,
  formatAttachmentCount: (count: number) => string
): string {
  if (message.deleted || message.deletedAt != null) return deletedLabel;
  const cleaned = stripInlinePreviewNoise(message.content);
  if (cleaned.length > 0) return cleaned;
  const attachments = message.attachmentFilenames ?? [];
  if (attachments.length === 1) return attachments[0] ?? '';
  if (attachments.length > 1) return formatAttachmentCount(attachments.length);
  return '';
}
