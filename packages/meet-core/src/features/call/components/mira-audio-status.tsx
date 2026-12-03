'use client';
import { AudioLines } from '@tuturuuu/icons';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { useTranslations } from 'next-intl';

/**
 * A single small mark beside a person only while Mira can hear them: their
 * microphone is on and they included it for the private Mira session. The
 * full state is in its tooltip. People Mira cannot hear show nothing, so the
 * roster and tiles carry no per-person Mira clutter.
 */
export function MiraAudioStatus({
  participant,
}: {
  participant: MeetRealtimePresence;
}) {
  const t = useTranslations('meet.live');
  const audio = participant.assistantAudio;
  if (!audio?.microphoneEnabled || !participant.media.audioEnabled) return null;
  const label = `${t('title')}: ${t('mic_included')}; ${t(audio.speakerEnabled ? 'hearing_mira' : 'mira_deafened')}`;
  return (
    <span
      role="img"
      title={label}
      aria-label={label}
      data-testid="mira-audio-status"
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border bg-background/80"
    >
      <AudioLines aria-hidden className="size-3 text-dynamic-purple" />
    </span>
  );
}
