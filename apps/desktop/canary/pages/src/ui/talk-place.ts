import { type RefObject, useMemo, useRef, useState } from 'react';
import type { CitedSource } from './components/source-card';

/** `asks`: what goes to Google stands there, and no microphone is open. `on`: from Start until all is saved. `over`: it ended and says why. */
export type TalkPhase = 'asks' | 'on' | 'over';

/** Where a talk stands in its chat: its bar in place of the question box, and what is said behind the messages. */
export interface TalkPlace {
  dock: HTMLElement | null;
  log: HTMLElement | null;
  onPhase: (phase: TalkPhase | undefined) => void;
  /** Shows a record without another window, which would end the talk. Only there while one is on. */
  opens: RefObject<((source: CitedSource) => void) | undefined>;
}

/** For the page of one chat. The talk itself lives in `VoiceControls`, the only place that can start one. */
export function useTalkPlace() {
  const [dock, setDock] = useState<HTMLElement | null>(null);
  const [log, setLog] = useState<HTMLElement | null>(null);
  const [phase, setPhase] = useState<TalkPhase>();
  const opens = useRef<((source: CitedSource) => void) | undefined>(undefined);
  const place = useMemo<TalkPlace>(() => ({ dock, log, onPhase: setPhase, opens }), [dock, log]);
  return { place, setDock, setLog, opens, open: phase !== undefined, on: phase === 'on' };
}

/**
 * Whether the person sees that the microphone is on and can press End. A window that opens is noticed at once by
 * itself; this is for everything else that could lie over the bar or push it out of the page.
 */
export function inSight(bar: Element | null) {
  if (!bar?.isConnected) return false;
  if (typeof document.elementFromPoint !== 'function') return true;
  return [...bar.querySelectorAll('[data-sign]')].every((sign) => {
    const { left, top, width, height } = sign.getBoundingClientRect();
    const [x, y] = [left + width / 2, top + height / 2];
    if (!width || !height || x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    // While a menu is open nothing beside it takes a press, and the page itself answers.
    return !hit || hit === document.documentElement || hit === document.body || bar.contains(hit);
  });
}
