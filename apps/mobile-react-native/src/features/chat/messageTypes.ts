import { parseHttpUrl } from '../../logic/shared/url';
import type { ChatDeliveryStatus } from './types';

/**
 * Quick reactions offered on a message in the same order as web and Flutter.
 * Written as Unicode escapes because they are API reaction values, not UI decoration.
 */
export const CHAT_QUICK_REACTIONS: readonly string[] = [
  '\u{1F44D}',
  '\u{2764}\u{FE0F}',
  '\u{1F602}',
  '\u{1F389}',
  '\u{1F64F}',
  '\u{1F440}',
];

export const CHAT_MESSAGE_CONTENT_MAX_LENGTH = 10000;
export const CHAT_MESSAGE_MAX_ATTACHMENTS = 20;
const CHAT_ATTACHMENT_PATH_MAX_LENGTH = 1024;
const CHAT_ATTACHMENT_FULL_PATH_MAX_LENGTH = 1200;
const CHAT_ATTACHMENT_FILENAME_MAX_LENGTH = 255;
const CHAT_ATTACHMENT_CONTENT_TYPE_MAX_LENGTH = 255;
const CHAT_ATTACHMENT_MAX_SIZE_BYTES = 104857600;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ChatMessageKind = 'user' | 'assistant' | 'system';

export type ChatRichDeliveryStatus = ChatDeliveryStatus | 'sending';

export type ChatAttachmentStatus = 'uploading' | 'queued' | 'ready' | 'failed';

export type ChatAttachmentKind = 'image' | 'video' | 'audio' | 'file';

export type ChatSafetyActionKind =
  | 'reportMessage'
  | 'reportSender'
  | 'blockSender';

export interface ChatReactionSummary {
  readonly emoji: string;
  readonly count: number;
  readonly userIds: readonly string[];
}

export interface ChatAttachmentItemData {
  readonly id: string;
  readonly filename: string;
  readonly path?: string | null;
  readonly fullPath?: string | null;
  readonly storageWsId?: string | null;
  readonly contentType?: string | null;
  readonly sizeBytes?: number | null;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly url?: string | null;
  readonly previewUrl?: string | null;
  readonly status: ChatAttachmentStatus;
  readonly errorMessage?: string | null;
}

/** Wire payload matching server `attachmentSchema` for POST .../messages. */
export interface ChatAttachmentDraft {
  readonly path: string;
  readonly filename: string;
  readonly contentType?: string | null;
  readonly sizeBytes?: number | null;
  readonly fullPath?: string | null;
  readonly storageWsId?: string | null;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface ChatRichMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly senderId?: string | null;
  readonly senderName: string;
  readonly content: string;
  readonly timeLabel: string;
  readonly mine: boolean;
  readonly kind?: ChatMessageKind;
  readonly deleted?: boolean;
  readonly deletedAt?: string | null;
  readonly externalChat?: boolean;
  readonly edited?: boolean;
  readonly streaming?: boolean;
  readonly deliveryStatus: ChatRichDeliveryStatus;
  readonly replyToMessageId?: string | null;
  readonly reactions?: readonly ChatReactionSummary[];
  readonly attachments?: readonly ChatAttachmentItemData[];
}

export interface ChatMessagePermissions {
  readonly canSend: boolean;
  readonly canReact: boolean;
  readonly canReply: boolean;
  readonly canCopy: boolean;
  readonly canDeleteOwn: boolean;
  readonly canDeleteOthers: boolean;
  readonly canAttachFiles: boolean;
  readonly canAttachMedia: boolean;
  readonly canOpenAttachments: boolean;
  readonly canReportMessage: boolean;
  readonly canReportSender: boolean;
  readonly canBlockSender: boolean;
}

/** Wire payload matching server `createMessageSchema` for POST .../messages. */
export interface ChatSendPayload {
  readonly content: string;
  readonly kind?: ChatMessageKind;
  readonly replyToMessageId?: string | null;
  readonly attachments?: readonly ChatAttachmentDraft[];
  readonly clientRequestId?: string;
}

/** Converts an uploaded attachment into the exact server `attachmentSchema` wire shape, or `null` if upload path is missing. */
export function toChatAttachmentDraft(
  attachment: ChatAttachmentItemData
): ChatAttachmentDraft | null {
  if (attachment.status !== 'ready') return null;
  const path = attachment.path?.trim() ?? '';
  const filename = attachment.filename.trim();
  if (
    path.length === 0 ||
    path.length > CHAT_ATTACHMENT_PATH_MAX_LENGTH ||
    filename.length === 0 ||
    filename.length > CHAT_ATTACHMENT_FILENAME_MAX_LENGTH
  ) {
    return null;
  }

  const draft: {
    path: string;
    filename: string;
    contentType?: string | null;
    sizeBytes?: number | null;
    fullPath?: string | null;
    storageWsId?: string | null;
    metadata?: Readonly<Record<string, unknown>>;
  } = {
    path,
    filename,
  };

  if (attachment.contentType === null) {
    draft.contentType = null;
  } else if (
    typeof attachment.contentType === 'string' &&
    attachment.contentType.length <= CHAT_ATTACHMENT_CONTENT_TYPE_MAX_LENGTH
  ) {
    draft.contentType = attachment.contentType;
  }

  if (attachment.sizeBytes === null) {
    draft.sizeBytes = null;
  } else if (
    typeof attachment.sizeBytes === 'number' &&
    Number.isInteger(attachment.sizeBytes) &&
    attachment.sizeBytes >= 0 &&
    attachment.sizeBytes <= CHAT_ATTACHMENT_MAX_SIZE_BYTES
  ) {
    draft.sizeBytes = attachment.sizeBytes;
  }

  if (attachment.fullPath === null) {
    draft.fullPath = null;
  } else if (
    typeof attachment.fullPath === 'string' &&
    attachment.fullPath.length <= CHAT_ATTACHMENT_FULL_PATH_MAX_LENGTH
  ) {
    draft.fullPath = attachment.fullPath;
  }

  if (attachment.storageWsId === null) {
    draft.storageWsId = null;
  } else if (
    typeof attachment.storageWsId === 'string' &&
    UUID_PATTERN.test(attachment.storageWsId)
  ) {
    draft.storageWsId = attachment.storageWsId;
  }

  if (
    attachment.metadata !== undefined &&
    attachment.metadata !== null &&
    typeof attachment.metadata === 'object'
  ) {
    draft.metadata = attachment.metadata;
  }

  return draft;
}

/** Generates a v4 UUID for `clientRequestId` matching `z.string().uuid()`. */
export function createChatClientRequestId(): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = globalThis.crypto as
    | { getRandomValues?: (arr: Uint8Array) => Uint8Array }
    | undefined;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(
    ''
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** True when a message is marked deleted via either `deleted` or `deletedAt`. */
export function isChatMessageDeleted(
  message: Pick<ChatRichMessage, 'deleted' | 'deletedAt'> | null | undefined
): boolean {
  if (!message) return false;
  return Boolean(message.deleted || message.deletedAt != null);
}

/** Matches Flutter `chatSenderName`: assistant falls back to `'Mira'`, user to localized Unknown. */
export function resolveChatMessageSenderName(
  message: Pick<ChatRichMessage, 'kind' | 'senderName'> | null | undefined,
  unknownLabel: string
): string {
  const trimmed = message?.senderName?.trim() ?? '';
  if (message?.kind === 'assistant') {
    return trimmed.length > 0 ? trimmed : 'Mira';
  }
  return trimmed.length > 0 ? trimmed : unknownLabel;
}

/**
 * Validates a URL with the shared parser and allows only checked `https` addresses.
 */
export function resolveSafeHttpsUrl(
  raw: string | null | undefined
): string | null {
  const parsed = parseHttpUrl(raw);
  if (!parsed || parsed.scheme !== 'https') {
    return null;
  }
  return parsed.href;
}

/**
 * Formats attachment byte size using the same base-1024 rules as Flutter:
 * B, KB, MB, GB with 0 decimals when >= 10 or in bytes, else 1 decimal.
 */
export function formatChatFileSize(
  bytes: number | null | undefined
): string | null {
  if (
    bytes === null ||
    bytes === undefined ||
    !Number.isFinite(bytes) ||
    bytes <= 0
  ) {
    return null;
  }
  const units = ['B', 'KB', 'MB', 'GB'] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 10 || unit === 0 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function getAttachmentKind(
  contentType: string | null | undefined
): ChatAttachmentKind {
  const normalized = (contentType ?? '').trim().toLowerCase();
  if (normalized.startsWith('image/')) return 'image';
  if (normalized.startsWith('video/')) return 'video';
  if (normalized.startsWith('audio/')) return 'audio';
  return 'file';
}

export function isMediaAttachment(
  attachment: Pick<ChatAttachmentItemData, 'contentType'>
): boolean {
  const kind = getAttachmentKind(attachment.contentType);
  return kind === 'image' || kind === 'video';
}

/**
 * Queued, sending, failed, and streaming messages are not synced on the server,
 * so they do not accept reactions, replies, deletion, or safety actions.
 */
export function isMessageSynced(
  message: Pick<ChatRichMessage, 'deliveryStatus' | 'streaming'>
): boolean {
  return message.deliveryStatus === 'sent' && !message.streaming;
}

/**
 * Matches Flutter `chatMessageAllowsSafetyActions`:
 * a synced, non-deleted user message written by another person.
 */
export function chatMessageAllowsSafetyActions(
  message: ChatRichMessage,
  currentUserId: string | null | undefined
): boolean {
  const kind = message.kind ?? 'user';
  const senderId = message.senderId?.trim() ?? '';
  if (!currentUserId || currentUserId.trim().length === 0) return false;
  if (kind !== 'user') return false;
  if (isChatMessageDeleted(message)) return false;
  if (!isMessageSynced(message)) return false;
  if (message.mine) return false;
  if (senderId.length === 0 || senderId === currentUserId) return false;
  return true;
}

export function canDeleteChatMessage(
  message: ChatRichMessage,
  permissions: Pick<ChatMessagePermissions, 'canDeleteOwn' | 'canDeleteOthers'>
): boolean {
  if (isChatMessageDeleted(message) || !isMessageSynced(message)) return false;
  return message.mine ? permissions.canDeleteOwn : permissions.canDeleteOthers;
}

/**
 * Ensures a reply target belongs to the active conversation, is synced, and is not deleted.
 */
export function isReplyValidForConversation(
  replyTarget: ChatRichMessage | null | undefined,
  conversationId: string
): replyTarget is ChatRichMessage {
  if (!replyTarget) return false;
  if (replyTarget.conversationId !== conversationId) return false;
  if (isChatMessageDeleted(replyTarget)) return false;
  if (!isMessageSynced(replyTarget)) return false;
  return true;
}

/**
 * Applies a single user's desired reaction state for one emoji, matching Flutter `reactionsWith`.
 */
export function applyReactionChange(
  reactions: readonly ChatReactionSummary[],
  emoji: string,
  userId: string,
  present: boolean
): ChatReactionSummary[] {
  const next: ChatReactionSummary[] = [];
  let found = false;

  for (const reaction of reactions) {
    if (reaction.emoji !== emoji) {
      next.push(reaction);
      continue;
    }
    found = true;
    const has = reaction.userIds.includes(userId);
    if (has === present) {
      next.push(reaction);
      continue;
    }
    const userIds = present
      ? [...reaction.userIds, userId]
      : reaction.userIds.filter((id) => id !== userId);
    const count = reaction.count + (present ? 1 : -1);
    if (count > 0) {
      next.push({ emoji, count, userIds });
    }
  }

  if (!found && present) {
    next.push({ emoji, count: 1, userIds: [userId] });
  }

  return next;
}

const LEGACY_BODY_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  nbsp: '\u00A0',
  copy: '\u00A9',
  reg: '\u00AE',
};

const SEMICOLON_ENTITIES: Readonly<Record<string, string>> = {
  ...LEGACY_BODY_ENTITIES,
  apos: "'",
  ndash: '\u2013',
  mdash: '\u2014',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201C',
  rdquo: '\u201D',
  hellip: '\u2026',
  bull: '\u2022',
  trade: '\u2122',
};

const ENTITY_PATTERN =
  /&(?:#([0-9]+);?|#[xX]([0-9a-fA-F]+);?|([A-Za-z][A-Za-z0-9]*)(;?))/g;

function decodeExternalEntities(content: string): string {
  let decoded = content;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = decoded.replace(
      ENTITY_PATTERN,
      (
        match,
        dec: string | undefined,
        hex: string | undefined,
        name: string | undefined,
        semi: string | undefined
      ) => {
        if (dec !== undefined) {
          const cp = Number.parseInt(dec, 10);
          if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
            return '\uFFFD';
          }
          return String.fromCodePoint(cp);
        }
        if (hex !== undefined) {
          const cp = Number.parseInt(hex, 16);
          if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
            return '\uFFFD';
          }
          return String.fromCodePoint(cp);
        }
        if (name !== undefined) {
          const lower = name.toLowerCase();
          if (semi === ';') {
            return SEMICOLON_ENTITIES[lower] ?? match;
          }
          for (const key of Object.keys(LEGACY_BODY_ENTITIES)) {
            if (lower.startsWith(key)) {
              return (LEGACY_BODY_ENTITIES[key] ?? '') + name.slice(key.length);
            }
          }
        }
        return match;
      }
    );
    if (next === decoded) break;
    decoded = next;
  }
  return decoded;
}

export function getMessagePreviewText(
  message: ChatRichMessage,
  deletedLabel: string,
  formatAttachmentCount: (count: number) => string
): string {
  if (isChatMessageDeleted(message)) return deletedLabel;
  const display = message.externalChat
    ? decodeExternalEntities(message.content)
    : message.content;
  const cleaned = display
    .replace(/[*_`>#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length > 0) return cleaned;
  const attachments = message.attachments ?? [];
  if (attachments.length === 1) {
    return attachments[0]?.filename ?? '';
  }
  if (attachments.length > 1) {
    return formatAttachmentCount(attachments.length);
  }
  return '';
}
