'use client';

import {
  BadgeCheck,
  MessageSquare,
  Mic,
  MicOff,
  MoreVertical,
  Pause,
  PhoneOff,
  Pin,
  Play,
} from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import {
  type ComponentProps,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  playbackSnapshot,
  silentSnapshot,
  subscribePlaybackMeter,
} from '../../live-assistant/playback-meter';
import { MiraBlockedNotice } from '../../meet-ai-refusal/mira-blocked-notice';
import type {
  MiraRoomVoiceController,
  MiraVisualState,
} from '../hooks/use-mira-room-voice';
import { MiraParticipantOrb, MiraStateBadge } from './mira-participant-orb';
import { MiraAvatar } from './mira-profile';
import { MiraWhereStrip } from './mira-where-strip';

export type MiraParticipantState = MiraVisualState;

/**
 * Labelled tile actions collapse to icon buttons (keeping their accessible
 * name and tooltip) when the tile is narrower than 20rem, as in the rail.
 */
const TILE_LABELLED_ACTION =
  'shrink-0 pointer-coarse:h-10 @max-xs:size-8 @max-xs:has-[>svg]:px-0 @max-xs:pointer-coarse:size-10';

export interface MiraTileRoomVoice {
  controller: MiraRoomVoiceController;
  hasLocalSlot: boolean;
  micOn: boolean;
  level: number;
}

/**
 * First-class participant tile for Mira in the call stage grid and rail.
 * Displays Mira's glowing AI orb, live state (listening, hearing you,
 * thinking, speaking, muted), captions, and simple in-tile controls.
 */
export function MiraParticipant({
  sessionId,
  compact = false,
  className,
  focused,
  state,
  caption,
  where,
  roomVoice,
  onFocus,
  onChat,
}: {
  sessionId?: string;
  compact?: boolean;
  className?: string;
  focused: boolean;
  state?: MiraParticipantState;
  caption?: string;
  where?: ComponentProps<typeof MiraWhereStrip>;
  roomVoice?: MiraTileRoomVoice;
  onFocus?: () => void;
  onChat: () => void;
}) {
  const t = useTranslations('meet.live');
  const vt = useTranslations('meet.call.miraVoice');
  const [eventPhase, setEventPhase] = useState<'speaking' | 'thinking'>();
  const playbackLevel = useSyncExternalStore(
    subscribePlaybackMeter,
    playbackSnapshot,
    silentSnapshot
  );

  useEffect(() => {
    if (!sessionId) return;
    let timer: ReturnType<typeof setTimeout>;
    const listener = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const message: unknown = event.detail?.message;
      if (
        !message ||
        typeof message !== 'object' ||
        !('sessionId' in message) ||
        message.sessionId !== sessionId ||
        !('type' in message)
      )
        return;
      if (message.type === 'assistant.audio') {
        setEventPhase('speaking');
        clearTimeout(timer);
        timer = setTimeout(() => setEventPhase(undefined), 1200);
      } else if (message.type === 'assistant.thinking') {
        setEventPhase('thinking');
        clearTimeout(timer);
        timer = setTimeout(() => setEventPhase(undefined), 8000);
      } else if (
        message.type === 'assistant.interrupted' ||
        (message.type === 'assistant.live' &&
          'active' in message &&
          message.active === false)
      ) {
        clearTimeout(timer);
        setEventPhase(undefined);
      }
    };
    window.addEventListener('meet:assistant-audio', listener);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('meet:assistant-audio', listener);
    };
  }, [sessionId]);

  const mode: MiraParticipantState =
    state ??
    (eventPhase === 'speaking'
      ? 'speaking'
      : eventPhase === 'thinking'
        ? 'thinking'
        : 'listening');

  const voice = roomVoice?.controller.voice ?? null;
  const ctrl = roomVoice?.controller;
  const consented = ctrl?.consented === true;
  const canManage = ctrl?.canManage === true;
  const busy = ctrl?.busy === true;
  const micOn = roomVoice?.micOn ?? false;
  const effectiveLevel = Math.max(
    roomVoice?.level ?? 0,
    Math.round(playbackLevel * 100)
  );

  const hintText = !caption
    ? voice?.muted
      ? vt('paused_hint')
      : voice
        ? !consented
          ? t('tile_let_hear_hint')
          : ctrl?.sourceCapacityReached
            ? vt('source_capacity')
            : !micOn
              ? t('tile_mic_muted_hint')
              : roomVoice?.hasLocalSlot
                ? t('tile_hearing_hint')
                : null
        : focused && mode === 'listening'
          ? t('tile_listening_hint')
          : null
    : null;

  return (
    <section
      aria-label={t('participant')}
      data-testid="participant-mira"
      data-mira-state={mode}
      className={cn(
        'flex min-w-0 flex-col gap-2',
        compact && 'gap-0',
        className
      )}
    >
      <div
        className={cn(
          '@container relative flex min-h-0 min-w-0 flex-1 flex-col justify-between overflow-hidden rounded-sm border bg-gradient-to-br from-dynamic-purple/12 via-card to-muted/70 transition-shadow motion-reduce:transition-none',
          compact ? 'gap-1 p-1.5' : 'gap-2 p-3',
          mode === 'hearing-you'
            ? 'border-dynamic-green/50 ring-2 ring-dynamic-green/40'
            : mode === 'speaking'
              ? 'border-dynamic-purple/60 ring-2 ring-dynamic-purple/50'
              : mode === 'muted'
                ? 'border-border'
                : 'border-dynamic-purple/30'
        )}
      >
        {/* Top row: identity + live state pill + compact tile actions */}
        <div className="flex min-w-0 items-start justify-between gap-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {!voice && (
              <Badge variant="default">
                <MiraAvatar size={14} />
                {t(mode === 'chat' ? 'tile_chat' : 'tile_live')}
              </Badge>
            )}
            <MiraStateBadge state={mode} compact={compact} />
            {!compact && voice?.mode === 'proactive' && !voice.muted && (
              <Badge variant="secondary">{vt('mode.proactive')}</Badge>
            )}
          </div>
          {!compact && (
            <div className="flex shrink-0 items-center gap-1">
              {onFocus && (
                <Button
                  className="size-7 motion-reduce:transition-none"
                  size="icon"
                  variant="ghost"
                  aria-label={t('pin_mira')}
                  title={t('pin_mira')}
                  aria-pressed={focused}
                  onClick={onFocus}
                >
                  <Pin aria-hidden className="size-4" />
                </Button>
              )}
              {voice && canManage && ctrl && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      aria-label={vt('more_options')}
                      title={vt('more_options')}
                      disabled={busy}
                    >
                      <MoreVertical aria-hidden className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={ctrl.toggleMode}>
                      {vt(
                        voice.mode === 'addressed'
                          ? 'switch_proactive'
                          : 'switch_addressed'
                      )}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          )}
        </div>

        {/* Center: glowing AI orb + live caption or calm guidance */}
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
          <MiraParticipantOrb
            state={mode}
            size={compact ? 28 : focused ? 72 : 48}
            level={effectiveLevel}
            compact={compact}
          />
          {!compact && (caption || hintText) && (
            <p
              aria-live={caption ? 'polite' : undefined}
              data-slot="mira-caption"
              className={cn(
                // A rail-width tile has no room for a readable caption, so it
                // shows none rather than a squeezed sliver.
                'mx-auto hidden max-w-lg shrink-0 text-center @xs:line-clamp-2',
                caption
                  ? 'w-full rounded-xl border bg-card/95 px-3 py-1.5 text-sm shadow-sm'
                  : 'text-muted-foreground text-xs'
              )}
            >
              {caption ? (
                <>
                  <strong className="text-dynamic-purple">
                    {t('tile_caption_speaker')}
                  </strong>{' '}
                  <span className="wrap-break-word">{caption}</span>
                </>
              ) : (
                hintText
              )}
            </p>
          )}
          {!compact && ctrl?.blockedError ? (
            <div className="w-full max-w-md rounded-xl border bg-card/95 p-2.5 shadow-sm">
              <MiraBlockedNotice
                error={ctrl.blockedError}
                meetingId={ctrl.meetingId}
                retry={ctrl.retry}
              />
            </div>
          ) : null}
        </div>

        {/* Bottom nameplate + simple, friendly controls */}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            {voice ? (
              <>
                <span className="truncate font-semibold text-foreground text-xs">
                  {t('title')}
                </span>
                <Badge variant="secondary">
                  <BadgeCheck
                    aria-hidden
                    className="size-3 text-dynamic-purple"
                  />
                  {t('tile_ai_badge')}
                </Badge>
              </>
            ) : (
              <span className="truncate font-semibold text-dynamic-purple text-xs">
                {t('tile_footer')}
              </span>
            )}
          </div>
          {!compact && (
            <div
              data-slot="mira-tile-actions"
              className="flex min-w-0 flex-wrap items-center justify-end gap-1.5"
            >
              {voice && ctrl && (
                <Button
                  type="button"
                  size="sm"
                  variant={consented ? 'outline' : 'default'}
                  className={TILE_LABELLED_ACTION}
                  data-testid="meet-mira-voice-consent"
                  aria-pressed={consented}
                  title={vt(consented ? 'stop_hearing' : 'let_hear')}
                  disabled={busy}
                  onClick={ctrl.toggleConsent}
                >
                  {consented ? (
                    <Mic aria-hidden className="size-3.5 text-dynamic-green" />
                  ) : (
                    <MicOff aria-hidden className="size-3.5" />
                  )}
                  <span className="sr-only @xs:not-sr-only">
                    {vt(consented ? 'hearing_on' : 'let_hear')}
                  </span>
                </Button>
              )}
              {voice && canManage && ctrl && (
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  className="size-8 pointer-coarse:size-10"
                  aria-label={vt(voice.muted ? 'resume' : 'pause')}
                  title={vt(voice.muted ? 'resume' : 'pause')}
                  aria-pressed={voice.muted}
                  data-testid="meet-mira-tile-pause"
                  disabled={busy}
                  onClick={ctrl.toggleMute}
                >
                  {voice.muted ? (
                    <Play aria-hidden className="size-3.5" />
                  ) : (
                    <Pause aria-hidden className="size-3.5" />
                  )}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={cn(
                  TILE_LABELLED_ACTION,
                  'motion-reduce:transition-none'
                )}
                title={t('tile_open_chat')}
                onClick={onChat}
              >
                <MessageSquare aria-hidden className="size-3.5" />
                <span className="sr-only @xs:not-sr-only">
                  {t('tile_open_chat')}
                </span>
              </Button>
              {voice && canManage && ctrl && (
                <Button
                  type="button"
                  size="icon"
                  variant="destructive"
                  className="size-8 pointer-coarse:size-10"
                  aria-label={vt('remove')}
                  title={vt('remove')}
                  disabled={busy}
                  onClick={ctrl.remove}
                >
                  <PhoneOff aria-hidden className="size-3.5" />
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
      {!compact && (focused || where) && <MiraWhereStrip {...where} />}
    </section>
  );
}
