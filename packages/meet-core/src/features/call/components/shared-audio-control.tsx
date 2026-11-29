'use client';

import { AudioLines, Link2, LogOut, Mic, MicOff, Users } from '@tuturuuu/icons';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import type { useSharedRoomAudio } from '../hooks/use-shared-room-audio';
import { SameRoomGroupSection } from '../same-room-audio/same-room-group-section';

/** A single audio status control, with actionable suggestions instead of banners. */
export function SharedAudioControl({
  audio,
  busy,
  onShare,
  onUseMicrophone,
  participants = {},
  selfUserId = null,
  viewer = false,
}: {
  audio: ReturnType<typeof useSharedRoomAudio>;
  busy?: boolean;
  onShare: () => void;
  onUseMicrophone: () => void;
  participants?: Record<string, MeetRealtimePresence>;
  selfUserId?: string | null;
  viewer?: boolean;
}) {
  const t = useTranslations('meet.call');
  const groupT = useTranslations('meet.call.same_room_audio');
  const previousFocus = useRef<Element | null>(null);
  const paused = audio.mode === 'protected';
  const groupsEnabled = Boolean(audio.sameRoomGroupsEnabled);
  const inGroup = groupsEnabled && audio.sameRoomMembership !== 'none';
  const hasGroupPrompt = groupsEnabled && Boolean(audio.lateJoinerPrompt);
  const showAttentionDot =
    paused || hasGroupPrompt || Boolean(audio.failoverNotice);

  const title = audio.shared
    ? t('audio_shared_title')
    : paused
      ? t(
          audio.reason === 'another-device'
            ? 'audio_other_device_title'
            : audio.reason === 'disconnected'
              ? 'audio_disconnected_title'
              : 'audio_overlap_title'
        )
      : t('audio_protection_title');
  const label = inGroup
    ? audio.sameRoomMembership === 'primary'
      ? groupT('header_primary')
      : groupT('header_companion')
    : hasGroupPrompt && audio.lateJoinerPrompt
      ? groupT('join_prompt_title', { name: audio.lateJoinerPrompt.peerName })
      : audio.shared
        ? t('audio_shared_title')
        : paused
          ? t('audio_mic_paused')
          : t('audio_protection_title');
  const Icon = inGroup
    ? Users
    : audio.shared
      ? Link2
      : paused
        ? MicOff
        : AudioLines;

  const showLegacySection = !inGroup && !hasGroupPrompt;

  return (
    <div className="flex items-center gap-1">
      <Popover open={audio.open} onOpenChange={audio.setOpen}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={t('audio_options_action')}
                className={cn(
                  'relative size-9 shrink-0 rounded-full',
                  inGroup &&
                    audio.sameRoomMembership === 'primary' &&
                    // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                    'bg-success/10 text-success',
                  (audio.shared ||
                    (inGroup && audio.sameRoomMembership === 'companion')) &&
                    'bg-muted text-foreground',
                  !inGroup &&
                    (paused || hasGroupPrompt) &&
                    'bg-warning/10 text-warning'
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
                {showAttentionDot && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1 right-1 size-1.5 rounded-full bg-current"
                  />
                )}
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
        <PopoverContent
          align="end"
          className="w-80 max-w-[calc(100vw-2rem)] space-y-3"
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
              event.preventDefault();
          }}
        >
          {showLegacySection && (
            <>
              <div className="space-y-1.5" role={paused ? 'status' : undefined}>
                <h2 className="font-semibold text-sm">{title}</h2>
                <p className="text-muted-foreground text-xs leading-relaxed">
                  {audio.shared
                    ? t('audio_shared_description')
                    : paused
                      ? t(
                          audio.reason === 'disconnected'
                            ? 'audio_disconnected_description'
                            : 'audio_paused_description'
                        )
                      : t('audio_protection_description')}
                </p>
                {paused &&
                  audio.peerName &&
                  audio.reason !== 'disconnected' && (
                    <p className="text-muted-foreground text-xs">
                      {t('audio_nearby_prompt', { name: audio.peerName })}
                    </p>
                  )}
              </div>
              <div className="flex flex-col gap-2">
                {!audio.shared && audio.reason !== 'disconnected' && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={onShare}
                  >
                    <Link2 className="size-4" aria-hidden="true" />
                    {t('audio_share_action')}
                  </Button>
                )}
                {audio.mode !== 'own' && (
                  <Button
                    type="button"
                    size="sm"
                    variant={
                      audio.reason === 'disconnected' ? 'default' : 'outline'
                    }
                    disabled={busy}
                    onClick={onUseMicrophone}
                  >
                    <Mic className="size-4" aria-hidden="true" />
                    {t('audio_use_microphone')}
                  </Button>
                )}
              </div>
            </>
          )}
          {groupsEnabled && (
            <SameRoomGroupSection
              audio={audio}
              participants={participants}
              selfUserId={selfUserId}
              viewer={viewer}
              busy={busy}
              onUseMicrophone={onUseMicrophone}
            />
          )}
        </PopoverContent>
      </Popover>
      {inGroup && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy || audio.groupBusy}
          // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
          className="hidden h-8 shrink-0 gap-1.5 rounded-full px-2.5 text-xs sm:inline-flex"
          onClick={() => void audio.leaveGroup()}
        >
          <LogOut className="size-3.5" aria-hidden="true" />
          {groupT('leave_group_action')}
        </Button>
      )}
    </div>
  );
}
