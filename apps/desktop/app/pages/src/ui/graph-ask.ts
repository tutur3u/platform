import { useSyncExternalStore } from 'react';
import type { AskSource } from '../generate/ask-context';
import { closeBubble } from './bubble';
import { makeRoom } from './large-chat';
import { clearRooms } from './lib/graph-room';

/** Records an answer used, to light up on the map that is open. Each new object is one request. */
export interface GraphAsk {
  sources: readonly AskSource[];
  /** One source somebody pressed, not everything an answer used. */
  one: boolean;
  /** Light them up where they are: the person was moving the map themselves. */
  hold: boolean;
  /** The chat was over the map and has just been closed for this. */
  alone: boolean;
}
interface GraphState { map: boolean; full: boolean; ask?: GraphAsk }

let state: GraphState = { map: false, full: false };
let touched = 0;
const listeners = new Set<() => void>();
const update = (change: Partial<GraphState>) => {
  state = { ...state, ...change };
  for (const listener of [...listeners]) listener();
};
export const watchAsk = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const graphAsk = () => state.ask;
export const useGraphAsk = () => useSyncExternalStore(watchAsk, graphAsk);
/** Whether a map is open, and whether it fills the window. */
export const useGraphMap = () => useSyncExternalStore(watchAsk, () => state.map);
export const useGraphFull = () => useSyncExternalStore(watchAsk, () => state.full);
export const isMapOpen = () => state.map;

/** The Graph page says so while its map is open. */
export function openMap(full: boolean) {
  update({ map: true, full });
}
export function closeMap() {
  update({ map: false, full: false, ask: undefined });
}
/** The person moved or zoomed the map. */
export const touchMap = () => { touched = performance.now(); };

/** The chat window that floats over the map, if one does. */
export const chatOver = () => document.querySelector('.chat-window:not([data-docked])')?.getBoundingClientRect();
const covered = () => {
  const map = document.querySelector('[data-graph-canvas]')?.getBoundingClientRect();
  return map !== undefined && !clearRooms(map, chatOver()).length;
};

/** An answer has arrived: lights up its records, unless the chat leaves no room to see them. */
export function lightUp(sources: readonly AskSource[], since: number) {
  if (state.map && sources.length && !covered()) update({ ask: { sources, one: false, hold: touched > since, alone: false } });
}
/** Somebody asked to see these. A large chat becomes small, and a small one that still covers the map makes way. */
export function showOnMap(sources: readonly AskSource[]) {
  makeRoom();
  const alone = covered();
  if (alone) closeBubble();
  update({ ask: { sources, one: sources.length === 1, hold: false, alone } });
}
