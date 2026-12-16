'use client';

import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  type CallAudio as CallAudioStore,
  type CallAudioSettings,
  useCallAudioSnapshot,
} from '../lib/call-audio';
import { returnCallAudio, takeCallAudio } from '../lib/call-audio-pool';
import { attachMediaPlayback } from '../lib/media-playback';
import type { RemoteMedia } from '../lib/remote-streams';
import { usePlaybackVolume } from './playback-volume';

/**
 * Every remote feed's audio, mounted with the call rather than with a tile or
 * the stage. Tiles, pages, activities and a hidden tab never stop a speaker
 * from being heard; each feed keeps a media element so the browser's echo
 * canceller still hears what the speakers play.
 */
export function CallAudio({
  remoteMedia,
  audio,
}: {
  remoteMedia: RemoteMedia;
  audio: CallAudioSettings;
}) {
  const t = useTranslations('meet.call');
  const { silenced, blocked, covered } = useCallAudioSnapshot(audio.store);
  return (
    <>
      {[...blocked].some((key) => !covered.has(key)) && (
        <Button
          size="sm"
          variant="outline"
          className="fixed inset-x-0 top-3 z-50 mx-auto h-11 w-fit sm:h-9"
          // One press retries every blocked feed and unlocks more players.
          onClick={audio.store.resume}
        >
          {t('resume_audio')}
        </Button>
      )}
      <div hidden data-call-audio>
        {Object.entries(remoteMedia).flatMap(([userId, tracks]) =>
          (['audio', 'screen_audio'] as const).flatMap((kind) => {
            const track = tracks[kind];
            if (!track) return [];
            const key = `${userId}:${kind === 'audio' ? 'camera' : 'screen'}`;
            const echoMuted =
              kind === 'audio' &&
              Boolean(
                audio.trialMutedMics?.has(userId) ||
                audio.sameRoomMutedMics?.has(userId)
              );
            return [
              <StageAudio
                key={key}
                id={key}
                userId={userId}
                track={track}
                store={audio.store}
                muted={audio.suppressed || silenced.has(key) || echoMuted}
                outputDeviceId={audio.outputDeviceId}
              />,
            ];
          })
        )}
      </div>
    </>
  );
}

/**
 * One remote feed on an element borrowed from the unlocked pool, so it starts
 * even when the speaker joins while the page is hidden.
 */
export function StageAudio({
  id,
  userId,
  track,
  muted,
  outputDeviceId,
  store,
}: {
  id: string;
  userId: string;
  track: MediaStreamTrack | undefined;
  muted: boolean;
  outputDeviceId?: string;
  store: CallAudioStore;
}) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const volume = usePlaybackVolume(userId);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const element = takeCallAudio(host.ownerDocument);
    element.dataset.stageAudio = id;
    host.append(element);
    setAudio(element);
    return () => {
      setAudio(null);
      returnCallAudio(element);
    };
  }, [id]);
  useEffect(() => {
    if (audio) audio.muted = muted;
  }, [audio, muted]);
  useEffect(() => {
    if (audio) audio.volume = volume;
  }, [audio, volume]);
  // The chosen speaker is requested before playback starts on a reused
  // element.
  useEffect(() => {
    if (!audio || outputDeviceId === undefined || !('setSinkId' in audio))
      return;
    let active = true;
    void audio.setSinkId(outputDeviceId).catch(() => {
      if (active) store.setBlocked(id, true);
    });
    return () => {
      active = false;
    };
  }, [audio, id, store, outputDeviceId]);
  useEffect(() => {
    if (!audio || !track) return;
    const unregister = store.register(id, audio);
    const detach = attachMediaPlayback(
      audio,
      new MediaStream([track]),
      (blocked) => store.setBlocked(id, blocked)
    );
    return () => {
      detach();
      unregister();
      audio.srcObject = null;
      store.setBlocked(id, false);
    };
  }, [audio, id, store, track]);
  return <span ref={hostRef} />;
}
