'use client';

import { isMeetAssistant } from '../lib/assistant-identity';
import type { CallChatMessage } from '../lib/call-state';
import { ChatMessageBody } from './chat-message-body';
import { ProactiveAnswer, ProactivePendingNote } from './proactive-answer';

/**
 * A room chat message's text: folded once people answer a proactive Mira
 * reply, with Mira's pending note under a question she is answering.
 */
export function ChatMessageContent({
  chat,
  message,
  meetingId,
}: {
  chat: readonly CallChatMessage[];
  message: CallChatMessage;
  meetingId: string;
}) {
  return (
    <>
      <ProactiveAnswer chat={chat} message={message}>
        <div className="wrap-break-word min-w-0 text-sm">
          <ChatMessageBody
            body={message.body}
            assistant={isMeetAssistant(message)}
          />
        </div>
      </ProactiveAnswer>
      <ProactivePendingNote meetingId={meetingId} messageId={message.id} />
    </>
  );
}
