'use client';

import { Settings2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { useMemo, useRef } from 'react';
import type { MediaPolicy } from '../call/lib/media-policy';
import { useOpenMeetSettings } from './open-settings';
import { MeetSettingsMount } from './settings-mount';
import type { MeetSettingsDevices } from './surface';

/** The preview's device choices, as each pre-join screen holds them. */
export type WaitingDevices = {
  audioDeviceId: string;
  setAudioDeviceId: (deviceId: string) => void;
  videoDeviceId: string;
  setVideoDeviceId: (deviceId: string) => void;
  outputDeviceId: string;
  setOutputDeviceId: (deviceId: string) => void;
};

/** The settings gear of a screen shown before joining, with its dialog. */
export function WaitingSettings({
  preview,
  mediaPolicy,
  className,
}: {
  /** Absent on a screen that has no preview to choose devices for. */
  preview?: WaitingDevices;
  mediaPolicy?: MediaPolicy;
  className?: string;
}) {
  const t = useTranslations('meet.settings');
  const open = useOpenMeetSettings();
  const gear = useRef<HTMLButtonElement>(null);
  const {
    audioDeviceId = '',
    videoDeviceId = '',
    outputDeviceId = '',
    setAudioDeviceId,
    setVideoDeviceId,
    setOutputDeviceId,
  } = preview ?? {};
  const devices = useMemo<MeetSettingsDevices | undefined>(
    () =>
      setAudioDeviceId && setVideoDeviceId && setOutputDeviceId
        ? {
            audio: audioDeviceId,
            video: videoDeviceId,
            output: outputDeviceId,
            select: (kind, deviceId) =>
              ({
                audio: setAudioDeviceId,
                video: setVideoDeviceId,
                output: setOutputDeviceId,
              })[kind](deviceId),
          }
        : undefined,
    [
      audioDeviceId,
      outputDeviceId,
      setAudioDeviceId,
      setOutputDeviceId,
      setVideoDeviceId,
      videoDeviceId,
    ]
  );
  if (!open) return null;
  return (
    <div className={className}>
      <Button
        ref={gear}
        aria-label={t('open')}
        className="pointer-coarse:size-11"
        size="icon"
        title={t('open')}
        type="button"
        variant="ghost"
        onClick={() => open()}
      >
        <Settings2 aria-hidden="true" className="size-4" />
      </Button>
      <MeetSettingsMount
        place="waiting"
        devices={devices}
        mediaPolicy={mediaPolicy}
        fallback={gear}
      />
    </div>
  );
}
