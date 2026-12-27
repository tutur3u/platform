import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { MessageSquarePlus } from '@tuturuuu/icons/lucide';
import { toast } from '@tuturuuu/ui/sonner';
import { useRef } from 'react';
import type { ChatThread, ChatTurn } from '../../chat/types';
import { api, ApiError } from '../api';
import { chatQuery } from '../chat-api';
import { useI18n } from '../i18n';
import './chat-origin.css';

/** Ends the messages that came from another chat, and leads back to it. */
export function ChatOrigin({ value: { chat } }: { value: NonNullable<ChatTurn['origin']> }) {
  const { t } = useI18n();
  return (
    <p className="chat-origin">
      <MessageSquarePlus aria-hidden="true" />
      <span>{chat ? <>{t('chat.origin')} <Link to="/chat" search={{ thread: chat.id }}>{chat.title || t('chat.untitled')}</Link></> : t('chat.originGone')}</span>
    </p>
  );
}

/** Starts a chat with everything up to a message, and shows it once it is there. */
export function useStartFrom() {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const busy = useRef(false);
  return async (thread: string, { id, createdAt }: ChatTurn, show: (thread: string) => unknown) => {
    // Pressed twice, it is still one new chat.
    if (busy.current) return;
    busy.current = true;
    try {
      const next = await api<ChatThread>(`/api/chat/${encodeURIComponent(thread)}/copy`, { method: 'POST', body: { id, createdAt } });
      void client.invalidateQueries({ queryKey: ['chats'] });
      // Offers used in the first chat are used in this one as well.
      await client.refetchQueries({ queryKey: ['repeats', 'answers'], type: 'all' });
      await show(next.id);
    } catch (error) {
      const changed = error instanceof ApiError && error.code === 'chat_stale';
      if (changed) void client.invalidateQueries({ queryKey: chatQuery(thread).queryKey });
      const full = error instanceof ApiError && error.code === 'chat_limit';
      toast.error(changed ? t('message.startChanged') : full ? t('message.startFull') : errorMessage(error));
    } finally {
      busy.current = false;
    }
  };
}
