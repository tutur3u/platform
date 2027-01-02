'use client';
import { Volume2, VolumeX } from '@tuturuuu/icons';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { describeScreenAudio } from '../lib/screen-capture';
import { useStreamReadiness } from './media-receiving-status';

/** How long a muted audio track gets to start delivering before it counts as no audio. */
export const PENDING_AUDIO_MS = 5000;

const silentSharePillClass =
  'inline-grid size-8 shrink-0 place-items-center rounded-full border border-border bg-background/80 text-foreground shadow-elevation-1 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11';

/**
 * Icon-only badge for a share that has no audio. The title and guidance stay
 * in the tooltip so the stage underneath is not covered until hover, focus,
 * or a tap.
 */
function SilentShareBadge({
  title,
  guidance,
}: {
  title: string;
  guidance: string;
}) {
  const [open, setOpen] = useState(false);
  // Radix closes an open tooltip on pointerdown, before click runs. Remember
  // whether this press started open so a second tap closes instead of reopening.
  const pressedWhileOpen = useRef(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          aria-label={title}
          className={silentSharePillClass}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            const wasOpen = pressedWhileOpen.current || open;
            pressedWhileOpen.current = false;
            setOpen(!wasOpen);
          }}
          onPointerDown={() => {
            pressedWhileOpen.current = open;
          }}
          type="button"
        >
          <VolumeX aria-hidden="true" className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent align="start" className="max-w-xs" side="bottom">
        <span className="flex flex-col gap-1">
          <span className="font-medium">{title}</span>
          <span className="text-muted-foreground">{guidance}</span>
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

/** Why a share has or lacks audio, once a silent track had its time to start. */
export function useScreenAudioReason(stream: MediaStream | null) {
  // Subscribes to track mute and end events; the classification is re-read
  // on each of them.
  useStreamReadiness(stream);
  const [waited, setWaited] = useState(false);
  const pending = !!stream && describeScreenAudio(stream).reason === 'pending';
  // The wait restarts whenever the stream or the track state changes.
  useEffect(() => {
    setWaited(false);
    if (!pending) return;
    const timer = setTimeout(() => setWaited(true), PENDING_AUDIO_MS);
    return () => clearTimeout(timer);
  }, [stream, pending]);
  return stream ? describeScreenAudio(stream, waited).reason : 'unknown';
}

export function ScreenAudioStatus({ stream }: { stream: MediaStream }) {
  const t = useTranslations('meet.call');
  const reason = useScreenAudioReason(stream);
  // A muted track may start delivering, so nothing is claimed until it does.
  if (reason === 'pending') return null;
  if (reason === 'sharing') {
    return (
      <div
        className="flex max-w-xs items-start gap-2 rounded-lg border bg-background/95 px-3 py-2 text-xs"
        role="status"
        title={t('screen_audio_hint')}
      >
        <Volume2 className="mt-px size-4 shrink-0" />
        <span>{t('screen_audio_on')}</span>
      </div>
    );
  }
  return (
    <SilentShareBadge
      guidance={t(`screen_audio_reason_${reason}`)}
      title={t('screen_audio_off')}
    />
  );
}
