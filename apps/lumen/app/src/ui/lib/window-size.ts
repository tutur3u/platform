import { useState, useSyncExternalStore } from 'react';
import { readPreference, writePreference } from '../preferences';

const KEY = 'lumen.bubble.size';
const PHONE = 640;
const DOCK = 1024;
/** What a docked window leaves for the sidebar and the page beside it. */
const PAGE = 640;
const LEAST = { width: 340, height: 320 };

/** Where the small chat window sits, and its size in pixels. Without a height it grows with what is in it. */
export interface WindowSize { docked: boolean; width: number; height?: number }
export interface Viewport { width: number; height: number }
const DEFAULT: WindowSize = { docked: false, width: 400 };

export function parseWindowSize(stored: string | null): WindowSize {
  try {
    const { docked, width, height } = JSON.parse(stored ?? '') as Partial<Record<keyof WindowSize, unknown>>;
    const size = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    return { docked: docked === true, width: size(width) ?? DEFAULT.width, height: size(height) };
  } catch { /* Nothing kept yet. */ }
  return DEFAULT;
}

const between = (least: number, value: number, most: number) => Math.round(Math.max(least, Math.min(value, most)));

/** The size that fits now. What was chosen is kept, so a larger window gets it back. */
export function fitWindow({ docked, width, height }: WindowSize, viewport: Viewport): WindowSize & { phone: boolean; canDock: boolean } {
  const canDock = viewport.width >= DOCK;
  const beside = docked && canDock;
  return {
    phone: viewport.width < PHONE, canDock, docked: beside,
    width: between(LEAST.width, width, beside ? viewport.width - PAGE : viewport.width - 32),
    height: beside || height === undefined ? undefined : between(LEAST.height, height, viewport.height - 32),
  };
}

const onResize = (listener: () => void) => {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
};

/** With `loose` the window floats even when it was docked, because the page takes the whole screen. */
export function useWindowSize(loose = false) {
  const width = useSyncExternalStore(onResize, () => window.innerWidth, () => DOCK);
  const height = useSyncExternalStore(onResize, () => window.innerHeight, () => 768);
  const [kept, setKept] = useState(() => parseWindowSize(readPreference(KEY)));
  const viewport = { width, height };
  return {
    size: loose ? { ...fitWindow({ ...kept, docked: false }, viewport), canDock: false } : fitWindow(kept, viewport), viewport,
    /** Follows a drag; `done` also remembers it. */
    resize(change: Partial<WindowSize>, done = true) {
      const next = { ...kept, ...change };
      setKept(next);
      if (done) writePreference(KEY, JSON.stringify(next));
    },
  };
}
