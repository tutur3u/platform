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
import { type CueOutput, useCueOutput } from './use-cue-output';

/**
 * Plays one short cue per room update. The context is created and resumed only
 * from a user gesture, so nothing sounds before the page has been interacted
 * with; muted playback and shared same-room audio keep every cue silent.
 * Cues are momentary: one that arrives while audio is stopped is dropped.
 */
export function useCallSounds({
  state,
  prefs,
  enabled,
  connected,
  chatOpen,
  audioSuppressed = false,
  output: shared,
}: {
  state: CallState;
  prefs: CallSoundPrefs;
  /** In the call; the lobby only hears the admitted cue. */
  enabled: boolean;
  connected: boolean;
  chatOpen: boolean;
  audioSuppressed?: boolean;
  /** The call's one cue output; without it the hook keeps its own. */
  output?: CueOutput;
}) {
  const volume = usePlaybackVolume();
  const own = useCueOutput(!shared);
  const output = shared ?? own;
  const previous = useRef(state);
  const wasConnected = useRef(false);
  const throttle = useRef(INITIAL_CUE_THROTTLE);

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
    const context = output.playable();
    if (!allowed.length || volume === 0 || audioSuppressed || !context) return;
    const picked = pickSoundCue(allowed, throttle.current, Date.now());
    throttle.current = picked.throttle;
    if (picked.cue) playCueTone(context, picked.cue, volume);
  }, [
    state,
    prefs,
    enabled,
    connected,
    chatOpen,
    audioSuppressed,
    volume,
    output,
  ]);
}
