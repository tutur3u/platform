'use client';

import { useSyncExternalStore } from 'react';

export const TILE_DENSITIES = ['auto', 'large', 'compact'] as const;
export type TileDensity = (typeof TILE_DENSITIES)[number];

/*
  Tile size for this page's call. The stage reads it and the Layout dialog
  sets it, so it lives outside both; it lasts for the page session.
*/
let current: TileDensity = 'auto';
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setTileDensity(next: TileDensity) {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

export function useTileDensity(): TileDensity {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => 'auto'
  );
}
