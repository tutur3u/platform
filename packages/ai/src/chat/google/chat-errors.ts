import { NextResponse } from 'next/server';
import {
  MIRA_EMPTY_REPLY_MESSAGE,
  MiraEmptyReplyError,
} from './mira-empty-reply';

const SAFE_CHAT_ERROR = 'Could not complete the request. Please try again.';

export function getChatStreamErrorMessage(error: unknown): string {
  if (error instanceof MiraEmptyReplyError) return MIRA_EMPTY_REPLY_MESSAGE;
  console.error('AI chat stream failed.', error);
  return SAFE_CHAT_ERROR;
}

export function chatRequestErrorResponse(
  error: unknown,
  subscriptionError?: () => string
) {
  if (subscriptionError) {
    console.error('ChatGPT request failed', {
      errorType: error instanceof Error ? error.name : 'UnknownError',
    });
    return NextResponse.json({ error: subscriptionError() }, { status: 502 });
  }
  console.error('AI chat request failed', error);
  return NextResponse.json(
    { error: SAFE_CHAT_ERROR, message: SAFE_CHAT_ERROR },
    { status: 500 }
  );
}
