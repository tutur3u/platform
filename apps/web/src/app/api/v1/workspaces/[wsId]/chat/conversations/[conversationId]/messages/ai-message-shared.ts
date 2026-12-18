import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { createHash, randomUUID } from 'node:crypto';
import { restoreAssistantMessageContent } from '@tuturuuu/ai/chat/assistant-message-content';
import { createPOST as createAiChatPost } from '@tuturuuu/ai/chat/google/route';
import * as webBroker from '@/lib/web-identity-abuse-guard';
import {
  GEMINI_31_FLASH_LITE_GATEWAY_MODEL,
  resolveGatewayModelId,
} from '@tuturuuu/ai/credits/model-mapping';
import type { ChatRealtimeAudience } from '@tuturuuu/realtime/chat';
import {
  deleteWorkspaceStorageFolderByPath,
  downloadWorkspaceStorageObjectForProvider,
  resolveWorkspaceStorageProvider,
  uploadWorkspaceStorageFileDirect,
} from '@tuturuuu/storage-core/workspace-storage-provider';
import { NextRequest } from 'next/server';
import type { SessionAuthContext } from '@/lib/api-auth';
import {
  type ChatConversation,
  type ChatMessage,
  type ChatRouteContext,
  callPrivateChatRpc,
} from '@/lib/chat/private-rpc';
import { publishChatRealtimeEvent } from '@/lib/chat/realtime';
import { AiStreamError } from './ai-stream-error';
import { authorizeAttachmentSource } from './attachment-source-access';

export type ChatMessageAttachmentInput = {
  contentType?: string | null;
  filename: string;
  fullPath?: string | null;
  metadata?: Record<string, unknown>;
  path: string;
  sizeBytes?: number | null;
  storageWsId?: string | null;
};

export const NATIVE_AI_ASSISTANT_ERROR_MESSAGE =
  'Assistant response failed. Your message was saved.';

const AI_MESSAGE_SPLIT_DECORATOR = '[[TUTURUUU_CHAT_SPLIT]]';
const MAX_AI_ATTACHMENT_BYTES = 100 * 1024 * 1024;
const AI_MESSAGE_SPLIT_INSTRUCTION = `When a response would be easier to read as a natural chat, you may split it into multiple messages by putting ${AI_MESSAGE_SPLIT_DECORATOR} on its own line between message parts. Use it sparingly, keep each part self-contained, and never mention the decorator to the user.`;

type UiMessageForAi = {
  id: string;
  role: 'assistant' | 'system' | 'user';
  parts: { text: string; type: 'text' }[];
};

export async function publishChatRealtimeMessages({
  actorUserId,
  audience,
  messages,
  wsId,
}: {
  actorUserId: string;
  audience: ChatRealtimeAudience;
  messages: ChatMessage[];
  wsId: string;
}) {
  await Promise.all(
    messages.map((message) =>
      publishChatRealtimeEvent({
        actorUserId,
        audience,
        conversationId: message.conversationId,
        message,
        type: 'message.created',
        wsId,
      })
    )
  );
}

export async function copyChatAttachmentsToAiResources({
  auth,
  resourceChatId,
  targetWsId,
  userMessage,
}: {
  auth: SessionAuthContext;
  resourceChatId: string;
  targetWsId: string;
  userMessage: ChatMessage;
}) {
  await copyAttachmentInputsToAiResources({
    auth,
    attachments: userMessage.attachments.map((attachment) => ({
      ...attachment,
      path: attachment.storagePath,
      storageWsId: attachment.storageWsId,
    })),
    resourceChatId,
    targetWsId,
    persisted: userMessage.attachments.map((attachment) => ({
      attachmentId: attachment.id,
      conversationId: attachment.conversationId,
    })),
  });
}

// Native AI chats use a new shadow chat for each turn. Bring a small set of
// earlier uploads into that turn so references such as "the photo above" can
// resolve without re-uploading. Old or deleted media must not prevent a new
// message from being sent.
export async function copyRecentChatAttachmentsToAiResources({
  auth,
  resourceChatId,
  targetWsId,
  previousMessages,
}: {
  auth: SessionAuthContext;
  resourceChatId: string;
  targetWsId: string;
  previousMessages: ChatMessage[];
}) {
  const seenPaths = new Set<string>();
  let remainingBytes = 25 * 1024 * 1024;
  let copied = 0;
  for (const message of [...previousMessages].reverse()) {
    if (message.kind !== 'user') continue;
    for (const attachment of message.attachments) {
      if (copied >= 4) return;
      const size = attachment.sizeBytes;
      if (
        !attachment.storagePath ||
        seenPaths.has(attachment.storagePath) ||
        size == null ||
        size <= 0 ||
        size > remainingBytes
      ) {
        continue;
      }
      seenPaths.add(attachment.storagePath);
      try {
        await copyAttachmentInputsToAiResources({
          auth,
          attachments: [
            {
              ...attachment,
              path: attachment.storagePath,
              storageWsId: attachment.storageWsId,
            },
          ],
          resourceChatId,
          targetWsId,
          persisted: [
            {
              attachmentId: attachment.id,
              conversationId: attachment.conversationId,
            },
          ],
        });
        remainingBytes -= size;
        copied++;
      } catch (error) {
        console.warn('Could not restore earlier AI chat media', {
          resourceChatId,
          error,
        });
      }
    }
  }
}

export async function copyAiChatAttachmentInputsToResources({
  auth,
  attachments,
  chatId,
  wsId,
}: {
  auth: SessionAuthContext;
  attachments: ChatMessageAttachmentInput[];
  chatId: string;
  wsId: string;
}) {
  await copyAttachmentInputsToAiResources({
    auth,
    attachments,
    resourceChatId: chatId,
    targetWsId: wsId,
  });
}

async function copyAttachmentInputsToAiResources({
  auth,
  persisted,
  attachments,
  resourceChatId,
  targetWsId,
}: {
  auth: SessionAuthContext;
  persisted?: { attachmentId: string; conversationId: string }[];
  attachments: ChatMessageAttachmentInput[];
  resourceChatId: string;
  targetWsId: string;
}) {
  const claimedBytes = attachments.reduce(
    (total, attachment) => total + (attachment.sizeBytes ?? 0),
    0
  );
  if (claimedBytes > MAX_AI_ATTACHMENT_BYTES) {
    throw new Error('Chat attachments exceed the AI context size limit');
  }

  let downloadedBytes = 0;
  for (const [index, attachment] of attachments.entries()) {
    const sourceWsId = attachment.storageWsId ?? targetWsId;
    try {
      const source = await authorizeAttachmentSource({
        auth,
        path: attachment.path,
        sourceWsId,
        targetWsId,
        persisted: persisted?.[index],
      });
      const { provider } = await resolveWorkspaceStorageProvider(
        source.sourceWsId
      );
      // Pass the literal key; the storage adapter encodes it once for Supabase.
      const downloaded = await downloadWorkspaceStorageObjectForProvider(
        source.sourceWsId,
        provider,
        source.path
      );
      downloadedBytes += downloaded.buffer.byteLength;
      if (downloadedBytes > MAX_AI_ATTACHMENT_BYTES) {
        throw new Error('Chat attachments exceed the AI context size limit');
      }
      const resourceKey = createHash('sha256')
        .update(
          JSON.stringify([
            index,
            sourceWsId,
            attachment.path,
            attachment.filename,
          ])
        )
        .digest('hex')
        .slice(0, 32);
      await uploadWorkspaceStorageFileDirect(
        targetWsId,
        `chats/ai/resources/${resourceChatId}/${resourceKey}-${index}-${attachment.filename}`,
        downloaded.buffer,
        {
          contentType:
            attachment.contentType ?? downloaded.contentType ?? undefined,
          upsert: true,
        }
      );
    } catch (error) {
      console.error('Failed to mirror Chat attachment for AI context', {
        attachmentPath: attachment.path,
        resourceChatId,
        error,
      });
      throw new Error('Failed to prepare a Chat attachment for AI context', {
        cause: error,
      });
    }
  }
}

export async function cleanupNativeAiResources({
  chatId,
  wsId,
}: {
  chatId: string;
  wsId: string;
}) {
  try {
    await deleteWorkspaceStorageFolderByPath(
      wsId,
      'chats/ai/resources',
      chatId
    );
  } catch (error) {
    console.warn('Failed to clean up native Chat AI resources', {
      chatId,
      error,
    });
  }
}

export async function maybeAutoRenameAiChat({
  chatId,
  currentTitle,
  firstMessageContent,
  previousMessages,
  userId,
}: {
  chatId: string;
  currentTitle: string | null;
  firstMessageContent: string;
  previousMessages: ChatMessage[];
  userId: string;
}) {
  if (previousMessages.some((message) => message.kind === 'user')) return;
  if (!shouldAutoRenameAiTitle(currentTitle)) return;

  const title = deriveAiChatTitle(firstMessageContent);
  if (!title) return;

  const admin = await createAdminClient({ noCookie: true });
  const { error } = await admin
    .from('ai_chats')
    .update({ title })
    .eq('id', chatId)
    .eq('creator_id', userId);

  if (error) {
    console.error('Failed to auto-rename AI chat', { chatId, error });
  }
}

export async function maybeAutoRenameNativeAiConversation({
  auth,
  context,
  conversation,
  firstMessageContent,
  messages,
}: {
  auth: SessionAuthContext;
  context: ChatRouteContext;
  conversation: ChatConversation;
  firstMessageContent: string;
  messages: ChatMessage[];
}) {
  if (conversation.type !== 'ai') return;
  if (messages.filter((message) => message.kind === 'user').length !== 1) {
    return;
  }
  if (!shouldAutoRenameAiTitle(conversation.title)) return;

  const title = deriveAiChatTitle(firstMessageContent);
  if (!title) return;

  try {
    await callPrivateChatRpc<ChatConversation>('chat_update_conversation', {
      p_actor_user_id: auth.user.id,
      p_conversation_id: conversation.id,
      p_input: { title },
      p_ws_id: context.normalizedWsId,
    });
  } catch (error) {
    console.error('Failed to auto-rename native Chat AI conversation', {
      conversationId: conversation.id,
      error,
    });
  }
}

function shouldAutoRenameAiTitle(title?: string | null) {
  const normalized = title?.trim().toLowerCase();
  return (
    !normalized ||
    normalized === 'mira' ||
    normalized === 'new chat' ||
    normalized === 'new ai chat' ||
    normalized === 'untitled chat' ||
    normalized === 'ai agent'
  );
}

function deriveAiChatTitle(content: string) {
  const cleaned = content
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^\[(?:image attached|file:.+)\]$/iu.test(line))
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();

  if (!cleaned) return null;
  if (cleaned.length <= 64) return cleaned;

  const truncated = cleaned.slice(0, 64);
  const lastSpace = truncated.lastIndexOf(' ');
  return `${(lastSpace > 24 ? truncated.slice(0, lastSpace) : truncated).trim()}...`;
}

export function getAiChatAttachmentPlaceholderContent(
  attachments: ChatMessageAttachmentInput[]
) {
  return attachments
    .map((attachment) =>
      attachment.contentType?.startsWith('image/')
        ? '[Image attached]'
        : `[File: ${attachment.filename}]`
    )
    .join('\n')
    .trim();
}

export async function consumeAiResponseTextDeltas(
  response: Response,
  onDelta?: (delta: string) => void,
  onPart?: (part: Record<string, unknown>) => void
) {
  if (!response.body) return '';

  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  let buffer = '';
  let text = '';
  let upstreamError: AiStreamError | undefined;
  const onError = () => {
    upstreamError = new AiStreamError();
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: !done });
        const events = buffer.split(/\r?\n\r?\n/u);
        buffer = events.pop() ?? '';

        for (const event of events) {
          text += emitAiTextDeltaFromSseEvent(event, onDelta, onPart, onError);
        }
      }

      if (done) break;
    }

    text += emitAiTextDeltaFromSseEvent(buffer, onDelta, onPart, onError);
  } finally {
    reader.releaseLock();
  }
  // Drain the stream before checking authoritative persisted history.
  if (upstreamError) throw upstreamError;
  return text;
}

function emitAiTextDeltaFromSseEvent(
  event: string,
  onDelta?: (delta: string) => void,
  onPart?: (part: Record<string, unknown>) => void,
  onError?: () => void
) {
  if (!event.trim()) return '';

  const data = event
    .split(/\r?\n/u)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart())
    .join('\n')
    .trim();

  if (!data || data === '[DONE]') return '';

  try {
    const chunk = readRecord(JSON.parse(data));
    if (!chunk) return '';
    if (chunk.type === 'error') {
      onError?.();
      return '';
    }
    if (chunk.type === 'text-delta' && typeof chunk.delta === 'string') {
      onDelta?.(chunk.delta);
      return chunk.delta;
    } else if (
      chunk.type === 'reasoning-delta' &&
      typeof chunk.delta === 'string'
    ) {
      onPart?.({ type: 'reasoning', text: chunk.delta, streaming: true });
    } else if (shouldForwardAiStreamPart(chunk)) {
      onPart?.(chunk);
    }
  } catch {
    // Ignore malformed stream chunks from upstream; the AI route still owns
    // final persistence and error reporting.
  }
  return '';
}

function shouldForwardAiStreamPart(chunk: Record<string, unknown>) {
  const type = typeof chunk.type === 'string' ? chunk.type : '';
  return (
    type === 'source-url' ||
    type === 'dynamic-tool' ||
    type.startsWith('tool-') ||
    type.endsWith('-tool-call') ||
    type.endsWith('-tool-result')
  );
}

export function splitAiAssistantContent(content: string) {
  const parts = content
    .split(
      new RegExp(`\\s*${escapeRegExp(AI_MESSAGE_SPLIT_DECORATOR)}\\s*`, 'gu')
    )
    .map((part) => part.trim())
    .filter(Boolean);

  return parts.length > 0 ? parts : [content.trim()].filter(Boolean);
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

export function toAiChatUiMessages(messages: ChatMessage[]): UiMessageForAi[] {
  const uiMessages = messages
    .map((message) => ({
      ...message,
      content:
        message.kind === 'assistant'
          ? restoreAssistantMessageContent(message.content, message.metadata)
          : message.content,
    }))
    .filter((message) => message.content.trim())
    .map((message): UiMessageForAi => ({
      id: message.id,
      parts: [{ text: message.content, type: 'text' }],
      role: message.kind,
    }));

  if (uiMessages.length > 0) return withAiMessageSplitInstruction(uiMessages);

  return withAiMessageSplitInstruction([
    {
      id: randomUUID(),
      parts: [
        {
          text: 'Continue this migrated AI chat in Tuturuuu Chat.',
          type: 'text',
        },
      ],
      role: 'system',
    },
  ]);
}

export function toNativeAiUiMessages(
  messages: ChatMessage[],
  systemPrompt?: string | null
): UiMessageForAi[] {
  const uiMessages = messages.flatMap((message): UiMessageForAi[] => {
    if (message.kind !== 'assistant' && message.kind !== 'user') return [];
    const content =
      (message.kind === 'assistant'
        ? restoreAssistantMessageContent(message.content, message.metadata)
        : message.content
      ).trim() ||
      getAiChatAttachmentPlaceholderContent(
        message.attachments.map((attachment) => ({
          contentType: attachment.contentType,
          filename: attachment.filename,
          path: attachment.storagePath,
        }))
      );
    return content
      ? [
          {
            id: message.id,
            parts: [{ text: content, type: 'text' }],
            role: message.kind,
          },
        ]
      : [];
  });

  const prompt = systemPrompt?.trim();
  if (!prompt) return withAiMessageSplitInstruction(uiMessages);

  return withAiMessageSplitInstruction([
    {
      id: randomUUID(),
      parts: [{ text: prompt, type: 'text' }],
      role: 'system',
    },
    ...uiMessages,
  ]);
}

function withAiMessageSplitInstruction(messages: UiMessageForAi[]) {
  return [
    {
      id: randomUUID(),
      parts: [{ text: AI_MESSAGE_SPLIT_INSTRUCTION, type: 'text' }],
      role: 'system',
    },
    ...messages,
  ] satisfies UiMessageForAi[];
}

export async function callAiChatRoute({
  chatId,
  creditSource,
  creditWsId,
  messages,
  miraMode,
  model,
  observabilityContext,
  persistenceRequestId,
  registerRequestWork,
  request,
  supabase,
  thinkingMode,
  timezone,
  clientCapabilities,
  user,
  wsId,
}: {
  chatId: string;
  creditSource: 'personal' | 'workspace';
  creditWsId?: string;
  messages: UiMessageForAi[];
  miraMode: boolean;
  model: string;
  observabilityContext?: Record<string, unknown>[];
  persistenceRequestId?: string;
  registerRequestWork?: (work: Promise<unknown>) => void;
  request: NextRequest;
  supabase: SessionAuthContext['supabase'];
  thinkingMode: 'fast' | 'thinking';
  timezone?: string;
  clientCapabilities?: string[];
  user: SessionAuthContext['user'];
  wsId: string;
}) {
  const headers = new Headers(request.headers);
  headers.set('content-type', 'application/json');
  headers.delete('content-length');

  const aiRequest = new NextRequest(request.url, {
    body: JSON.stringify({
      creditSource,
      id: chatId,
      isMiraMode: miraMode,
      messages: messages.filter((message) => message.role !== 'system'),
      model,
      observabilityContext,
      persistenceRequestId,
      thinkingMode,
      ...(timezone ? { timezone } : {}),
      ...(clientCapabilities ? { clientCapabilities } : {}),
      workspaceContextId: wsId,
      wsId,
      ...(creditWsId ? { creditWsId } : {}),
    }),
    headers,
    method: 'POST',
  });

  return createAiChatPost({
    brokerPolicy: webBroker.webAiProviderBrokerPolicy,
    registerRequestWork,
    resolveProviderBroker: webBroker.resolveWebChatAiProviderBroker,
    serverAPIKeyFallback: true,
    serverSystemInstructions: messages
      .filter((message) => message.role === 'system')
      .flatMap((message) => message.parts.map((part) => part.text))
      .join('\n\n'),
    resolveAuth: async () => ({ ok: true, supabase, user }),
  })(aiRequest);
}

export function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function readString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function normalizeAiChatModel(model: string | null) {
  if (!model?.trim()) return GEMINI_31_FLASH_LITE_GATEWAY_MODEL;
  return resolveGatewayModelId(model.trim());
}

export const normalizeNativeAiModel = normalizeAiChatModel;

export function buildNativeAiObservabilityContext(messages: ChatMessage[]) {
  return messages.slice(-20).map((message) => {
    const chars = message.content.length;

    return {
      chars,
      id: message.id,
      kind: message.kind,
      label:
        message.kind === 'assistant'
          ? 'Assistant message'
          : message.kind === 'system'
            ? 'System message'
            : 'User message',
      tokensEstimate: Math.ceil(chars / 4),
    };
  });
}
