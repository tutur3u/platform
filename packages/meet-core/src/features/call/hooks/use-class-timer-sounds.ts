'use client';
import { classTimerSoundsOn } from '@tuturuuu/realtime/meet';
import { useEffect, useRef, useState } from 'react';
import { usePlaybackVolume } from '../components/playback-volume';
import type { CallState } from '../lib/call-state';
import { playClassTimerTone } from '../lib/class-timer-sound-tones';
import {
  CLASS_TIMER_CUE_FRESH_MS,
  createClassTimerSoundScheduler,
} from '../lib/class-timer-sounds';
import { useClassTimerSoundMute } from './use-class-timer-sound-mute';
import { useCueOutput } from './use-cue-output';

/** How often a running timer is checked, so each second ticks on time. */
export const CLASS_TIMER_SOUND_POLL_MS = 250;

type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };

/**
 * Plays the room timer's cues on this client: start, a tick at ten seconds
 * and each of the last five, Time's up, and pause and resume. Cues come from
 * the shared timer, never over the call's media, and each run id plus phase
 * plays at most once (see `createClassTimerSoundScheduler`). The host's
 * Timer sounds switch, this viewer's mute, playback volume and shared
 * same-room audio all keep them silent; the chosen speaker is used where the
 * browser lets audio pick its output.
 */
export function useClassTimerSounds({
  timer,
  clockSkew = 0,
  enabled,
  audioSuppressed = false,
  outputDeviceId,
}: {
  timer: CallState['classTimer'];
  clockSkew?: number;
  /** In the call and connected. */
  enabled: boolean;
  audioSuppressed?: boolean;
  /** The chosen speaker; empty for the system default. */
  outputDeviceId?: string;
}) {
  const volume = usePlaybackVolume();
  const { muted } = useClassTimerSoundMute();
  const output = useCueOutput();
  const [scheduler] = useState(createClassTimerSoundScheduler);
  const sink = useRef<{ context: AudioContext; id: string } | null>(null);
  const audible =
    enabled &&
    !muted &&
    !audioSuppressed &&
    volume > 0 &&
    !!timer &&
    classTimerSoundsOn(timer);

  useEffect(() => {
    const check = () => {
      const events = scheduler.observe({ timer, now: Date.now() + clockSkew });
      if (!events.length || !audible) return;
      const context = output.playable();
      if (!context) return;
      // A new context starts on the system default, the empty id.
      const current = sink.current?.context === context ? sink.current.id : '';
      if (outputDeviceId !== undefined && current !== outputDeviceId) {
        sink.current = { context, id: outputDeviceId };
        try {
          void (context as SinkContext)
            .setSinkId?.(outputDeviceId)
            ?.catch(() => undefined);
        } catch {
          /* The default output still plays the cue. */
        }
      }
      for (const event of events)
        playClassTimerTone(context, event.cue, volume);
    };
    check();
    if (timer?.status !== 'running') return;
    const endsAt = Date.parse(timer.endsAt ?? '');
    const id = setInterval(() => {
      check();
      // Past the end there is nothing left to play.
      if (!(Date.now() + clockSkew <= endsAt + CLASS_TIMER_CUE_FRESH_MS))
        clearInterval(id);
    }, CLASS_TIMER_SOUND_POLL_MS);
    return () => clearInterval(id);
  }, [timer, clockSkew, audible, volume, output, scheduler, outputDeviceId]);
}
