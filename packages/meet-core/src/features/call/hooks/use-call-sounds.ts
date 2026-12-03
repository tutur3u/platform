'use client';
import { useEffect, useRef } from 'react';
import { usePlaybackVolume } from '../components/playback-volume';
import { playCueTone } from '../lib/call-sound-tones';
import {
  type CallSoundPrefs,
  collectSoundCues,
  filterSoundCues,
  INITIAL_CUE_THROTTLE,
  pickSoundCue,
} from '../lib/call-sounds';
import type { CallState } from '../lib/call-state';

function audioConstructor() {
  if (typeof window === 'undefined') return undefined;
  return (
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext
  );
}

/**
 * Plays one short cue per room update. The context is created and resumed only
 * from a user gesture, so nothing sounds before the page has been interacted
 * with; muted playback and shared same-room audio keep every cue silent.
 */
export function useCallSounds({
  state,
  prefs,
  enabled,
  connected,
  chatOpen,
  audioSuppressed = false,
}: {
  state: CallState;
  prefs: CallSoundPrefs;
  /** In the call; the lobby only hears the admitted cue. */
  enabled: boolean;
  connected: boolean;
  chatOpen: boolean;
  audioSuppressed?: boolean;
}) {
  const volume = usePlaybackVolume();
  const audio = useRef<AudioContext | null>(null);
  const previous = useRef(state);
  const wasConnected = useRef(false);
  const throttle = useRef(INITIAL_CUE_THROTTLE);

  useEffect(() => {
    const unlock = () => {
      try {
        const AudioCtor = audioConstructor();
        if (!AudioCtor) return;
        audio.current ??= new AudioCtor();
        if (audio.current.state === 'suspended')
          void audio.current.resume().catch(() => undefined);
      } catch {
        /* Visual notices remain available without Web Audio. */
      }
    };
    document.addEventListener('pointerdown', unlock);
    document.addEventListener('keydown', unlock);
    return () => {
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('keydown', unlock);
      void audio.current?.close().catch(() => undefined);
      audio.current = null;
    };
  }, []);

  useEffect(() => {
    const before = previous.current;
    const reconnecting = !wasConnected.current;
    previous.current = state;
    wasConnected.current = connected;
    if (!connected) return;
    const cues = collectSoundCues(before, state, { chatOpen }).filter(
      // Admission lands in the lobby, before joining; a reconnect replays the
      // roster, so only admission is news then.
      (cue) => cue === 'admitted' || (enabled && !reconnecting)
    );
    const allowed = filterSoundCues(cues, prefs, {
      participantCount: Object.keys(state.participants).length,
      role: state.role,
      hidden: document.visibilityState === 'hidden',
    });
    const context = audio.current;
    if (
      !allowed.length ||
      volume === 0 ||
      audioSuppressed ||
      context?.state !== 'running'
    )
      return;
    const picked = pickSoundCue(allowed, throttle.current, Date.now());
    throttle.current = picked.throttle;
    if (picked.cue) playCueTone(context, picked.cue, volume);
  }, [state, prefs, enabled, connected, chatOpen, audioSuppressed, volume]);
}
