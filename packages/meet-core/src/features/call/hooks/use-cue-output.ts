'use client';
import { useEffect, useState } from 'react';
import {
  carriesActivation,
  createBrowserAudioContext,
  createCueOutput,
} from '../lib/call-cue-output';

/**
 * One cue output that the page's user gestures create and resume, so cues
 * can play after joining, including on iOS Safari, and never before the
 * page was interacted with. It closes on unmount.
 */
export function useCueOutput() {
  const [output] = useState(() => createCueOutput(createBrowserAudioContext));
  useEffect(() => {
    const events = ['pointerdown', 'pointerup', 'keydown'];
    const unlock = (event: Event) => {
      if (carriesActivation(event)) output.unlock();
    };
    for (const type of events) document.addEventListener(type, unlock);
    return () => {
      for (const type of events) document.removeEventListener(type, unlock);
      output.dispose();
    };
  }, [output]);
  return output;
}
