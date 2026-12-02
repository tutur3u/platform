'use client';

import { Link2, Mic } from '@tuturuuu/icons';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type { useSharedRoomAudio } from '../hooks/use-shared-room-audio';
import { SameRoomGroupSection } from '../same-room-audio/same-room-group-section';
import type { SharedAudioIndicator } from './shared-audio-indicator';

/**
 * The audio protection part of the audio popover: the state of this device's
 * microphone against nearby devices, with one-tap actions, and the same-room
 * group controls when that feature is on.
 */
export function SharedAudioPanel({
  audio,
  indicator,
  busy,
  onShare,
  onUseMicrophone,
  participants,
  selfUserId,
  viewer,
}: {
  audio: ReturnType<typeof useSharedRoomAudio>;
  indicator: SharedAudioIndicator;
  busy?: boolean;
  onShare: () => void;
  onUseMicrophone: () => void;
  participants: Record<string, MeetRealtimePresence>;
  selfUserId: string | null;
  viewer: boolean;
}) {
  const t = useTranslations('meet.call');
  const { paused, inGroup, hasGroupPrompt } = indicator;
  const idle = !paused && !audio.shared;
  return (
    <section aria-label={indicator.title} className="space-y-2">
      {!inGroup && !hasGroupPrompt && (
        <>
          <div className="space-y-1" role={paused ? 'status' : undefined}>
            <h3 className="font-medium text-sm">{indicator.title}</h3>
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
            {paused && audio.peerName && audio.reason !== 'disconnected' && (
              <p className="text-muted-foreground text-xs">
                {t('audio_nearby_prompt', { name: audio.peerName })}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {!audio.shared && audio.reason !== 'disconnected' && (
              <Button
                type="button"
                size="sm"
                variant={idle ? 'outline' : 'default'}
                className="pointer-coarse:h-11"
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
                className="pointer-coarse:h-11"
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
      {audio.sameRoomGroupsEnabled && (
        <SameRoomGroupSection
          audio={audio}
          participants={participants}
          selfUserId={selfUserId}
          viewer={viewer}
          busy={busy}
          onUseMicrophone={onUseMicrophone}
        />
      )}
    </section>
  );
}
