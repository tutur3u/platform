import { classifyAiProviderFailure } from '../../routing';
import { NextResponse } from 'next/server';
import {
  MIRA_EMPTY_REPLY_MESSAGE,
  MiraEmptyReplyError,
} from './mira-empty-reply';

const SAFE_CHAT_ERROR = 'Could not complete the request. Please try again.';

export function logChatStreamError({ error }: { error: unknown }): void {
  if (error instanceof MiraEmptyReplyError) return;
  console.error('AI chat stream failed.', {
    failure: classifyAiProviderFailure(error),
  });
}

export function getChatStreamErrorMessage(error: unknown): string {
  return error instanceof MiraEmptyReplyError
    ? MIRA_EMPTY_REPLY_MESSAGE
    : SAFE_CHAT_ERROR;
}

export function chatRequestErrorResponse(
  error: unknown,
  subscriptionError?: () => string
) {
  if (subscriptionError) {
    console.error('ChatGPT request failed', {
      failure: classifyAiProviderFailure(error),
    });
    return NextResponse.json({ error: subscriptionError() }, { status: 502 });
  }
  console.error('AI chat request failed', {
    failure: classifyAiProviderFailure(error),
  });
  return NextResponse.json(
    { error: SAFE_CHAT_ERROR, message: SAFE_CHAT_ERROR },
    { status: 500 }
  );
}
