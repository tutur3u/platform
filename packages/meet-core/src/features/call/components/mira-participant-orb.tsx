'use client';

import { MessageSquare, Sparkles, VolumeX } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { MiraVisualState } from '../hooks/use-mira-room-voice';
import { MiraAvatar } from './mira-profile';

const WAVE_BARS: Record<
  'listening' | 'hearing-you' | 'speaking',
  readonly { height: string; delay: string }[]
> = {
  listening: [
    { height: 'h-1', delay: '' },
    { height: 'h-2', delay: 'delay-150' },
    { height: 'h-1.5', delay: 'delay-300' },
  ],
  'hearing-you': [
    { height: 'h-2', delay: '' },
    { height: 'h-3.5', delay: 'delay-100' },
    { height: 'h-2.5', delay: 'delay-200' },
    { height: 'h-3', delay: 'delay-300' },
  ],
  speaking: [
    { height: 'h-1.5', delay: '' },
    { height: 'h-4', delay: 'delay-75' },
    { height: 'h-2.5', delay: 'delay-150' },
    { height: 'h-3.5', delay: 'delay-200' },
    { height: 'h-2', delay: 'delay-300' },
  ],
};

const STATUS_KEY: Record<MiraVisualState, string> = {
  listening: 'tile_listening_status',
  'hearing-you': 'tile_hearing_status',
  thinking: 'tile_thinking_status',
  speaking: 'tile_speaking_status',
  muted: 'tile_muted_status',
  chat: 'tile_chat_status',
};

/** Status pill showing Mira's live state with a waveform or crisp icon. */
export function MiraStateBadge({
  state,
  compact = false,
}: {
  state: MiraVisualState;
  compact?: boolean;
}) {
  const t = useTranslations('meet.live');
  const isHearing = state === 'hearing-you';
  const isMuted = state === 'muted';
  const isThinking = state === 'thinking';
  const hasWave =
    state === 'listening' || state === 'hearing-you' || state === 'speaking';

  return (
    <Badge
      role="status"
      variant={isHearing ? 'success' : isMuted ? 'secondary' : 'outline'}
      data-mira-state={state}
      className={compact ? 'sr-only' : undefined}
    >
      {state === 'chat' ? (
        <MessageSquare aria-hidden className="size-3" />
      ) : isMuted ? (
        <VolumeX aria-hidden className="size-3" />
      ) : isThinking ? (
        <Sparkles
          aria-hidden
          className="size-3 motion-safe:animate-pulse motion-reduce:animate-none"
        />
      ) : hasWave ? (
        <span aria-hidden className="flex h-3.5 items-center gap-0.5">
          {WAVE_BARS[state].map((bar, index) => (
            <span
              key={`${state}-${index}`}
              className={cn(
                'w-0.5 rounded-full bg-current motion-safe:animate-pulse motion-reduce:animate-none',
                bar.height,
                bar.delay
              )}
            />
          ))}
        </span>
      ) : null}
      {t(STATUS_KEY[state])}
    </Badge>
  );
}

/**
 * Distinct AI visual identity for Mira's participant tile: centered glowing
 * orb with concentric rings that react live to hearing, thinking, and speaking.
 */
export function MiraParticipantOrb({
  state,
  size = 56,
  level = 0,
  compact = false,
}: {
  state: MiraVisualState;
  size?: number;
  /** 0..100 live voice input/output level for subtle ring scale feedback. */
  level?: number;
  compact?: boolean;
}) {
  const hearing = state === 'hearing-you';
  const speaking = state === 'speaking';
  const thinking = state === 'thinking';
  const muted = state === 'muted';
  const clamped = Math.max(0, Math.min(100, level));
  const scaleClass =
    hearing || speaking
      ? clamped > 55
        ? 'scale-110'
        : clamped > 20
          ? 'scale-105'
          : 'scale-100'
      : 'scale-100';

  return (
    <div
      data-slot="mira-orb"
      data-mira-state={state}
      data-hearing={hearing ? 'active' : undefined}
      className={cn(
        'relative mx-auto my-auto grid shrink-0 place-items-center rounded-full transition-transform duration-150 motion-reduce:transition-none',
        compact ? 'p-1.5' : 'p-3'
      )}
    >
      {!muted && (
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute rounded-full blur-xl transition-opacity duration-300',
            compact ? '-inset-2' : '-inset-5',
            hearing
              ? 'bg-dynamic-green/25 opacity-90'
              : speaking
                ? 'bg-dynamic-purple/30 opacity-95'
                : thinking
                  ? 'bg-dynamic-indigo/25 opacity-80'
                  : 'bg-dynamic-purple/15 opacity-60'
          )}
        />
      )}
      {(speaking || hearing) && (
        <>
          <span
            aria-hidden
            className={cn(
              'pointer-events-none absolute -inset-2 rounded-full border-2 transition-transform duration-150 motion-safe:animate-ping motion-reduce:animate-none',
              scaleClass,
              hearing ? 'border-dynamic-green/65' : 'border-dynamic-purple/65'
            )}
          />
          <span
            aria-hidden
            className={cn(
              'pointer-events-none absolute -inset-4 rounded-full border delay-300 motion-safe:animate-ping motion-reduce:animate-none',
              hearing ? 'border-dynamic-green/35' : 'border-dynamic-purple/35'
            )}
          />
        </>
      )}
      {thinking && (
        <span
          aria-hidden
          className="pointer-events-none absolute -inset-2 rounded-full border-2 border-dynamic-purple/60 border-dashed motion-safe:animate-spin motion-reduce:animate-none"
        />
      )}
      <div
        className={cn(
          'relative grid place-items-center rounded-full border bg-card/90 shadow-sm backdrop-blur-sm transition-colors',
          compact ? 'p-1.5' : 'p-3',
          hearing
            ? 'border-dynamic-green/60 ring-2 ring-dynamic-green/30'
            : speaking
              ? 'border-dynamic-purple/70 ring-2 ring-dynamic-purple/30'
              : thinking
                ? 'border-dynamic-purple/50 ring-2 ring-dynamic-purple/20'
                : muted
                  ? 'border-border opacity-70'
                  : 'border-dynamic-purple/35 ring-2 ring-dynamic-purple/15'
        )}
      >
        <MiraAvatar size={size} />
      </div>
    </div>
  );
}
