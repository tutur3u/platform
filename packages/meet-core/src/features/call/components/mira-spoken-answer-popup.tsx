'use client';

import { X } from '@tuturuuu/icons';
import { MEET_ASSISTANT_USER_ID } from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { toast } from '@tuturuuu/ui/sonner';
import type { CallChatMessage } from '../lib/call-state';
import { requestRoomChatJump } from '../lib/room-chat-jump';

const POPUP_MS = 12_000;

export function useMiraSpokenMissedNotice(turnId?: string) {
  const t = useTranslations('meet.call');
  useEffect(() => {
    if (turnId) toast.info(t('miraSuggest.spoken_missed'), { id: turnId });
  }, [t, turnId]);
}

export function MiraSpokenAnswerPopup({
  chat,
  meetingId,
  onOpenChat,
}: {
  chat: readonly CallChatMessage[];
  meetingId: string;
  onOpenChat: () => void;
}) {
  const t = useTranslations('meet.call');
  const seen = useRef(new Set(chat.map(({ id }) => id)));
  const [answer, setAnswer] = useState<CallChatMessage | null>(null);
  useEffect(() => {
    const now = Date.now();
    const next = chat.findLast(
      (message) =>
        !seen.current.has(message.id) &&
        message.assistant &&
        message.userId === MEET_ASSISTANT_USER_ID &&
        message.proactive &&
        message.id.startsWith('mira-voice-') &&
        !message.replayed &&
        now - Date.parse(message.createdAt) < POPUP_MS
    );
    seen.current = new Set(chat.map(({ id }) => id));
    if (next) setAnswer(next);
  }, [chat]);
  useEffect(() => {
    if (!answer) return;
    const timer = setTimeout(() => setAnswer(null), POPUP_MS);
    return () => clearTimeout(timer);
  }, [answer]);

  if (!answer) return null;
  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-20 z-20 flex justify-end">
      <section className="pointer-events-auto w-full max-w-sm space-y-2 rounded-lg border bg-background p-3 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <p className="font-medium text-sm">{t('miraSuggest.answered')}</p>
          <Button
            aria-label={t('miraSuggest.dismiss')}
            size="icon"
            type="button"
            variant="ghost"
            onClick={() => setAnswer(null)}
          >
            <X aria-hidden />
          </Button>
        </div>
        <p
          className="line-clamp-2 text-muted-foreground text-sm"
          aria-live="polite"
        >
          {answer.body}
        </p>
        <Button
          size="sm"
          type="button"
          variant="secondary"
          onClick={() => {
            requestRoomChatJump(meetingId, answer.id);
            onOpenChat();
            setAnswer(null);
          }}
        >
          {t('chat')}
        </Button>
      </section>
    </div>
  );
}
