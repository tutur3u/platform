import { type Dispatch, type SetStateAction, useEffect } from 'react';
import type { CallState } from '../lib/call-state';

const HEARING_CUE_MS = 1_500;

export function useMiraHearingTimeout(
  voice: CallState['miraVoice'],
  setState: Dispatch<SetStateAction<CallState>>
) {
  useEffect(() => {
    if (!voice?.hearingSelf) return;
    const timer = setTimeout(() => {
      setState((current) => {
        if (current.miraVoice !== voice) return current;
        const { hearingSelf: _, ...snapshot } = voice;
        return {
          ...current,
          miraVoice: { ...snapshot, phase: 'listening', inputLevel: 0 },
        };
      });
    }, HEARING_CUE_MS);
    return () => clearTimeout(timer);
  }, [setState, voice]);
}
