'use client';

import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useMiraRoomVoiceContext } from '../hooks/use-mira-room-voice';
import { statusPillClass } from './call-status-cluster';
import { MeetingActionHint } from './meeting-action-hint';
import { useMiraControlOpener } from './mira-control-request';
import { MiraAvatar } from './mira-profile';
import { useRoomMiraConsent } from './use-room-mira';

const badgeClass = cn(
  statusPillClass,
  'border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 data-[state=open]:bg-primary/15'
);

/**
 * The status cluster's Mira badge. It appears only while Meet AI is really at
 * work for the whole room: a host turned room Mira on, or Mira joined the
 * call's audio. It carries Mira's mark and opens the same Mira panel as the
 * Mira control, through the control's opener, so every choice and notice
 * stays there. Where no Mira control registers an opener (rooms on the older
 * flow), a small popover says who turned Mira on and what she may do.
 */
export function MeetAiStatus({
  meetingId,
  className,
}: {
  meetingId: string;
  className?: string;
}) {
  const t = useTranslations('meet.call.ai_status');
  const consent = useRoomMiraConsent(meetingId);
  const voice = useMiraRoomVoiceContext()?.voice ?? null;
  const openMiraControl = useMiraControlOpener(meetingId);
  const data = consent.data?.available ? consent.data : null;
  const acceptance = data?.acceptance ?? null;
  const roomOn = !!acceptance && !data?.pausing;
  if (!roomOn && !voice) return null;
  const name = acceptance
    ? t('on_by', { name: acceptance.acceptorName })
    : t('on');
  const face: ReactNode = (
    <>
      <MiraAvatar size={16} />
      <span className="max-lg:sr-only">{t('on')}</span>
    </>
  );
  if (openMiraControl)
    return (
      <MeetingActionHint label={name}>
        <button
          aria-haspopup="dialog"
          aria-label={name}
          className={cn(badgeClass, className)}
          data-slot="meet-ai-status"
          onClick={openMiraControl}
          type="button"
        >
          {face}
        </button>
      </MeetingActionHint>
    );
  const capabilities = roomOn ? (acceptance?.capabilities ?? []) : [];
  return (
    <Popover>
      <MeetingActionHint label={name}>
        <PopoverTrigger asChild>
          <button
            aria-label={name}
            className={cn(badgeClass, className)}
            data-slot="meet-ai-status"
            type="button"
          >
            {face}
          </button>
        </PopoverTrigger>
      </MeetingActionHint>
      <PopoverContent
        align="start"
        className="w-[min(22rem,calc(100vw-1.5rem))] space-y-3 text-sm"
        collisionPadding={12}
        side="top"
      >
        <p className="font-medium">{name}</p>
        {capabilities.length > 0 && (
          <div className="space-y-1">
            <p className="text-muted-foreground text-xs">{t('can_heading')}</p>
            <ul className="list-disc space-y-0.5 ps-5">
              {capabilities.map((capability) => (
                <li key={capability}>{t(`can_${capability}`)}</li>
              ))}
            </ul>
          </div>
        )}
        {voice && (
          <p role="status">{t(voice.muted ? 'voice_paused' : 'voice_on')}</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
