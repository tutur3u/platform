'use client';

import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Separator } from '@tuturuuu/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { Fragment, type ReactNode, useRef, useState } from 'react';
import type { useSharedRoomAudio } from '../hooks/use-shared-room-audio';
import { returnFocusToVisible } from './more-focus';
import { sharedAudioIndicator } from './shared-audio-indicator';
import { SharedAudioPanel } from './shared-audio-panel';
import { topBarButtonClass, topBarIconClass } from './top-bar-button';

const toneClass = {
  primary: 'border-success/30 bg-success/10 text-success hover:bg-success/15',
  muted: 'bg-muted text-foreground',
  warning: 'border-warning/30 bg-warning/10 text-warning hover:bg-warning/15',
  idle: undefined,
} as const;

/**
 * The call header's one audio button. Its popover holds what this person
 * hears (playback volume, passed as `volume`) and audio protection: echo
 * suggestions, nearby-device sharing and same-room groups, including Leave
 * group. A suggestion, a paused microphone or a group shows on the button and
 * moves protection to the top the next time the popover opens; the order
 * holds while it is open so a focused slider never moves under the person.
 */
export function SharedAudioControl({
  audio,
  busy,
  onShare,
  onUseMicrophone,
  participants = {},
  selfUserId = null,
  viewer = false,
  volume,
}: {
  audio: ReturnType<typeof useSharedRoomAudio>;
  busy?: boolean;
  onShare: () => void;
  onUseMicrophone: () => void;
  participants?: Record<string, MeetRealtimePresence>;
  selfUserId?: string | null;
  viewer?: boolean;
  /** The playback volume section; omitted where nothing plays back. */
  volume?: ReactNode;
}) {
  const t = useTranslations('meet.call');
  const groupT = useTranslations('meet.call.same_room_audio');
  const previousFocus = useRef<Element | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const indicator = sharedAudioIndicator(audio, t, groupT);
  const Icon = indicator.icon;
  const protection = (
    <SharedAudioPanel
      audio={audio}
      indicator={indicator}
      busy={busy}
      onShare={onShare}
      onUseMicrophone={onUseMicrophone}
      participants={participants}
      selfUserId={selfUserId}
      viewer={viewer}
    />
  );
  // The order chosen when the popover opened, kept until it closes.
  const [order, setOrder] = useState({
    open: audio.open,
    protectionFirst: indicator.protectionFirst,
  });
  if (
    order.open !== audio.open ||
    (!audio.open && order.protectionFirst !== indicator.protectionFirst)
  )
    setOrder({
      open: audio.open,
      protectionFirst: indicator.protectionFirst,
    });
  const protectionFirst =
    audio.open && order.open
      ? order.protectionFirst
      : indicator.protectionFirst;
  const sections = [
    { key: 'protection', node: protection },
    ...(volume ? [{ key: 'volume', node: volume }] : []),
  ];
  if (volume && !protectionFirst) sections.reverse();

  return (
    <Popover open={audio.open} onOpenChange={audio.setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={
                indicator.attention
                  ? `${t('audio_control')}: ${indicator.label}`
                  : t('audio_control')
              }
              className={cn(topBarButtonClass, toneClass[indicator.tone])}
              data-slot="shared-audio-trigger"
              ref={triggerRef}
            >
              <Icon className={topBarIconClass} aria-hidden="true" />
              {indicator.attention && (
                <span
                  aria-hidden="true"
                  className="absolute right-1.5 bottom-1.5 size-2 rounded-full bg-current ring-2 ring-card"
                />
              )}
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{indicator.label}</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="end"
        aria-label={t('audio_control')}
        className="max-h-[min(36rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-1.5rem)] space-y-3 overflow-y-auto"
        onOpenAutoFocus={(event) => {
          previousFocus.current = document.activeElement;
          if (audio.automaticSuggestion) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          // An unsolicited suggestion must not move focus away from chat or notes.
          if (
            audio.automaticSuggestion &&
            document.activeElement === previousFocus.current
          )
            return event.preventDefault();
          // On a phone out of room the trigger sits unseen under More.
          returnFocusToVisible(event, triggerRef.current);
        }}
      >
        {/* Keyed so a reorder on the next open keeps each section's state,
              such as the per-person disclosure. */}
        {sections.map((section, index) => (
          <Fragment key={section.key}>
            {index > 0 && <Separator />}
            {section.node}
          </Fragment>
        ))}
      </PopoverContent>
    </Popover>
  );
}
