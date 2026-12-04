'use client';
import { useEffect, useState } from 'react';
import {
  carriesActivation,
  createBrowserAudioContext,
  createCueOutput,
} from '../lib/call-cue-output';

export type CueOutput = ReturnType<typeof createCueOutput>;

/**
 * One cue output that the page's user gestures create and resume, so cues
 * can play after joining, including on iOS Safari, and never before the
 * page was interacted with. It closes on unmount. A hook given a shared
 * output passes `enabled: false` so its own stays idle.
 */
export function useCueOutput(enabled = true): CueOutput {
  const [output] = useState(() => createCueOutput(createBrowserAudioContext));
  useEffect(() => {
    if (!enabled) return;
    const events = ['pointerdown', 'pointerup', 'keydown'];
    const unlock = (event: Event) => {
      if (carriesActivation(event)) output.unlock();
    };
    for (const type of events) document.addEventListener(type, unlock);
    return () => {
      for (const type of events) document.removeEventListener(type, unlock);
      output.dispose();
    };
  }, [output, enabled]);
  return output;
}

/** Keeps a cue output on the chosen speaker; empty is the system default. */
export function useCueOutputSink(output: CueOutput, outputDeviceId: string) {
  useEffect(() => output.setSink(outputDeviceId), [output, outputDeviceId]);
}
