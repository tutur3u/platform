import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { randomUUID } from 'node:crypto';
import { type NextRequest, NextResponse } from 'next/server';
import type { SessionAuthContext } from '@/lib/api-auth';
import {
  getAiChatId,
  isUserPersonalChatWorkspace,
  listAiChatMessages,
} from '@/lib/chat/agent-discovery';
import type { ChatMessage, ChatRouteContext } from '@/lib/chat/private-rpc';
import { getChatRealtimeUserAudience } from '@/lib/chat/realtime';
import {
  buildNativeAiObservabilityContext,
  type ChatMessageAttachmentInput,
  callAiChatRoute,
  consumeAiResponseTextDeltas,
  copyAiChatAttachmentInputsToResources,
  getAiChatAttachmentPlaceholderContent,
  maybeAutoRenameAiChat,
  NATIVE_AI_ASSISTANT_ERROR_MESSAGE,
  normalizeAiChatModel,
  publishChatRealtimeMessages,
  readRecord,
  toAiChatUiMessages,
} from './ai-message-shared';
import { AiStreamError, extractSafeAiDenial } from './ai-stream-error';

export async function sendAiChatMessage({
  attachments,
  auth,
  clientRequestId,
  content,
  context,
  conversationId,
  miraMode,
  request,
  stream,
  timezone,
  clientCapabilities,
}: {
  attachments: ChatMessageAttachmentInput[];
  auth: SessionAuthContext;
  clientRequestId?: string;
  content: string;
  context: ChatRouteContext;
  conversationId: string;
  miraMode: boolean;
  request: NextRequest;
  stream: boolean;
  timezone?: string;
  clientCapabilities?: string[];
}) {
  const chatId = getAiChatId(conversationId);
  const trimmedContent = content.trim();
  const messageContent =
    trimmedContent || getAiChatAttachmentPlaceholderContent(attachments);
  const requestId = clientRequestId ?? randomUUID();

  if (!chatId) {
    return NextResponse.json({ message: 'Chat not found' }, { status: 404 });
  }

  if (
    !(await isUserPersonalChatWorkspace({
      supabase: auth.supabase,
      userId: auth.user.id,
      wsId: context.normalizedWsId,
    }))
  ) {
    return NextResponse.json({ message: 'Chat not found' }, { status: 404 });
  }

  if (!messageContent) {
    return NextResponse.json(
      { message: 'Message content is required' },
      { status: 400 }
    );
  }

  const { data: chat, error } = await (
    await createAdminClient({ noCookie: true })
  )
    .from('ai_chats')
    .select('id,model,title')
    .eq('id', chatId)
    .eq('creator_id', auth.user.id)
    .maybeSingle();

  if (error) {
    console.error('Failed to load AI chat', error);
    return NextResponse.json(
      { message: 'Failed to load AI chat' },
      { status: 500 }
    );
  }

  if (!chat) {
    return NextResponse.json({ message: 'Chat not found' }, { status: 404 });
  }

  let previousMessages: ChatMessage[];
  let isResumingPersistedRequest = false;
  try {
    const existingRequestMessages =
      (await listAiChatMessages({
        conversationId,
        requestId,
        supabase: auth.supabase,
        user: auth.user,
        wsId: context.normalizedWsId,
      })) ?? [];
    if (
      existingRequestMessages.some((message) => message.kind === 'assistant')
    ) {
      return replayAiChatMessageResponse(
        formatMiraReplyMessages(existingRequestMessages, miraMode),
        stream
      );
    }
    isResumingPersistedRequest = existingRequestMessages.some(
      (message) => message.kind === 'user'
    );
    previousMessages =
      (await listAiChatMessages({
        conversationId,
        supabase: auth.supabase,
        user: auth.user,
        wsId: context.normalizedWsId,
      })) ?? [];
    if (!isResumingPersistedRequest) {
      await copyAiChatAttachmentInputsToResources({
        auth,
        attachments,
        chatId: chat.id,
        wsId: context.normalizedWsId,
      });
    }
  } catch (error) {
    console.error('Failed to prepare AI chat message', {
      chatId: chat.id,
      error,
    });
    return NextResponse.json(
      { message: 'Failed to send AI chat message' },
      { status: 500 }
    );
  }

  const aiMessages = toAiChatUiMessages(previousMessages);
  if (!isResumingPersistedRequest) {
    aiMessages.push({
      id: requestId,
      parts: [{ text: messageContent, type: 'text' }],
      role: 'user',
    });
  }

  const aiResponse = await callAiChatRoute({
    chatId: chat.id,
    creditSource: 'workspace',
    creditWsId: context.normalizedWsId,
    messages: aiMessages,
    miraMode,
    model: normalizeAiChatModel(chat.model),
    observabilityContext: buildNativeAiObservabilityContext(previousMessages),
    persistenceRequestId: requestId,
    request,
    supabase: auth.supabase,
    thinkingMode: 'fast',
    timezone,
    clientCapabilities,
    user: auth.user,
    wsId: context.normalizedWsId,
  });

  if (!aiResponse.ok) {
    const errorText =
      aiResponse.status === 402 || aiResponse.status === 403
        ? await aiResponse.text().catch(() => '')
        : '';
    const denial = extractSafeAiDenial(aiResponse.status, errorText);
    return NextResponse.json(
      {
        ...(denial ? { code: denial.code } : {}),
        message: new AiStreamError().message,
      },
      { status: aiResponse.status }
    );
  }

  if (stream) {
    return streamAiChatMessageResponse({
      aiResponse,
      auth,
      chatId: chat.id,
      currentTitle:
        'title' in chat && typeof chat.title === 'string' ? chat.title : null,
      conversationId,
      firstMessageContent: messageContent,
      miraMode,
      previousMessages,
      requestId,
      wsId: context.normalizedWsId,
    });
  }

  let upstreamError: AiStreamError | undefined;
  try {
    await consumeAiResponseTextDeltas(aiResponse);
  } catch (error) {
    upstreamError = error instanceof AiStreamError ? error : undefined;
    console.error('Failed to consume AI chat response', {
      chatId: chat.id,
      code: upstreamError?.code ?? 'stream_read_failed',
    });
  }

  const requestMessages = await listRequestMessages({
    auth,
    conversationId,
    miraMode,
    requestId,
    wsId: context.normalizedWsId,
  });
  if (requestMessages instanceof NextResponse) return requestMessages;
  const message = requestMessages.findLast((item) => item.kind === 'assistant');

  if (!message) {
    return NextResponse.json(
      { message: upstreamError?.message ?? 'AI response was not saved' },
      { status: 500 }
    );
  }

  await runSavedAiChatSideEffects({
    auth,
    chatId: chat.id,
    currentTitle:
      'title' in chat && typeof chat.title === 'string' ? chat.title : null,
    firstMessageContent: messageContent,
    messages: requestMessages,
    previousMessages,
    wsId: context.normalizedWsId,
  });

  return NextResponse.json(
    { message, messages: requestMessages },
    { status: 201 }
  );
}

async function listRequestMessages({
  auth,
  conversationId,
  miraMode,
  requestId,
  wsId,
}: {
  auth: SessionAuthContext;
  conversationId: string;
  miraMode: boolean;
  requestId: string;
  wsId: string;
}) {
  try {
    const latestMessages =
      (await listAiChatMessages({
        conversationId,
        requestId,
        supabase: auth.supabase,
        user: auth.user,
        wsId,
      })) ?? [];
    return formatMiraReplyMessages(
      filterRequestMessages(latestMessages, requestId),
      miraMode
    );
  } catch (error) {
    console.error('Failed to load saved AI chat messages', {
      conversationId,
      error,
      requestId,
    });
    return NextResponse.json(
      { message: 'Failed to send AI chat message' },
      { status: 500 }
    );
  }
}

function filterRequestMessages(messages: ChatMessage[], requestId: string) {
  return messages.filter((message) => {
    const wrappedMetadata = readRecord(message.metadata);
    return readRecord(wrappedMetadata?.metadata)?.requestId === requestId;
  });
}

function formatMiraReplyMessages(messages: ChatMessage[], miraMode: boolean) {
  if (!miraMode) return messages;
  return messages.map((message) =>
    message.kind === 'assistant' && !message.content.trim()
      ? { ...message, content: NATIVE_AI_ASSISTANT_ERROR_MESSAGE }
      : message
  );
}

async function runSavedAiChatSideEffects({
  auth,
  chatId,
  currentTitle,
  firstMessageContent,
  messages,
  previousMessages,
  wsId,
}: {
  auth: SessionAuthContext;
  chatId: string;
  currentTitle: string | null;
  firstMessageContent: string;
  messages: ChatMessage[];
  previousMessages: ChatMessage[];
  wsId: string;
}) {
  try {
    await maybeAutoRenameAiChat({
      chatId,
      currentTitle,
      firstMessageContent,
      previousMessages,
      userId: auth.user.id,
    });
  } catch (error) {
    console.warn('Saved AI chat reply but could not update title', {
      chatId,
      error,
    });
  }
  try {
    await publishChatRealtimeMessages({
      actorUserId: auth.user.id,
      audience: getChatRealtimeUserAudience(auth.user.id),
      messages,
      wsId,
    });
  } catch (error) {
    console.warn('Saved AI chat reply but could not publish realtime update', {
      chatId,
      error,
    });
  }
}

function replayAiChatMessageResponse(messages: ChatMessage[], stream: boolean) {
  if (!stream) {
    return NextResponse.json({ message: messages.at(-1), messages });
  }

  const body = `${JSON.stringify({ messages, type: 'messages' })}\n${JSON.stringify({ type: 'done' })}\n`;
  return new NextResponse(body, {
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/x-ndjson; charset=utf-8',
    },
  });
}

function streamAiChatMessageResponse({
  aiResponse,
  auth,
  chatId,
  currentTitle,
  conversationId,
  firstMessageContent,
  miraMode,
  previousMessages,
  requestId,
  wsId,
}: {
  aiResponse: Response;
  auth: SessionAuthContext;
  chatId: string;
  currentTitle: string | null;
  conversationId: string;
  firstMessageContent: string;
  miraMode: boolean;
  previousMessages: Awaited<ReturnType<typeof listAiChatMessages>>;
  requestId: string;
  wsId: string;
}) {
  const encoder = new TextEncoder();

  const responseStream = new ReadableStream({
    async start(controller) {
      const write = (event: unknown) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };

      try {
        let upstreamError: AiStreamError | undefined;
        try {
          await consumeAiResponseTextDeltas(
            aiResponse,
            (delta) => write({ delta, type: 'assistant_delta' }),
            (part) => write({ part, type: 'assistant_part' })
          );
        } catch (error) {
          if (!(error instanceof AiStreamError)) throw error;
          upstreamError = error;
        }

        const requestMessages = await listRequestMessages({
          auth,
          conversationId,
          miraMode,
          requestId,
          wsId,
        });
        if (requestMessages instanceof NextResponse) {
          write({ message: 'Failed to send AI chat message', type: 'error' });
          write({ type: 'done' });
          return;
        }

        if (!requestMessages.some((message) => message.kind === 'assistant')) {
          write({
            message: upstreamError?.message ?? 'AI response was not saved',
            type: 'error',
          });
          write({ type: 'done' });
          return;
        }

        await runSavedAiChatSideEffects({
          auth,
          chatId,
          currentTitle,
          firstMessageContent,
          messages: requestMessages,
          previousMessages: previousMessages ?? [],
          wsId,
        });
        write({ messages: requestMessages, type: 'messages' });
        write({ type: 'done' });
      } catch (error) {
        const upstreamError =
          error instanceof AiStreamError ? error : undefined;
        console.error('Failed to stream AI chat response', {
          conversationId,
          code: upstreamError?.code ?? 'stream_read_failed',
        });
        const requestMessages = await listRequestMessages({
          auth,
          conversationId,
          miraMode,
          requestId,
          wsId,
        });
        if (!(requestMessages instanceof NextResponse)) {
          write({ messages: requestMessages, type: 'messages' });
          if (requestMessages.some((message) => message.kind === 'assistant')) {
            write({ type: 'done' });
            return;
          }
        }
        write({
          message:
            requestMessages instanceof NextResponse
              ? 'Failed to send AI chat message'
              : (upstreamError?.message ?? 'Failed to send AI chat message'),
          type: 'error',
        });
        write({ type: 'done' });
      } finally {
        controller.close();
      }
    },
  });

  return new NextResponse(responseStream, {
    status: 201,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/x-ndjson; charset=utf-8',
    },
  });
}
