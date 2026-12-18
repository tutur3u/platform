import {
  assistantMessageContentPreview,
  restoreAssistantMessageContent,
} from '@tuturuuu/ai/chat/assistant-message-content';
import {
  type RegisterRequestWork,
  runDetachedRequestWork,
} from '@tuturuuu/ai/chat/google/stream-lifetime';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { type NextRequest, NextResponse } from 'next/server';
import type { SessionAuthContext } from '@/lib/api-auth';
import {
  isChatAiSettingsSchemaCacheError,
  mapNativeChatAiSettingsRow,
  NATIVE_CHAT_AI_SETTINGS_FULL_SELECT,
  NATIVE_CHAT_AI_SETTINGS_LEGACY_SELECT,
  type NativeChatAiSettings,
  serializeChatAiSettingsDbError,
} from '@/lib/chat/ai-settings';
import { normalizeChatMessageTimestamp } from '@/lib/chat/chat-timestamp';
import {
  type ChatConversation,
  type ChatMessage,
  type ChatRouteContext,
  callPrivateChatRpc,
} from '@/lib/chat/private-rpc';
import { getChatRealtimeAudience } from '@/lib/chat/realtime';
import {
  buildNativeAiObservabilityContext,
  callAiChatRoute,
  cleanupNativeAiResources,
  consumeAiResponseTextDeltas,
  copyChatAttachmentsToAiResources,
  copyRecentChatAttachmentsToAiResources,
  maybeAutoRenameNativeAiConversation,
  NATIVE_AI_ASSISTANT_ERROR_MESSAGE,
  normalizeNativeAiModel,
  publishChatRealtimeMessages,
  readRecord,
  readString,
  splitAiAssistantContent,
  toNativeAiUiMessages,
} from './ai-message-shared';

import {
  AiDenialError,
  AiStreamError,
  extractSafeAiDenial,
} from './ai-stream-error';

type AiAssistantMessageRow = {
  completion_tokens: number | null;
  content: string | null;
  id: string;
  metadata: unknown;
  model: string | null;
  prompt_tokens: number | null;
};

export type NativeAiMessagePersistence = {
  messages: ChatMessage[];
  replayed: boolean;
};

export function streamNativeAiConversationResponse({
  auth,
  context,
  conversation,
  miraMode,
  request,
  timezone,
  clientCapabilities,
  userMessage,
  initialSettings,
  publishInitialMessages,
}: {
  auth: SessionAuthContext;
  context: ChatRouteContext;
  conversation: ChatConversation;
  miraMode: boolean;
  request: NextRequest;
  timezone?: string;
  clientCapabilities?: string[];
  userMessage: ChatMessage;
  initialSettings?: NativeChatAiSettings;
  publishInitialMessages?: () => Promise<void>;
}) {
  const encoder = new TextEncoder();

  let connected = true;
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;
    },
    cancel() {
      connected = false;
    },
  });
  const write = (event: unknown) => {
    if (connected) {
      controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
    }
  };

  // The reply is generated, billed and saved after this Response is returned,
  // and it must finish when the client disconnects. Register it with the
  // request lifetime now: once the handler returns, the request scope is gone.
  void runDetachedRequestWork(async (registerRequestWork) => {
    write({ message: userMessage, type: 'message' });
    try {
      const [generation, publication] = await Promise.allSettled([
        sendNativeAiConversationMessages({
          auth,
          context,
          conversation,
          miraMode,
          onDelta: (delta) => write({ delta, type: 'assistant_delta' }),
          onPart: (part) => write({ part, type: 'assistant_part' }),
          registerRequestWork,
          request,
          timezone,
          clientCapabilities,
          userMessage,
          initialSettings,
        }),
        publishInitialMessages?.(),
      ]);

      if (publication.status === 'rejected') {
        console.warn('Initial chat publication failed', {
          conversationId: conversation.id,
        });
      }
      if (generation.status === 'rejected') throw generation.reason;
      const persistence = generation.value;

      try {
        await publishChatRealtimeMessages({
          actorUserId: auth.user.id,
          audience: getChatRealtimeAudience(conversation),
          messages: persistence.messages,
          wsId: context.normalizedWsId,
        });
      } catch (error) {
        // Realtime delivery is supplementary. The reply is already saved;
        // failing the stream here makes the client offer an unnecessary retry.
        console.warn('Saved AI reply but realtime publish failed', {
          conversationId: conversation.id,
          error,
        });
      }
      write({ messages: persistence.messages, type: 'messages' });
      write({ type: 'done' });
    } catch (error) {
      console.error(
        'Failed to stream native Chat AI response',
        error instanceof AiDenialError
          ? {
              code: error.code,
              conversationId: conversation.id,
              status: error.status,
              userMessageId: userMessage.id,
            }
          : {
              conversationId: conversation.id,
              errorName: error instanceof Error ? error.name : 'UnknownError',
              userMessageId: userMessage.id,
            }
      );
      write({
        ...(error instanceof AiDenialError
          ? { code: error.code, status: error.status }
          : {}),
        message: NATIVE_AI_ASSISTANT_ERROR_MESSAGE,
        type: 'error',
      });
      write({ type: 'done' });
    } finally {
      if (connected) controller.close();
    }
  }).catch((error) => {
    console.error('Native Chat AI stream could not be closed', {
      conversationId: conversation.id,
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
  });

  return new NextResponse(stream, {
    status: 201,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/x-ndjson; charset=utf-8',
    },
  });
}

export async function sendNativeAiConversationMessages({
  auth,
  context,
  conversation,
  miraMode,
  onDelta,
  onPart,
  registerRequestWork,
  request,
  timezone,
  clientCapabilities,
  userMessage,
  initialSettings,
}: {
  auth: SessionAuthContext;
  context: ChatRouteContext;
  conversation: ChatConversation;
  miraMode: boolean;
  onDelta?: (delta: string) => void;
  onPart?: (part: Record<string, unknown>) => void;
  /** Keeps the chat route's settlement alive past a detached response. */
  registerRequestWork?: RegisterRequestWork;
  request: NextRequest;
  timezone?: string;
  clientCapabilities?: string[];
  userMessage: ChatMessage;
  initialSettings?: NativeChatAiSettings;
}): Promise<NativeAiMessagePersistence> {
  const [settings, privateMessages] = await Promise.all([
    initialSettings ?? getNativeAiSettings(conversation.id),
    callPrivateChatRpc<ChatMessage[]>('chat_list_messages', {
      p_actor_user_id: auth.user.id,
      p_before: null,
      p_conversation_id: conversation.id,
      p_limit: 100,
      p_ws_id: context.normalizedWsId,
    }),
  ]);
  const replayedMessages = (privateMessages ?? []).filter((message) => {
    const metadata = readRecord(message.metadata);
    return (
      message.kind === 'assistant' && metadata?.requestId === userMessage.id
    );
  });
  if (replayedMessages.length > 0) {
    return {
      messages: replayedMessages.map(normalizeChatMessageTimestamp),
      replayed: true,
    };
  }

  const shadowChatId = userMessage.id;
  const shadowChatResult = await ensureNativeAiShadowChat({
    auth,
    conversation,
    shadowChatId,
    model: normalizeNativeAiModel(settings.model_id),
  });

  if (!shadowChatResult.ok) {
    throw new Error('Failed to prepare AI chat');
  }

  let assistantResponse = await getLatestAiAssistantMessage({
    actorUserId: auth.user.id,
    chatId: shadowChatId,
    requestId: userMessage.id,
  });

  if (!assistantResponse) {
    await copyChatAttachmentsToAiResources({
      auth,
      resourceChatId: shadowChatId,
      targetWsId: context.normalizedWsId,
      userMessage,
    });
    await copyRecentChatAttachmentsToAiResources({
      auth,
      resourceChatId: shadowChatId,
      targetWsId: context.normalizedWsId,
      previousMessages: (privateMessages ?? []).filter(
        (message) => message.id !== userMessage.id
      ),
    });

    await maybeAutoRenameNativeAiConversation({
      auth,
      context,
      conversation,
      firstMessageContent: userMessage.content,
      messages: privateMessages ?? [],
    });

    const aiMessages = toNativeAiUiMessages(
      privateMessages ?? [],
      settings.system_prompt
    );

    const aiResponse = await callAiChatRoute({
      chatId: shadowChatId,
      creditSource: settings.credit_source,
      creditWsId:
        settings.credit_source === 'personal'
          ? (settings.credit_ws_id ?? undefined)
          : (settings.credit_ws_id ?? context.normalizedWsId),
      messages: aiMessages,
      miraMode,
      model: normalizeNativeAiModel(settings.model_id),
      observabilityContext: buildNativeAiObservabilityContext(
        privateMessages ?? []
      ),
      persistenceRequestId: userMessage.id,
      registerRequestWork,
      request,
      supabase: auth.supabase,
      thinkingMode: settings.thinking_mode,
      timezone,
      clientCapabilities,
      user: auth.user,
      wsId: context.normalizedWsId,
    });

    if (!aiResponse.ok) {
      const errorText = await aiResponse.text().catch(() => '');
      const denial = extractSafeAiDenial(aiResponse.status, errorText);
      console.error('Native Chat AI response failed', {
        conversationId: conversation.id,
        status: aiResponse.status,
        ...(denial ? { code: denial.code } : {}),
      });
      if (denial) {
        throw denial;
      }
      throw new Error('Failed to send AI chat message');
    }

    // A provider error may follow a durably saved partial reply. Reconcile
    // that receipt before deciding whether this turn failed.
    try {
      await consumeAiResponseTextDeltas(aiResponse, onDelta, onPart);
    } catch (error) {
      if (!(error instanceof AiStreamError)) throw error;
    }

    // The AI stream can close just before its onFinish persistence callback
    // becomes visible to this request. A short bounded retry avoids reporting
    // a failed reply after its text and tool results have already streamed.
    for (const delayMs of [0, 150, 350, 700]) {
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
      assistantResponse = await getLatestAiAssistantMessage({
        actorUserId: auth.user.id,
        chatId: shadowChatId,
        requestId: userMessage.id,
      });
      if (assistantResponse) break;
    }
  }

  const assistantContent = getPersistableAssistantContent(assistantResponse);
  if (!assistantResponse || !assistantContent) {
    console.error('Native Chat AI response was not saved', {
      conversationId: conversation.id,
    });
    throw new Error('AI response was not saved');
  }

  const assistantParts = splitAiAssistantContent(assistantContent);
  const persistence = await callPrivateChatRpc<NativeAiMessagePersistence>(
    'chat_persist_ai_message_batch_idempotent',
    {
      p_actor_user_id: auth.user.id,
      p_conversation_id: conversation.id,
      p_messages: assistantParts.map((content, index) => ({
        content: assistantMessageContentPreview(content),
        metadata: buildNativeAssistantMessageMetadata({
          aiMessage: assistantResponse,
          content,
          splitIndex: index,
          splitTotal: assistantParts.length,
        }),
      })),
      p_request_id: userMessage.id,
      p_ws_id: context.normalizedWsId,
    }
  );

  if (!persistence?.messages.length) {
    throw new Error('Chat conversation not found');
  }

  try {
    await cleanupNativeAiShadowChat({
      actorUserId: auth.user.id,
      shadowChatId,
      wsId: context.normalizedWsId,
    });
  } catch {
    // The authoritative batch is already saved. Cleanup cannot revoke its
    // receipt or make the client retry an accepted assistant reply.
    console.warn('Saved native Chat AI reply but shadow cleanup failed');
  }

  return {
    ...persistence,
    messages: persistence.messages.map(normalizeChatMessageTimestamp),
  };
}

function getPersistableAssistantContent(
  response: AiAssistantMessageRow | null
) {
  const content = restoreAssistantMessageContent(
    response?.content ?? null,
    response?.metadata
  ).trim();
  if (content) return content;
  const metadata = readRecord(response?.metadata);
  const ai = readRecord(metadata?.ai);
  if (Array.isArray(ai?.parts) && ai.parts.length > 0) {
    return 'Assistant completed the requested action.';
  }
  return null;
}

async function getNativeAiSettings(conversationId: string) {
  const sbAdmin = await createAdminClient({ noCookie: true });
  const fullResult = (await sbAdmin
    .schema('private')
    .from('chat_conversation_ai_settings')
    .select(NATIVE_CHAT_AI_SETTINGS_FULL_SELECT)
    .eq('conversation_id', conversationId)
    .maybeSingle()) as {
    data: Partial<NativeChatAiSettings> | null;
    error: { message?: string } | null;
  };
  let data = fullResult.data;
  let error = fullResult.error;

  if (error && isChatAiSettingsSchemaCacheError(error)) {
    console.warn('Native Chat AI settings schema cache stale on read', {
      conversationId,
      error: serializeChatAiSettingsDbError(error),
    });

    const legacyResult = (await sbAdmin
      .schema('private')
      .from('chat_conversation_ai_settings')
      .select(NATIVE_CHAT_AI_SETTINGS_LEGACY_SELECT)
      .eq('conversation_id', conversationId)
      .maybeSingle()) as {
      data: Partial<NativeChatAiSettings> | null;
      error: { message?: string } | null;
    };
    data = legacyResult.data;
    error = legacyResult.error;
  }

  if (error) {
    console.error('Failed to load native Chat AI settings', {
      conversationId,
      error: serializeChatAiSettingsDbError(error),
    });
    throw new Error('Failed to load native Chat AI settings');
  }

  return mapNativeChatAiSettingsRow(data);
}

async function ensureNativeAiShadowChat({
  auth,
  conversation,
  shadowChatId,
  model,
}: {
  auth: SessionAuthContext;
  conversation: ChatConversation;
  shadowChatId: string;
  model: string;
}) {
  const sbAdmin = await createAdminClient({ noCookie: true });
  const marker = `native-chat-shadow:${conversation.id}`;
  const { error } = await sbAdmin.from('ai_chats').upsert(
    {
      id: shadowChatId,
      creator_id: auth.user.id,
      is_public: false,
      model,
      summary: marker,
      title: conversation.title ?? 'Mira',
    },
    { onConflict: 'id', ignoreDuplicates: true }
  );

  if (error) {
    console.error('Failed to prepare native Chat AI shadow chat', error);
    return { ok: false };
  }

  const { data, error: ownershipError } = await sbAdmin
    .from('ai_chats')
    .select('id')
    .eq('id', shadowChatId)
    .eq('creator_id', auth.user.id)
    .eq('summary', marker)
    .maybeSingle();
  return { ok: !ownershipError && Boolean(data) };
}

// The shadow chat id is server-derived from the actor's own persisted user
// message and the row is written by the server-side AI route, so the receipt
// is read with the service client. Session clients may not hold table SELECT
// on `ai_chat_messages` (public-schema privatization), which previously made a
// saved, billed reply look unsaved and surfaced as a failed send on mobile.
async function getLatestAiAssistantMessage({
  actorUserId,
  chatId,
  requestId,
}: {
  actorUserId: string;
  chatId: string;
  requestId: string;
}) {
  const sbAdmin = await createAdminClient({ noCookie: true });
  const { data, error } = await sbAdmin
    .from('ai_chat_messages')
    .select(
      'id, content, metadata, model, prompt_tokens, completion_tokens, ai_chats!chat_id!inner(creator_id)'
    )
    .eq('chat_id', chatId)
    .eq('role', 'ASSISTANT')
    .eq('ai_chats.creator_id', actorUserId)
    .eq('metadata->>requestId', requestId)
    .order('created_at', { ascending: false })
    .limit(1);

  if (error) {
    console.error('Failed to load native Chat AI assistant response', error);
    return null;
  }

  return data?.[0] ?? null;
}

async function cleanupNativeAiShadowChat({
  actorUserId,
  shadowChatId,
  wsId,
}: {
  actorUserId: string;
  shadowChatId: string;
  wsId: string;
}) {
  await cleanupNativeAiResources({ chatId: shadowChatId, wsId });
  const sbAdmin = await createAdminClient({ noCookie: true });
  const { error } = await sbAdmin
    .from('ai_chats')
    .delete()
    .eq('id', shadowChatId)
    .eq('creator_id', actorUserId);
  if (error) {
    console.warn('Failed to clean up native Chat AI shadow chat', {
      error,
      shadowChatId,
    });
  }
}

function buildNativeAssistantMessageMetadata({
  aiMessage,
  content,
  splitIndex,
  splitTotal,
}: {
  aiMessage: AiAssistantMessageRow;
  content: string;
  splitIndex: number;
  splitTotal: number;
}) {
  const rootMetadata = readRecord(aiMessage.metadata) ?? {};
  const aiMetadata = readRecord(rootMetadata.ai) ?? {};
  const originalParts = Array.isArray(aiMetadata.parts)
    ? (aiMetadata.parts as Record<string, unknown>[])
    : [];
  const nonTextParts = originalParts.filter(
    (part) => readString(part.type) !== 'text'
  );
  const parts =
    splitTotal === 1 && originalParts.length > 0
      ? originalParts
      : [
          { type: 'text', text: content },
          ...(splitIndex === 0 ? nonTextParts : []),
        ];

  return {
    requestId:
      typeof rootMetadata.requestId === 'string'
        ? rootMetadata.requestId
        : null,
    source: 'native-ai-chat',
    ai: {
      ...aiMetadata,
      contentTruncated: assistantMessageContentPreview(content) !== content,
      aiChatMessageId: aiMessage.id,
      parts,
      split: {
        index: splitIndex,
        total: splitTotal,
      },
      usage: {
        ...(readRecord(aiMetadata.usage) ?? {}),
        inputTokens: aiMessage.prompt_tokens ?? 0,
        outputTokens: aiMessage.completion_tokens ?? 0,
      },
    },
  };
}
