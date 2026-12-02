import { AudioLines, Link2, MicOff, Users, Volume2 } from '@tuturuuu/icons';
import type { ComponentType } from 'react';
import type { useSharedRoomAudio } from '../hooks/use-shared-room-audio';

type SharedAudio = ReturnType<typeof useSharedRoomAudio>;
type Translate = (key: string, values?: Record<string, string>) => string;

export type SharedAudioIndicator = {
  /** The heading of the audio protection section. */
  title: string;
  /** What the header button says about the current audio state. */
  label: string;
  icon: ComponentType<{ className?: string }>;
  tone: 'primary' | 'muted' | 'warning' | 'idle';
  /** A suggestion or a paused microphone wants the person's attention. */
  attention: boolean;
  /** The protection section leads the popover instead of the volume sliders. */
  protectionFirst: boolean;
  inGroup: boolean;
  paused: boolean;
  hasGroupPrompt: boolean;
};

/**
 * Derives the one audio button's icon, tone and label from shared room audio:
 * a group, a shared device or a paused microphone is shown on the button, and
 * the idle state shows the speaker icon of the playback volume it also holds.
 */
export function sharedAudioIndicator(
  audio: SharedAudio,
  t: Translate,
  groupT: Translate
): SharedAudioIndicator {
  const paused = audio.mode === 'protected';
  const groupsEnabled = Boolean(audio.sameRoomGroupsEnabled);
  const inGroup = groupsEnabled && audio.sameRoomMembership !== 'none';
  const hasGroupPrompt = groupsEnabled && Boolean(audio.lateJoinerPrompt);
  const attention = paused || hasGroupPrompt || Boolean(audio.failoverNotice);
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
          : t('audio_control');
  const icon = inGroup
    ? Users
    : audio.shared
      ? Link2
      : paused
        ? MicOff
        : attention
          ? AudioLines
          : Volume2;
  const tone =
    inGroup && audio.sameRoomMembership === 'primary'
      ? 'primary'
      : audio.shared || inGroup
        ? 'muted'
        : paused || hasGroupPrompt
          ? 'warning'
          : 'idle';
  return {
    title,
    label,
    icon,
    tone,
    attention,
    protectionFirst: attention || audio.shared || inGroup,
    inGroup,
    paused,
    hasGroupPrompt,
  };
}
