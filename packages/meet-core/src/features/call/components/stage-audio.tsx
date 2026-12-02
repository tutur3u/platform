'use client';

import { useEffect, useRef } from 'react';
import { attachMediaPlayback } from '../lib/media-playback';
import { usePlaybackVolume } from './playback-volume';

export function StageAudio({
  id,
  userId,
  track,
  muted,
  outputDeviceId,
  onBlocked,
}: {
  id: string;
  userId: string;
  track: MediaStreamTrack | undefined;
  muted: boolean;
  outputDeviceId?: string;
  onBlocked: (id: string, blocked: boolean) => void;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const volume = usePlaybackVolume(userId);
  useEffect(() => {
    if (ref.current) ref.current.volume = volume;
  }, [volume]);
  useEffect(() => {
    const audio = ref.current;
    if (!audio || !track) return;
    const detach = attachMediaPlayback(
      audio,
      new MediaStream([track]),
      (blocked) => onBlocked(id, blocked)
    );
    return () => {
      detach();
      audio.srcObject = null;
      onBlocked(id, false);
    };
  }, [id, onBlocked, track]);
  useEffect(() => {
    const audio = ref.current;
    if (audio && outputDeviceId !== undefined && 'setSinkId' in audio)
      void audio.setSinkId(outputDeviceId).catch(() => onBlocked(id, true));
  }, [id, onBlocked, outputDeviceId]);
  return <audio ref={ref} data-stage-audio autoPlay muted={muted} />;
}
