'use client';

import { Pause, PhoneOff, Play, Sparkles } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import { useMiraRoomVoiceContext } from '../hooks/use-mira-room-voice';
import { ControlButton } from './control-button';

/**
 * Mira rows for the More menu: add Mira to a running call, pause or resume
 * her for everyone, and remove her. Shown only to people the room lets
 * manage Mira (host or co-host, present, room not ended); the room enforces
 * the same rule on every command.
 */
export function useCallMoreMiraRows() {
  const controller = useMiraRoomVoiceContext();
  const t = useTranslations('meet.call.miraVoice');
  if (
    !controller?.available ||
    !controller.loaded ||
    !controller.canManage
  )
    return null;
  const { voice, busy } = controller;
  if (!voice)
    return (
      <ControlButton
        icon={Sparkles}
        label={t('invite')}
        busy={busy}
        onClick={() => controller.invite('addressed')}
      />
    );
  return (
    <>
      <ControlButton
        icon={voice.muted ? Play : Pause}
        label={t(voice.muted ? 'resume' : 'pause')}
        note={voice.muted ? t('paused') : undefined}
        active={voice.muted}
        busy={busy}
        onClick={controller.toggleMute}
      />
      <ControlButton
        icon={PhoneOff}
        label={t('remove')}
        busy={busy}
        onClick={controller.remove}
      />
    </>
  );
}
