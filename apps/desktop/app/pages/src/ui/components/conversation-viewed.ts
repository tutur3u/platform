import { useEffect, useState, type RefObject } from 'react';
import { readPreference, writePreference } from '../preferences';

const KEY = 'lumen.conversation.viewed';
const LIMIT = 1_000;
const DWELL = 800;

export type ViewedTimes = Record<string, number>;

export function parseViewed(stored: string | null): ViewedTimes {
  try {
    const parsed: unknown = JSON.parse(stored ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, number] => Number.isFinite(entry[1])));
  } catch {
    return {};
  }
}

/** Keeps the first time a reply was seen, and only the most recent replies. */
export function withViewed(times: ViewedTimes, id: string, at: number, limit = LIMIT): ViewedTimes {
  if (Object.hasOwn(times, id)) return times;
  const entries = [...Object.entries(times), [id, at] as [string, number]];
  return Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, limit));
}

let times: ViewedTimes | undefined;
const viewed = () => (times ??= parseViewed(readPreference(KEY)));

function markViewed(id: string) {
  // Another tab may have written since this one read.
  times = withViewed(parseViewed(readPreference(KEY)), id, Date.now());
  writePreference(KEY, JSON.stringify(times));
  return times[id];
}

/**
 * When the end of a reply first stayed on screen in this browser. `end` marks the reply's last
 * line; a folded reply clips it, so a reply counts as viewed only once its end is reached.
 */
export function useViewed(id: string, end: RefObject<HTMLElement | null>, enabled: boolean) {
  const [at, setAt] = useState<number | undefined>(() => viewed()[id]);
  useEffect(() => {
    const target = end.current;
    if (!enabled || at !== undefined || !target) return;
    let onScreen = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      if (onScreen && document.visibilityState === 'visible') timer = setTimeout(() => setAt(markViewed(id)), DWELL);
    };
    const observer = new IntersectionObserver((entries) => {
      onScreen = entries.at(-1)?.isIntersecting ?? false;
      update();
    });
    observer.observe(target);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, [at, enabled, end, id]);
  return enabled ? at : undefined;
}
