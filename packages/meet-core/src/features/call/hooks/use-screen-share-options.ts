'use client';
import { useReducer } from 'react';
import { useScreenAudioReason } from '../components/screen-audio-status';
import { isScreenSmooth, setScreenSmooth } from '../lib/sender-profile';

/** `none`: the share has no sound, which only a new choice can add. */
export type ScreenSound = 'on' | 'off' | 'none';

/** What can change during a share. The tracks hold it; a switch hands it on. */
export function useScreenShareOptions(stream: MediaStream | null) {
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const reason = useScreenAudioReason(stream);
  const sounds = (stream?.getAudioTracks() ?? []).filter(
    (track) => track.readyState !== 'ended'
  );
  const picture = stream?.getVideoTracks()[0];
  const isOn = sounds.some((track) => track.enabled);
  const silent = reason !== 'sharing' && reason !== 'pending';
  const sound: ScreenSound = silent ? 'none' : isOn ? 'on' : 'off';
  const smooth = !!picture && isScreenSmooth(picture);
  return {
    sound,
    /** Why there is none. */
    silentReason: silent ? reason : null,
    smooth,
    /** The others hear silence meanwhile. */
    toggleSound: () => {
      for (const track of sounds) track.enabled = !isOn;
      redraw();
    },
    toggleSmooth: () => {
      if (picture) setScreenSmooth(picture, !smooth);
      redraw();
    },
  };
}

export type ScreenShareOptions = ReturnType<typeof useScreenShareOptions>;
